#!/usr/bin/env python3
"""
youtube.py — minimal YouTube Data API v3 client for the studio (stdlib only).

What it does: one-time Google sign-in (OAuth, desktop "loopback" flow with PKCE), then
uploads a finished Short as PRIVATE with a scheduled publish time (status.publishAt), reads a
video's status back to confirm the schedule stuck, and reads view counts (Data API) and
read-only YouTube Analytics (retention, shares, subscribers, countries) for studio.py metrics.

Secrets live in .secrets/ at the repo root (gitignored, never pasted into chat):
  .secrets/client_secret.json   the OAuth client you download from Google Cloud (Desktop app)
  .secrets/youtube-token.json   written by `auth`: refresh token + the connected channel

Commands (run from anywhere):
  python3 tools/youtube.py auth     # opens the browser once; prints the channel you connected
  python3 tools/youtube.py whoami   # which channel the saved sign-in uploads to

Quota (Google docs, Dec 2026): videos.insert uses its own bucket, 1 unit per upload, 100 a day.

Sign-in lifetime: while the Google app is in "Testing", Google
ends a sign-in after 7 days. Once the app is "In production" (studio.json youtube.app_in_testing false), a
sign-in made from then on lasts until it's revoked. Each token records which kind it is
(expires_after_days), so a sign-in made during Testing still counts down. Expiry only matters for
uploading: already-scheduled Shorts go live regardless. studio.py warns a day ahead.
"""
import base64
import hashlib
import http.server
import json
import os
import secrets
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SECRETS_DIR = os.environ.get("STUDIO_SECRETS_DIR") or os.path.join(ROOT, ".secrets")
CLIENT_FILE = os.path.join(SECRETS_DIR, "client_secret.json")
TOKEN_FILE = os.path.join(SECRETS_DIR, "youtube-token.json")

# Overridable only so tests can point at a local fake server.
API_BASE = os.environ.get("YT_API_BASE", "https://www.googleapis.com")
ANALYTICS_BASE = os.environ.get("YT_ANALYTICS_BASE", "https://youtubeanalytics.googleapis.com")
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly",  # added 2026-12-13: read-only stats
]
ANALYTICS_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly"
ANALYTICS_HELP = ("This YouTube sign-in can't read Analytics yet. One-time: enable \"YouTube Analytics API\" "
                  "in the Google Cloud project (APIs & Services -> Library), then run: python3 tools/youtube.py auth "
                  "(and leave every permission ticked).")
ANALYTICS_API_HELP = ("Google says the YouTube Analytics API is off for this project. Enable \"YouTube Analytics API\" "
                      "in console.cloud.google.com -> APIs & Services -> Library, "
                      "wait a minute, and try again.")


def _app_in_testing():
    """studio.json youtube.app_in_testing: true until you publish your Google app (docs/setup-youtube.md)."""
    try:
        with open(os.path.join(ROOT, "studio.json"), encoding="utf-8") as f:
            return bool((json.load(f).get("youtube") or {}).get("app_in_testing", True))
    except (OSError, ValueError):
        return True


APP_IN_TESTING = _app_in_testing()
SIGNIN_LIFETIME_DAYS = 7   # Google's limit for sign-ins to an app in "Testing" with YouTube scopes
EXPIRED_HELP = ("Your YouTube sign-in has expired or was revoked. "
                "Reconnect with: python3 tools/youtube.py auth")

SETUP_HELP = """\
No Google OAuth client found at .secrets/client_secret.json.

One-time setup (about 15 minutes, in your browser, signed in to the channel's Google account):
  1. console.cloud.google.com -> create a project (any name, e.g. "my-shorts-uploader").
  2. APIs & Services -> Library -> enable "YouTube Data API v3".
  3. APIs & Services -> OAuth consent screen -> External; add yourself as a test user.
  4. APIs & Services -> Credentials -> Create credentials -> OAuth client ID -> "Desktop app".
  5. Download the JSON and save it as .secrets/client_secret.json in the repo.
Then run:  python3 tools/youtube.py auth
Never paste the file's contents into chat."""


class YouTubeError(Exception):
    """An API call failed with a clear answer from Google (nothing was created)."""

    def __init__(self, message, reason=None, status=None):
        super().__init__(message)
        self.reason = reason
        self.status = status


