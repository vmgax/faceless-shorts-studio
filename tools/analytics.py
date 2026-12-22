#!/usr/bin/env python3
"""
analytics.py — read-only export of the channel's YouTube numbers to CSV (stdlib only).

Signs in with READ-ONLY permissions only (youtube.readonly + yt-analytics.readonly), using
its own token file, separate from the uploader's sign-in. It can't upload, edit, schedule or
delete anything: Google refuses those calls for this sign-in.

For every video on the channel (found through the channel's uploads list), it writes:
  analytics/videos.csv          one row per video: live counters, totals to date, first-7-days totals
  analytics/daily.csv           views, watch time, average view duration, ... per video per day
  analytics/traffic_sources.csv views + watch time per traffic source (Shorts feed, search, ...)
  analytics/retention.csv       the audience retention curve (100 points per video)
  analytics/content_types.csv   batch 1's content-type test: first-7-days views per tracker `type`

Rows are matched to batch-tracker.csv by youtube_video_id to get `batch_day` and `type`. The tracker
is only read, never written (studio.py metrics owns its day-2 / day-7 columns).

Setup (once): docs/setup-youtube.md. Secrets stay in .secrets/ (gitignored):
  .secrets/client_secret.json      the Desktop-app OAuth client (the same one youtube.py uses)
  .secrets/analytics-token.json    written by `auth`: the read-only refresh token

Commands (run from the repo root):
  python3 tools/analytics.py auth [--no-browser]   # one-time Google sign-in, read-only
  python3 tools/analytics.py whoami                # which channel the read-only sign-in reads
  python3 tools/analytics.py pull [--out DIR]      # write the CSVs (default: analytics/)

Dates are US Pacific calendar days, as YouTube Analytics reports them. Analytics runs a day or
two behind the live view counter, so a video's "first 7 days" (its Pacific publish date + 6)
counts as complete only 3 days after that (the same rule studio.py metrics uses).
Quota: about 5 Analytics requests per video and 1 Data API unit per 50 videos; far under the
free daily limits.
"""
import argparse
import csv
import datetime as dt
import json
import os
import re
import statistics
import sys
import urllib.parse
import webbrowser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import youtube  # noqa: E402  (shares the OAuth flow, HTTP and error handling)

ROOT = youtube.ROOT
SCOPES = [
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
]
TOKEN_FILE = os.path.join(youtube.SECRETS_DIR, "analytics-token.json")
TRACKER = os.path.join(ROOT, "batch-tracker.csv")
D7_DAYS = 7
ANALYTICS_LAG_DAYS = 3

# Metric names from developers.google.com/youtube/analytics/channel_reports (checked 2026-12-17).
TOTAL_METRICS = ["views", "engagedViews", "estimatedMinutesWatched", "averageViewDuration",
                 "averageViewPercentage", "likes", "comments", "shares", "subscribersGained",
                 "subscribersLost"]
DAILY_METRICS = TOTAL_METRICS
TRAFFIC_METRICS = ["views", "engagedViews", "estimatedMinutesWatched"]
RETENTION_METRICS = ["audienceWatchRatio", "relativeRetentionPerformance"]

NOT_SIGNED_IN = ("Not signed in for analytics. Run once: python3 tools/analytics.py auth "
                 "(read-only; see docs/setup-youtube.md)")
API_OFF_HELP = ("Google says the {api} is off for this Google Cloud project. Enable it in "
                "console.cloud.google.com -> APIs & Services -> Library, wait a minute, and try again.")


# ---------- dates ----------

def pacific_date(t):
    from zoneinfo import ZoneInfo
    return t.astimezone(ZoneInfo("America/Los_Angeles")).date()


def parse_rfc3339(s):
    if not s:
        return None
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def iso_duration_s(s):
    """ISO 8601 duration from the Data API (PT1M5S) -> seconds."""
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", s or "")
    if not m:
        return None
    d, h, mi, se = (int(x or 0) for x in m.groups())
    return ((d * 24 + h) * 60 + mi) * 60 + se


# ---------- API ----------