class UploadUncertain(Exception):
    """The connection broke after the video bytes started going up: the video MAY exist.
    Check YouTube Studio before retrying, or you risk a duplicate upload."""


# ---------- files ----------

def _read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _write_private_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, path)
    os.chmod(path, 0o600)


def load_client():
    if not os.path.exists(CLIENT_FILE):
        raise YouTubeError(SETUP_HELP, reason="noClient")
    data = _read_json(CLIENT_FILE)
    c = data.get("installed") or data.get("web")
    if not c or "client_id" not in c:
        raise YouTubeError("client_secret.json doesn't look like a Google OAuth client file "
                           "(expected an 'installed' block). Re-download it as a Desktop app client.",
                           reason="badClient")
    return {
        "client_id": c["client_id"],
        "client_secret": c.get("client_secret", ""),
        "token_uri": os.environ.get("YT_TOKEN_URL") or c.get("token_uri") or "https://oauth2.googleapis.com/token",
    }


def load_token(token_file=None):
    token_file = token_file or TOKEN_FILE
    if not os.path.exists(token_file):
        return None
    return _read_json(token_file)


def is_connected():
    t = load_token()
    return bool(t and t.get("refresh_token"))


def signin_age_days():
    """Days since `auth` last ran, or None if unknown."""
    t = load_token()
    if not t or not t.get("connected_at"):
        return None
    return (time.time() - t["connected_at"]) / 86400


def signin_lifetime_days():
    """How long the saved sign-in lasts: 7 (made while the app was in Testing) or None (no limit).
    Tokens saved before this field existed were all made during Testing."""
    t = load_token() or {}
    return t.get("expires_after_days", SIGNIN_LIFETIME_DAYS)


# ---------- HTTP ----------

def _http(method, url, *, headers=None, body=None, timeout=60):
    """Returns (status, headers, bytes). Raises YouTubeError on HTTP errors."""
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        raw = e.read()
        msg, reason = f"HTTP {e.code}", None
        try:
            err = json.loads(raw)
            if isinstance(err.get("error"), dict):
                msg = err["error"].get("message") or msg
                errs = err["error"].get("errors") or []
                reason = errs[0].get("reason") if errs else err["error"].get("status")
            else:  # OAuth token endpoint shape
                msg = err.get("error_description") or err.get("error") or msg
                reason = err.get("error")
        except (ValueError, AttributeError):
            pass
        raise YouTubeError(f"{msg} (HTTP {e.code})", reason=reason, status=e.code) from None


def _post_form(url, fields):
    body = urllib.parse.urlencode(fields).encode()
    _, _, raw = _http("POST", url, body=body,
                      headers={"Content-Type": "application/x-www-form-urlencoded"})
    return json.loads(raw)


# ---------- OAuth ----------

def _pkce_pair():
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(48)).rstrip(b"=").decode()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def authorize(open_browser=webbrowser.open, timeout_s=300, scopes=None, token_file=None):
    """Desktop loopback flow: start a one-shot server on 127.0.0.1, send the user to Google,
    catch the redirect, swap the code for tokens. Returns the connected channel.
    scopes/token_file default to the uploader's; tools/analytics.py passes its read-only pair."""
    scopes = scopes or SCOPES
    token_file = token_file or TOKEN_FILE
    client = load_client()
    verifier, challenge = _pkce_pair()
    state = secrets.token_urlsafe(24)
    result = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if q.get("state", [None])[0] != state:
                self.send_response(400)
                self.end_headers()
                self.wfile.write(b"State mismatch. Close this tab and run auth again.")
                return
            result["code"] = q.get("code", [None])[0]
            result["error"] = q.get("error", [None])[0]
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            msg = "Signed in. You can close this tab." if result["code"] else "Sign-in was cancelled."
            self.wfile.write(f"<p style='font:16px system-ui'>{msg}</p>".encode())

        def log_message(self, *a):
            pass

    srv = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    srv.timeout = 1
    redirect_uri = f"http://127.0.0.1:{srv.server_address[1]}"
    url = AUTH_URL + "?" + urllib.parse.urlencode({
        "client_id": client["client_id"],
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(scopes),
        "access_type": "offline",
        "prompt": "consent",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": state,
    })
    print("Opening Google sign-in in your browser. If it doesn't open, visit:\n" + url, flush=True)
    open_browser(url)
    deadline = time.time() + timeout_s
    try:
        while "code" not in result and time.time() < deadline:
            srv.handle_request()
    finally:
        srv.server_close()
    if not result.get("code"):
        raise YouTubeError(f"Sign-in didn't complete ({result.get('error') or 'timed out'}).",
                           reason="authFailed")

    tok = _post_form(client["token_uri"], {
        "code": result["code"],
        "client_id": client["client_id"],
        "client_secret": client["client_secret"],
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
        "code_verifier": verifier,
    })
    if not tok.get("refresh_token"):
        raise YouTubeError("Google returned no refresh token; run auth again.", reason="noRefreshToken")
    saved = {
        "refresh_token": tok["refresh_token"],
        "access_token": tok.get("access_token"),
        "expires_at": time.time() + int(tok.get("expires_in", 0)),
        "scope": tok.get("scope", " ".join(scopes)),
        "connected_at": time.time(),
        "expires_after_days": SIGNIN_LIFETIME_DAYS if APP_IN_TESTING else None,
    }
    _write_private_json(token_file, saved)
    ch = my_channel(token_file=token_file)
    saved.update({"channel_id": ch["id"], "channel_title": ch["title"]})
    _write_private_json(token_file, saved)
    return ch


def access_token(token_file=None):
    token_file = token_file or TOKEN_FILE
    tok = load_token(token_file)
    if not tok or not tok.get("refresh_token"):
        raise YouTubeError("Not signed in to YouTube. Run: python3 tools/youtube.py auth", reason="notConnected")
    if tok.get("access_token") and tok.get("expires_at", 0) - 60 > time.time():
        return tok["access_token"]
    client = load_client()
    try:
        new = _post_form(client["token_uri"], {
            "client_id": client["client_id"],
            "client_secret": client["client_secret"],
            "refresh_token": tok["refresh_token"],
            "grant_type": "refresh_token",
        })
    except YouTubeError as e:
        if e.reason == "invalid_grant":
            raise YouTubeError(EXPIRED_HELP, reason="signInExpired", status=e.status) from None
        raise
    tok["access_token"] = new["access_token"]
    tok["expires_at"] = time.time() + int(new.get("expires_in", 3600))
    _write_private_json(token_file, tok)
    return tok["access_token"]


def _auth_headers(extra=None, token_file=None):
    h = {"Authorization": "Bearer " + access_token(token_file)}
    h.update(extra or {})
    return h


# ---------- API ----------

def my_channel(token_file=None):
    q = urllib.parse.urlencode({"part": "snippet", "mine": "true"})
    _, _, raw = _http("GET", f"{API_BASE}/youtube/v3/channels?{q}", headers=_auth_headers(token_file=token_file))
    items = json.loads(raw).get("items") or []
    if not items:
        raise YouTubeError("This Google account has no YouTube channel.", reason="noChannel")
    return {"id": items[0]["id"], "title": items[0]["snippet"]["title"]}


def video_status(video_id):
    q = urllib.parse.urlencode({"part": "status", "id": video_id})
    _, _, raw = _http("GET", f"{API_BASE}/youtube/v3/videos?{q}", headers=_auth_headers())
    items = json.loads(raw).get("items") or []
    return items[0]["status"] if items else None


def video_stats(video_ids):
    """Near-real-time public counters (Data API): {id: {"views", "likes", "comments"}}."""
    out = {}
    ids = list(video_ids)
    for i in range(0, len(ids), 50):
        q = urllib.parse.urlencode({"part": "statistics", "id": ",".join(ids[i:i + 50])})
        _, _, raw = _http("GET", f"{API_BASE}/youtube/v3/videos?{q}", headers=_auth_headers())
        for it in json.loads(raw).get("items") or []:
            st = it.get("statistics") or {}
            out[it["id"]] = {k: int(st.get(f, 0) or 0) for k, f in
                             (("views", "viewCount"), ("likes", "likeCount"), ("comments", "commentCount"))}
    return out