def _get(base, path, params):
    url = f"{base}{path}?{urllib.parse.urlencode(params)}"
    try:
        _, _, raw = youtube._http("GET", url, headers=youtube._auth_headers(token_file=TOKEN_FILE))
    except youtube.YouTubeError as e:
        if e.reason in ("notConnected",):
            raise youtube.YouTubeError(NOT_SIGNED_IN, reason=e.reason) from None
        if e.reason in ("accessNotConfigured", "SERVICE_DISABLED"):
            api = "YouTube Analytics API" if base == youtube.ANALYTICS_BASE else "YouTube Data API v3"
            raise youtube.YouTubeError(API_OFF_HELP.format(api=api), reason="apiOff", status=e.status) from None
        if e.reason == "signInExpired":
            raise youtube.YouTubeError("The read-only analytics sign-in expired or was revoked. "
                                       "Reconnect with: python3 tools/analytics.py auth",
                                       reason=e.reason, status=e.status) from None
        raise
    return json.loads(raw)


def channel():
    d = _get(youtube.API_BASE, "/youtube/v3/channels", {"part": "snippet,contentDetails", "mine": "true"})
    items = d.get("items") or []
    if not items:
        raise youtube.YouTubeError("This Google account has no YouTube channel.", reason="noChannel")
    it = items[0]
    return {"id": it["id"], "title": it["snippet"]["title"],
            "uploads": it["contentDetails"]["relatedPlaylists"]["uploads"]}


def upload_ids(playlist_id):
    ids, page = [], None
    while True:
        p = {"part": "contentDetails", "playlistId": playlist_id, "maxResults": 50}
        if page:
            p["pageToken"] = page
        d = _get(youtube.API_BASE, "/youtube/v3/playlistItems", p)
        ids += [it["contentDetails"]["videoId"] for it in d.get("items") or []]
        page = d.get("nextPageToken")
        if not page:
            return ids


def video_details(ids):
    out = {}
    for i in range(0, len(ids), 50):
        d = _get(youtube.API_BASE, "/youtube/v3/videos",
                 {"part": "snippet,contentDetails,statistics,status", "id": ",".join(ids[i:i + 50])})
        for it in d.get("items") or []:
            sn, st, ss = it.get("snippet") or {}, it.get("statistics") or {}, it.get("status") or {}
            out[it["id"]] = {
                "title": sn.get("title", ""),
                "published_at": sn.get("publishedAt"),
                "privacy": ss.get("privacyStatus", ""),
                "duration_s": iso_duration_s((it.get("contentDetails") or {}).get("duration")),
                "live_views": int(st.get("viewCount", 0) or 0),
                "live_likes": int(st.get("likeCount", 0) or 0),
                "live_comments": int(st.get("commentCount", 0) or 0),
            }
    return out


def report(video_id, start, end, metrics, dimensions=None, sort=None):
    q = {"ids": "channel==MINE", "startDate": start.isoformat(), "endDate": end.isoformat(),
         "metrics": ",".join(metrics), "filters": f"video=={video_id}"}
    if dimensions:
        q["dimensions"] = dimensions
    if sort:
        q["sort"] = sort
    d = _get(youtube.ANALYTICS_BASE, "/v2/reports", q)
    cols = [h["name"] for h in d.get("columnHeaders") or []]
    return [dict(zip(cols, r)) for r in d.get("rows") or []]


# ---------- tracker (read-only) ----------

def tracker_by_video(path=None):
    path = path or TRACKER
    if not os.path.exists(path):
        return {}
    with open(path, newline="", encoding="utf-8") as f:
        return {r["youtube_video_id"].strip(): r for r in csv.DictReader(f)
                if (r.get("youtube_video_id") or "").strip()}


# ---------- pull ----------

def _r(x, digits=2):
    if x is None or x == "":
        return ""
    if isinstance(x, (int,)) or (isinstance(x, float) and digits == 0):
        return str(int(round(x)))
    return f"{float(x):.{digits}f}"


def _totals(rows):
    return dict(rows[0]) if rows else {}