def has_analytics():
    tok = load_token() or {}
    return ANALYTICS_SCOPE in (tok.get("scope") or "").split()


def analytics(video_id, start, end, metrics, dimensions=None):
    """One YouTube Analytics report for one video, dates YYYY-MM-DD (Pacific time, inclusive).
    Returns a list of rows as dicts. Analytics data lags real time by a day or more."""
    if not has_analytics():
        raise YouTubeError(ANALYTICS_HELP, reason="noAnalyticsScope")
    q = {"ids": "channel==MINE", "startDate": start, "endDate": end,
         "metrics": ",".join(metrics), "filters": f"video=={video_id}"}
    if dimensions:
        q["dimensions"] = dimensions
    try:
        _, _, raw = _http("GET", f"{ANALYTICS_BASE}/v2/reports?{urllib.parse.urlencode(q)}",
                          headers=_auth_headers())
    except YouTubeError as e:
        if e.reason in ("accessNotConfigured", "SERVICE_DISABLED"):
            raise YouTubeError(ANALYTICS_API_HELP, reason="analyticsApiOff", status=e.status) from None
        if e.reason in ("insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"):
            raise YouTubeError(ANALYTICS_HELP, reason="noAnalyticsScope", status=e.status) from None
        raise
    d = json.loads(raw)
    cols = [h["name"] for h in d.get("columnHeaders") or []]
    return [dict(zip(cols, r)) for r in d.get("rows") or []]


def upload(path, snippet, status, timeout=600):
    """Resumable upload in one PUT (Shorts are a few MB). Returns the created video resource.
    Raises YouTubeError if Google refused before anything was created, UploadUncertain if the
    connection broke while the bytes were going up."""
    size = os.path.getsize(path)
    q = urllib.parse.urlencode({"uploadType": "resumable", "part": "snippet,status"})
    body = json.dumps({"snippet": snippet, "status": status}).encode("utf-8")
    _, headers, _ = _http("POST", f"{API_BASE}/upload/youtube/v3/videos?{q}", body=body,
                          headers=_auth_headers({
                              "Content-Type": "application/json; charset=UTF-8",
                              "X-Upload-Content-Length": str(size),
                              "X-Upload-Content-Type": "video/mp4",
                          }))
    session_url = headers.get("Location")
    if not session_url:
        raise YouTubeError("Google didn't return an upload session URL.", reason="noSession")
    with open(path, "rb") as f:
        data = f.read()
    try:
        _, _, raw = _http("PUT", session_url, body=data, timeout=timeout,
                          headers=_auth_headers({"Content-Type": "video/mp4",
                                                 "Content-Length": str(size)}))
    except YouTubeError as e:
        if e.status and e.status >= 500:
            raise UploadUncertain(f"Google answered {e} mid-upload; the video may or may not exist.") from None
        raise
    except (urllib.error.URLError, socket.timeout, ConnectionError, TimeoutError) as e:
        raise UploadUncertain(f"Connection lost during upload ({e}).") from None
    return json.loads(raw)


# ---------- CLI ----------

def main(argv):
    cmd = argv[1] if len(argv) > 1 else "whoami"
    try:
        if cmd == "auth":
            no_browser = "--no-browser" in argv[2:]
            ch = authorize(open_browser=(lambda _url: None) if no_browser else webbrowser.open, timeout_s=900)
            print(f"Connected to YouTube channel: {ch['title']} ({ch['id']})")
            print("Saved to .secrets/youtube-token.json (gitignored). If that's the wrong channel, "
                  "delete that file and run auth again with the right Google account/brand account.")
        elif cmd == "whoami":
            t = load_token()
            if not t:
                print("Not signed in. Run: python3 tools/youtube.py auth")
                return 1
            ch = my_channel()
            age, life = signin_age_days(), signin_lifetime_days()
            if life is None:
                left = "; this sign-in doesn't expire"
            else:
                left = f"; about {max(0.0, life - age):.1f} days before it expires" if age is not None else ""
            print(f"Signed in. Uploads go to: {ch['title']} ({ch['id']}){left}")
        else:
            print(__doc__)
            return 2
    except YouTubeError as e:
        print(str(e), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