def pull(out_dir, now=None, log=print):
    now = now or dt.datetime.now(dt.timezone.utc)
    today = pacific_date(now)
    pulled_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    ch = channel()
    log(f"Channel: {ch['title']} ({ch['id']})")
    details = video_details(upload_ids(ch["uploads"]))
    tracker = tracker_by_video()

    videos, daily, traffic, retention = [], [], [], []
    for vid, v in sorted(details.items(), key=lambda kv: kv[1]["published_at"] or ""):
        t = tracker.get(vid, {})
        pub = parse_rfc3339(v["published_at"])
        row = {"video_id": vid, "batch_day": t.get("day", ""), "type": t.get("type", ""), "title": v["title"],
               "privacy": v["privacy"], "published_at_utc": pub.strftime("%Y-%m-%d %H:%M") if pub else "",
               "duration_s": v["duration_s"] if v["duration_s"] is not None else "",
               "live_views": v["live_views"], "live_likes": v["live_likes"], "live_comments": v["live_comments"],
               "pulled_at_utc": pulled_at}
        start = pacific_date(pub) if pub else None
        if v["privacy"] != "public" or not start or start > today:
            log(f"  skip analytics: {vid} ({v['privacy']}, not public yet)  {v['title'][:50]}")
            videos.append(row)
            continue

        tot = _totals(report(vid, start, today, TOTAL_METRICS))
        for m in TOTAL_METRICS:
            row[m] = tot.get(m, "")
        d7_end = start + dt.timedelta(days=D7_DAYS - 1)
        row["d7_window"] = f"{start.isoformat()}..{d7_end.isoformat()}"
        row["d7_complete"] = "yes" if today >= d7_end + dt.timedelta(days=ANALYTICS_LAG_DAYS) else "no"
        d7 = _totals(report(vid, start, min(d7_end, today), TOTAL_METRICS))
        for m in ("views", "engagedViews", "estimatedMinutesWatched", "averageViewDuration",
                  "averageViewPercentage", "shares", "subscribersGained"):
            row[f"{m}_d7"] = d7.get(m, "")

        for r in report(vid, start, today, DAILY_METRICS, dimensions="day", sort="day"):
            daily.append({"video_id": vid, "batch_day": row["batch_day"], "type": row["type"],
                          "date": r.pop("day"), **r})
        for r in report(vid, start, today, TRAFFIC_METRICS, dimensions="insightTrafficSourceType", sort="-views"):
            traffic.append({"video_id": vid, "batch_day": row["batch_day"], "type": row["type"], **r})
        for r in report(vid, start, today, RETENTION_METRICS, dimensions="elapsedVideoTimeRatio",
                        sort="elapsedVideoTimeRatio"):
            retention.append({"video_id": vid, "batch_day": row["batch_day"], "type": row["type"], **r})
        videos.append(row)
        log(f"  {vid}  day {row['batch_day'] or '-':>2}  {row['type'] or '-':<8} views {tot.get('views', 0):>6}"
            f"  first-7-days {d7.get('views', 0):>6} ({'complete' if row['d7_complete'] == 'yes' else 'so far'})"
            f"  avg viewed {_r(tot.get('averageViewPercentage'), 1) or '-'}%  {v['title'][:40]}")

    types = content_types(videos)
    os.makedirs(out_dir, exist_ok=True)
    video_cols = ["video_id", "batch_day", "type", "title", "privacy", "published_at_utc", "duration_s",
                  "live_views", "live_likes", "live_comments", *TOTAL_METRICS, "d7_window", "d7_complete",
                  "views_d7", "engagedViews_d7", "estimatedMinutesWatched_d7", "averageViewDuration_d7",
                  "averageViewPercentage_d7", "shares_d7", "subscribersGained_d7", "pulled_at_utc"]
    _write_csv(os.path.join(out_dir, "videos.csv"), video_cols, videos)
    _write_csv(os.path.join(out_dir, "daily.csv"), ["video_id", "batch_day", "type", "date", *DAILY_METRICS], daily)
    _write_csv(os.path.join(out_dir, "traffic_sources.csv"),
               ["video_id", "batch_day", "type", "insightTrafficSourceType", *TRAFFIC_METRICS], traffic)
    _write_csv(os.path.join(out_dir, "retention.csv"),
               ["video_id", "batch_day", "type", "elapsedVideoTimeRatio", *RETENTION_METRICS], retention)
    _write_csv(os.path.join(out_dir, "content_types.csv"), CONTENT_TYPE_COLS, types)
    log(f"Wrote {len(videos)} videos to {os.path.relpath(out_dir, os.getcwd())}/ "
        f"(videos, daily, traffic_sources, retention, content_types).")
    if types:
        log("Content-type test (first-7-days views, complete windows only):")
        for t in types:
            log(f"  {t['type']:<10} {t['shorts_complete']}/{t['shorts_published']} complete"
                f"  mean {t['views_d7_mean'] or '-':>8}  median {t['views_d7_median'] or '-':>8}")
    return {"videos": videos, "daily": daily, "traffic": traffic, "retention": retention, "types": types}


CONTENT_TYPE_COLS = ["type", "shorts_published", "shorts_complete", "views_d7_mean", "views_d7_median",
                     "views_d7_min", "views_d7_max", "engagedViews_d7_mean", "averageViewPercentage_d7_mean",
                     "estimatedMinutesWatched_d7_mean", "batch_days_complete"]


def content_types(videos):
    """Batch 1's test: per tracker type, the first-7-days views of Shorts whose window is complete.
    With 3 Shorts per type, report the spread too; one viral Short can swing a mean."""
    by = {}
    for v in videos:
        if v.get("type") and v.get("privacy") == "public":
            by.setdefault(v["type"], []).append(v)
    out = []
    for typ, vs in sorted(by.items()):
        done = [v for v in vs if v.get("d7_complete") == "yes" and v.get("views_d7") != ""]
        views = [float(v["views_d7"]) for v in done]

        def mean(key):
            xs = [float(v[key]) for v in done if v.get(key) not in ("", None)]
            return _r(statistics.mean(xs), 1) if xs else ""
        out.append({
            "type": typ, "shorts_published": len(vs), "shorts_complete": len(done),
            "views_d7_mean": _r(statistics.mean(views), 1) if views else "",
            "views_d7_median": _r(statistics.median(views), 1) if views else "",
            "views_d7_min": _r(min(views), 0) if views else "",
            "views_d7_max": _r(max(views), 0) if views else "",
            "engagedViews_d7_mean": mean("engagedViews_d7"),
            "averageViewPercentage_d7_mean": mean("averageViewPercentage_d7"),
            "estimatedMinutesWatched_d7_mean": mean("estimatedMinutesWatched_d7"),
            "batch_days_complete": " ".join(sorted((v["batch_day"] for v in done), key=lambda d: int(d) if d.isdigit() else 0)),
        })
    return out


def _write_csv(path, cols, rows):
    tmp = path + ".tmp"
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({c: r.get(c, "") for c in cols})
    os.replace(tmp, path)


# ---------- CLI ----------

def main(argv=None):
    p = argparse.ArgumentParser(description="Read-only YouTube analytics export to CSV.")
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("auth", help="one-time read-only Google sign-in")
    a.add_argument("--no-browser", action="store_true", help="print the sign-in link instead of opening it")
    sub.add_parser("whoami", help="which channel the read-only sign-in reads")
    pl = sub.add_parser("pull", help="write the CSVs")
    pl.add_argument("--out", default=os.path.join(ROOT, "analytics"), help="output folder (default: analytics/)")
    args = p.parse_args(argv)
    try:
        if args.cmd == "auth":
            opener = (lambda _url: None) if args.no_browser else webbrowser.open
            ch = youtube.authorize(open_browser=opener, timeout_s=900, scopes=SCOPES, token_file=TOKEN_FILE)
            print(f"Connected (read-only) to YouTube channel: {ch['title']} ({ch['id']})")
            print("Saved to .secrets/analytics-token.json (gitignored). If that's the wrong channel, delete "
                  "that file and run auth again, picking the channel's brand account.")
        elif args.cmd == "whoami":
            if not youtube.load_token(TOKEN_FILE):
                print(NOT_SIGNED_IN)
                return 1
            ch = channel()
            print(f"Signed in (read-only). Analytics come from: {ch['title']} ({ch['id']})")
        elif args.cmd == "pull":
            pull(args.out)
    except youtube.YouTubeError as e:
        print(str(e), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
