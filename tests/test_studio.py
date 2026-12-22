"""Tests for tools/studio.py + tools/youtube.py against a fake local Google server.

Run from the repo root:  python3 -m unittest discover -s tests -v
Needs ffmpeg/ffprobe (makes two 1-second test clips). Never touches the network or a real channel.
"""
import datetime as dt
import http.server
import json
import os
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "tools"))
import studio  # noqa: E402
import youtube  # noqa: E402

UTC = dt.timezone.utc
LOCAL = dt.timezone(dt.timedelta(hours=8))

SCRIPT = """# short-99 · test

**The idea.** A test plane is very long. It is longer than this.

## Facts (verified)

| claim | value | source |
|---|---|---|
| length | 1 m | example.com/page; SKYbrary B744 |
| span | 2 m | Wikipedia, *Plane* (ICAO Annex 14 cited) |
| gap | 1 m | computed |

---
"""

TRACKER = ("day,type,idea_no,short_folder,working_title,published_at_local,duration_s,views_d7,notes\n"
           "1,why,1,short-99-test,A test plane is very long,,,,\n"
           "2,record,2,short-98-test,Second test,,,,\n"
           "3,history,3,,Third test idea,,,,\n")


class FakeGoogle:
    """Just enough of OAuth + YouTube Data API v3 for the client."""

    def __init__(self):
        self.uploads, self.inits, self.mode = [], [], "ok"
        self.published = {}
        self.views = {}      # video id -> live view count (Data API statistics)
        self.reports = []    # every Analytics query received
        fake = self

        class H(http.server.BaseHTTPRequestHandler):
            def _json(self, code, obj, headers=None):
                data = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def _body(self):
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))

            def _authed(self):
                return self.headers.get("Authorization") == "Bearer AT"

            def do_POST(self):
                u = urllib.parse.urlparse(self.path)
                if u.path == "/token":
                    f = urllib.parse.parse_qs(self._body().decode())
                    if f["grant_type"][0] == "authorization_code":
                        assert f["code"][0] == "CODE" and f.get("code_verifier")
                        return self._json(200, {"access_token": "AT", "expires_in": 3600, "refresh_token": "RT"})
                    if fake.mode == "expired":
                        return self._json(400, {"error": "invalid_grant",
                                                "error_description": "Token has been expired or revoked."})
                    return self._json(200, {"access_token": "AT", "expires_in": 3600})
                if u.path == "/upload/youtube/v3/videos":
                    if not self._authed():
                        return self._json(401, {"error": {"message": "no auth", "errors": [{"reason": "authError"}]}})
                    body = json.loads(self._body())
                    if fake.mode == "quota":
                        return self._json(403, {"error": {"message": "quota", "errors": [{"reason": "quotaExceeded"}]}})
                    fake.inits.append({"query": urllib.parse.parse_qs(u.query), "body": body,
                                       "len": self.headers.get("X-Upload-Content-Length")})
                    port = self.server.server_address[1]
                    return self._json(200, {}, {"Location": f"http://127.0.0.1:{port}/session/{len(fake.inits)}"})
                self._json(404, {})

            def do_PUT(self):
                data = self._body()
                if fake.mode == "drop":
                    self.close_connection = True
                    self.connection.shutdown(socket.SHUT_RDWR)
                    return
                n = len(fake.uploads) + 1
                vid = f"vid{n}"
                fake.uploads.append(len(data))
                fake.published[vid] = fake.inits[-1]["body"]["status"]["publishAt"]
                self._json(200, {"id": vid, "status": {"privacyStatus": "private"}})

            def do_GET(self):
                u = urllib.parse.urlparse(self.path)
                q = urllib.parse.parse_qs(u.query)
                if u.path == "/youtube/v3/channels" and self._authed():
                    return self._json(200, {"items": [{"id": "UC123", "snippet": {"title": "Test Channel"}}]})
                if u.path == "/youtube/v3/videos" and self._authed() and q.get("part") == ["statistics"]:
                    ids = q["id"][0].split(",")
                    return self._json(200, {"items": [{"id": v, "statistics": {
                        "viewCount": str(fake.views.get(v, 0)), "likeCount": "3", "commentCount": "1"}} for v in ids]})
                if u.path == "/v2/reports":
                    if not self._authed():
                        return self._json(401, {"error": {"message": "no auth", "errors": [{"reason": "authError"}]}})
                    if fake.mode == "noanalytics":
                        return self._json(403, {"error": {"message": "YouTube Analytics API has not been used",
                                                          "errors": [{"reason": "accessNotConfigured"}]}})
                    fake.reports.append(q)
                    if q.get("dimensions") == ["country"]:
                        return self._json(200, {"columnHeaders": [{"name": "country"}, {"name": "views"}],
                                                "rows": [["US", 60], ["PH", 30], ["GB", 10]]})
                    names = q["metrics"][0].split(",")
                    vals = {"views": 500, "averageViewPercentage": 87.25, "averageViewDuration": 25,
                            "likes": 12, "comments": 2, "shares": 4, "subscribersGained": 3,
                            "engagedViews": 200}
                    return self._json(200, {"columnHeaders": [{"name": n} for n in names],
                                            "rows": [[vals[n] for n in names]]})
                if u.path == "/youtube/v3/videos" and self._authed():
                    vid = q["id"][0]
                    return self._json(200, {"items": [{"status": {"privacyStatus": "private",
                                                                  "publishAt": fake.published.get(vid)}}]})
                self._json(404, {})

            def log_message(self, *a):
                pass

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


def make_clip(path, audio=True, size="108x192"):
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=navy:s={size}:d=1"]
    if audio:
        cmd += ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-shortest"]
    cmd += ["-t", "1", "-pix_fmt", "yuv420p", path]
    subprocess.run(cmd, check=True)


class StudioTestBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.clips = tempfile.mkdtemp()
        make_clip(os.path.join(cls.clips, "ok.mp4"))
        make_clip(os.path.join(cls.clips, "silent.mp4"), audio=False)
        make_clip(os.path.join(cls.clips, "wide.mp4"), size="192x108")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.clips)

    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.g = FakeGoogle()
        self.saved = {k: getattr(studio, k) for k in ("ROOT", "TRACKER", "CONFIG", "LOCKFILE")}
        self.saved_yt = {k: getattr(youtube, k) for k in ("SECRETS_DIR", "CLIENT_FILE", "TOKEN_FILE", "API_BASE",
                                                          "ANALYTICS_BASE")}
        studio.ROOT = self.root
        studio.TRACKER = os.path.join(self.root, "batch-tracker.csv")
        studio.CONFIG = os.path.join(self.root, "studio.json")
        studio.LOCKFILE = os.path.join(self.root, ".studio.lock")
        sec = os.path.join(self.root, ".secrets")
        youtube.SECRETS_DIR, youtube.CLIENT_FILE = sec, os.path.join(sec, "client_secret.json")
        youtube.TOKEN_FILE, youtube.API_BASE = os.path.join(sec, "youtube-token.json"), self.g.base
        youtube.ANALYTICS_BASE = self.g.base
        with open(studio.TRACKER, "w") as f:
            f.write(TRACKER)
        with open(studio.CONFIG, "w") as f:
            json.dump({"batch_start_date": "2027-01-05", "utc_offset_hours": 8, "duration_s": {"min": 0, "max": 5},
                       "hashtags": ["#shorts", "#aviation"], "tags": ["aviation"]}, f)
        for folder in ("short-99-test", "short-98-test"):
            os.makedirs(os.path.join(self.root, "shorts", folder, "output"))
            with open(os.path.join(self.root, "shorts", folder, "script.md"), "w") as f:
                f.write(SCRIPT)
            shutil.copy(os.path.join(self.clips, "ok.mp4"), os.path.join(self.root, "shorts", folder, "output", "final.mp4"))
        self.now = dt.datetime(2027, 1, 1, 12, 0, tzinfo=UTC)

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(studio, k, v)
        for k, v in self.saved_yt.items():
            setattr(youtube, k, v)
        self.g.close()
        shutil.rmtree(self.root)

    # helpers
    def finalize(self, day, folder="short-99-test", approve=True):
        studio.main(["stage", str(day), "final", "--final",
                     os.path.join(self.root, "shorts", folder, "output", "final.mp4")])
        studio.main(["meta", str(day)])
        if approve:
            studio.approve_meta(day)

    def connect(self, analytics=False):
        os.makedirs(youtube.SECRETS_DIR, exist_ok=True)
        with open(youtube.CLIENT_FILE, "w") as f:
            json.dump({"installed": {"client_id": "cid", "client_secret": "cs",
                                     "token_uri": self.g.base + "/token"}}, f)
        youtube._write_private_json(youtube.TOKEN_FILE, {"refresh_token": "RT", "access_token": "AT",
                                                         "expires_at": 9e12, "channel_id": "UC123",
                                                         "channel_title": "Test Channel",
                                                         "scope": " ".join(youtube.SCOPES if analytics else youtube.SCOPES[:2])})

    def row(self, day):
        rows, _ = studio.load_tracker()
        return studio.find_row(rows, day)


class TimeAndMeta(StudioTestBase):
    def test_publish_time_is_7am_local(self):
        cfg = studio.load_config()
        self.assertEqual(studio.rfc3339_utc(studio.publish_at(cfg, 1)), "2027-01-04T23:00:00Z")
        self.assertEqual(studio.rfc3339_utc(studio.publish_at(cfg, 12)), "2027-01-15T23:00:00Z")

    def test_no_start_date_means_no_time(self):
        cfg = studio.load_config()
        cfg["batch_start_date"] = None
        self.assertIsNone(studio.publish_at(cfg, 1))

    def test_draft_meta_from_script(self):
        self.finalize(1, approve=False)
        meta = studio.load_meta(self.row(1))
        self.assertEqual(meta["title"], "A test plane is very long")
        self.assertEqual(meta["description"],
                         "A test plane is very long.\n\nSources: example.com, skybrary.aero, wikipedia.org\n\n#shorts #aviation")
        self.assertNotIn("icao", meta["description"])
        self.assertFalse(meta["reviewed"])

    def test_script_title_from_production_notes(self):
        self.assertEqual(studio.script_title(
            "## Production notes\n\n- **Title:** `Why planes leave white trails: they're clouds` (44)\n"),
            "Why planes leave white trails: they're clouds")
        # no backticks (older scripts) or no line at all: fall back to the tracker's working title
        self.assertIsNone(studio.script_title("**Title (= the hook, 60 characters):** America's first ticket"))
        self.assertIsNone(studio.script_title("**The idea.** A plane."))

    def test_real_short13_sources(self):
        with open(os.path.join(REPO, "tests", "fixtures", "script-example.md")) as f:
            doms = studio.source_domains(f.read())
        self.assertEqual(doms[:3], ["si.edu", "nps.gov", "nasa.gov"])
        self.assertIn("thisdayinaviation.com", doms)

    def test_editing_after_approval_unapproves(self):
        self.finalize(1)
        self.assertTrue(studio.meta_approved(studio.load_meta(self.row(1))))
        p = studio.meta_path(self.row(1))
        m = json.load(open(p))
        m["description"] += " edited"
        json.dump(m, open(p, "w"))
        self.assertFalse(studio.meta_approved(studio.load_meta(self.row(1))))

    def test_meta_rejects_angle_brackets(self):
        errs, _ = studio.meta_problems({"title": "a <b>", "description": "x"}, studio.load_config())
        self.assertTrue(any("<" in e for e in errs))

    def test_tracker_gets_studio_columns(self):
        rows, fields = studio.load_tracker()
        self.assertEqual(fields[5:9], ["publish_date", "stage", "final_file", "youtube_video_id"])
        self.assertTrue(all(r["stage"] == "idea" for r in rows))


class Readiness(StudioTestBase):
    def blockers(self, day=1, now=None):
        return studio.check_ready(self.row(day), studio.load_config(), now or self.now)[0]

    def test_ready_when_everything_is_in_place(self):
        self.finalize(1)
        b, w, plan = studio.check_ready(self.row(1), studio.load_config(), self.now)
        self.assertEqual(b, [])
        self.assertEqual(studio.rfc3339_utc(plan["publish_at"]), "2027-01-04T23:00:00Z")

    def test_unapproved_meta_blocks(self):
        self.finalize(1, approve=False)
        self.assertIn("title/description not approved yet", self.blockers())

    def test_not_final_blocks(self):
        self.assertTrue(any("needs 'final'" in b for b in self.blockers(3)))

    def test_freetier_file_blocks(self):
        self.finalize(1)
        ft = os.path.join(self.root, "shorts", "short-99-test", "output", "freetier")
        os.makedirs(ft)
        shutil.copy(os.path.join(self.clips, "ok.mp4"), os.path.join(ft, "x.mp4"))
        studio.main(["stage", "1", "final", "--final", os.path.join(ft, "x.mp4")])
        self.assertTrue(any("free-tier" in b for b in self.blockers()))

    def test_silent_or_wide_file_blocks(self):
        self.finalize(1)
        for clip, msg in (("silent.mp4", "no audio"), ("wide.mp4", "isn't vertical")):
            shutil.copy(os.path.join(self.clips, clip), os.path.join(self.root, "shorts", "short-99-test", "output", "final.mp4"))
            self.assertTrue(any(msg in b for b in self.blockers()), clip)

    def test_past_or_too_soon_blocks(self):
        self.finalize(1)
        late = dt.datetime(2027, 1, 4, 22, 30, tzinfo=UTC)  # 30 min before day 1 goes live
        self.assertTrue(any("in the past or under" in b for b in self.blockers(now=late)))

    def test_start_date_refused_after_upload(self):
        self.finalize(1)
        self.connect()
        studio.schedule(days=[1], go=True, now=self.now)
        with self.assertRaises(studio.StudioError):
            studio.cmd_start(type("A", (), {"date": "2099-01-01"})())


class Scheduling(StudioTestBase):
    def test_dry_run_uploads_nothing(self):
        self.finalize(1)
        self.connect()
        rep = studio.schedule(go=False, now=self.now)
        self.assertEqual([i["day"] for i in rep["ready"]], [1])
        self.assertEqual(rep["channel"], "Test Channel")
        self.assertEqual(self.g.inits, [])

    def test_go_uploads_private_with_publish_time_and_never_twice(self):
        self.finalize(1)
        self.finalize(2, folder="short-98-test")
        self.connect()
        rep = studio.schedule(go=True, now=self.now, log=lambda *_: None)
        self.assertEqual([r["ok"] for r in rep["results"]], [True, True])
        self.assertNotIn("warning", rep["results"][0])
        body = self.g.inits[0]["body"]
        self.assertEqual(body["status"], {"privacyStatus": "private", "publishAt": "2027-01-04T23:00:00Z",
                                          "selfDeclaredMadeForKids": False, "containsSyntheticMedia": False})
        self.assertEqual(body["snippet"]["title"], "A test plane is very long")
        self.assertEqual(body["snippet"]["categoryId"], "28")
        self.assertEqual(self.g.inits[0]["query"]["part"], ["snippet,status"])
        self.assertEqual(int(self.g.inits[0]["len"]), self.g.uploads[0])
        r1 = self.row(1)
        self.assertEqual((r1["youtube_video_id"], r1["stage"], r1["published_at_local"]),
                         ("vid1", "scheduled", "2027-01-05 07:00"))
        self.assertEqual(self.row(2)["published_at_local"], "2027-01-06 07:00")
        again = studio.schedule(go=True, now=self.now)
        self.assertEqual(again["ready"], [])
        self.assertEqual(len(self.g.uploads), 2)
        again = studio.schedule(days=[1], go=True, now=self.now)
        self.assertTrue(any("already uploaded" in b for b in again["skipped"][0]["blockers"]))

    def test_stage_goes_live_after_publish_time(self):
        self.finalize(1)
        self.connect()
        studio.schedule(days=[1], go=True, now=self.now)
        cfg = studio.load_config()
        self.assertEqual(studio.effective_stage(self.row(1), cfg, self.now), "scheduled")
        later = dt.datetime(2027, 1, 5, 0, 0, tzinfo=UTC)
        self.assertEqual(studio.effective_stage(self.row(1), cfg, later), "live")

    def test_broken_upload_marks_check_studio_and_stops(self):
        self.finalize(1)
        self.finalize(2, folder="short-98-test")
        self.connect()
        self.g.mode = "drop"
        rep = studio.schedule(go=True, now=self.now)
        self.assertEqual(len(rep["results"]), 1)
        self.assertFalse(rep["results"][0]["ok"])
        self.assertEqual(self.row(1)["youtube_video_id"], studio.CHECK_STUDIO)
        self.assertEqual(self.row(2)["youtube_video_id"], "")
        self.g.mode = "ok"
        rep = studio.schedule(go=True, now=self.now)
        self.assertEqual([i["day"] for i in rep["ready"]], [2])  # day 1 stays blocked

    def test_quota_error_stops_and_leaves_rows_untouched(self):
        self.finalize(1)
        self.finalize(2, folder="short-98-test")
        self.connect()
        self.g.mode = "quota"
        rep = studio.schedule(go=True, now=self.now)
        self.assertEqual(len(rep["results"]), 1)
        self.assertIn("quota", rep["results"][0]["error"])
        self.assertEqual(self.row(1)["youtube_video_id"], "")
        self.assertEqual(self.row(1)["stage"], "final")

    def test_go_without_signin_refuses(self):
        self.finalize(1)
        with self.assertRaises(studio.StudioError):
            studio.schedule(go=True, now=self.now)
        self.assertEqual(self.g.inits, [])

    def _age_signin(self, days, access_token_valid=True):
        tok = youtube.load_token()
        tok["connected_at"] = __import__("time").time() - days * 86400
        if not access_token_valid:
            tok.update(access_token="OLD", expires_at=0)
        youtube._write_private_json(youtube.TOKEN_FILE, tok)

    def test_week_old_signin_blocks_upload_with_clear_message(self):
        self.finalize(1)
        self.connect()
        self._age_signin(7.2)
        rep = studio.schedule(go=False, now=self.now)
        self.assertTrue(rep["signin_expired"])
        self.assertIn("youtube.py auth", rep["signin_warning"])
        with self.assertRaises(studio.StudioError) as cm:
            studio.schedule(go=True, now=self.now)
        self.assertIn("expired", str(cm.exception))
        self.assertEqual(self.g.inits, [])

    def test_nearly_expired_signin_warns_but_allows(self):
        self.finalize(1)
        self.connect()
        self._age_signin(6.5)
        rep = studio.schedule(go=True, now=self.now)
        self.assertIn("expires in about", rep["signin_warning"])
        self.assertTrue(rep["results"][0]["ok"])

    def test_production_signin_never_expires(self):
        self.finalize(1)
        self.connect()
        tok = youtube.load_token()
        tok["expires_after_days"] = None  # made after the app went to production
        youtube._write_private_json(youtube.TOKEN_FILE, tok)
        self._age_signin(30)
        self.assertIsNone(youtube.signin_lifetime_days())
        rep = studio.schedule(go=True, now=self.now)
        self.assertIsNone(rep["signin_warning"])
        self.assertTrue(rep["results"][0]["ok"])

    def test_google_revoked_refresh_token_gives_reconnect_hint(self):
        self.finalize(1)
        self.finalize(2, folder="short-98-test")
        self.connect()
        self._age_signin(2, access_token_valid=False)
        self.g.mode = "expired"
        rep = studio.schedule(go=True, now=self.now)
        self.assertEqual(len(rep["results"]), 1)  # stops instead of failing every row
        self.assertIn("python3 tools/youtube.py auth", rep["results"][0]["error"])
        self.assertEqual(self.row(1)["youtube_video_id"], "")

    def test_expired_access_token_is_refreshed(self):
        self.finalize(1)
        self.connect()
        tok = youtube.load_token()
        tok.update(access_token="OLD", expires_at=0)
        youtube._write_private_json(youtube.TOKEN_FILE, tok)
        rep = studio.schedule(days=[1], go=True, now=self.now)
        self.assertTrue(rep["results"][0]["ok"])
        self.assertEqual(youtube.load_token()["access_token"], "AT")


class OAuth(StudioTestBase):
    def test_loopback_signin_saves_token_and_channel(self):
        os.makedirs(youtube.SECRETS_DIR)
        with open(youtube.CLIENT_FILE, "w") as f:
            json.dump({"installed": {"client_id": "cid", "client_secret": "cs", "token_uri": self.g.base + "/token"}}, f)
        seen = {}

        def fake_browser(url):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            seen.update(q)
            target = q["redirect_uri"][0] + "/?" + urllib.parse.urlencode({"code": "CODE", "state": q["state"][0]})
            threading.Thread(target=lambda: urllib.request.urlopen(target, timeout=5).read(), daemon=True).start()

        ch = youtube.authorize(open_browser=fake_browser, timeout_s=10)
        self.assertEqual(ch, {"id": "UC123", "title": "Test Channel"})
        self.assertEqual(seen["code_challenge_method"], ["S256"])
        self.assertIn("https://www.googleapis.com/auth/youtube.upload", seen["scope"][0])
        self.assertTrue(seen["redirect_uri"][0].startswith("http://127.0.0.1:"))
        tok = youtube.load_token()
        self.assertEqual((tok["refresh_token"], tok["channel_title"]), ("RT", "Test Channel"))
        self.assertLess(youtube.signin_age_days(), 0.01)
        self.assertEqual(tok["expires_after_days"], 7 if youtube.APP_IN_TESTING else None)
        self.assertEqual(stat.S_IMODE(os.stat(youtube.TOKEN_FILE).st_mode), 0o600)

    def test_wrong_state_is_rejected(self):
        os.makedirs(youtube.SECRETS_DIR)
        with open(youtube.CLIENT_FILE, "w") as f:
            json.dump({"installed": {"client_id": "cid", "token_uri": self.g.base + "/token"}}, f)

        def evil_browser(url):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            target = q["redirect_uri"][0] + "/?code=CODE&state=forged"
            threading.Thread(target=lambda: self._quiet_get(target), daemon=True).start()

        with self.assertRaises(youtube.YouTubeError):
            youtube.authorize(open_browser=evil_browser, timeout_s=2)
        self.assertIsNone(youtube.load_token())

    @staticmethod
    def _quiet_get(url):
        try:
            urllib.request.urlopen(url, timeout=5).read()
        except urllib.error.HTTPError:
            pass

    def test_missing_client_explains_setup(self):
        with self.assertRaises(youtube.YouTubeError) as cm:
            youtube.load_client()
        self.assertIn("console.cloud.google.com", str(cm.exception))


class Metrics(StudioTestBase):
    """studio.py metrics: live counts now, views_d2 at 48 h, day-7 Analytics once the data has settled."""

    def publish(self, day, vid, when):
        rows, fields = studio.load_tracker()
        r = studio.find_row(rows, day)
        r.update({"stage": "scheduled", "youtube_video_id": vid, "published_at_local": when})
        studio.save_tracker(rows, fields)

    def run_metrics(self, now):
        out = []
        rep = studio.metrics(now=now, log=out.append)
        return rep, "\n".join(out)

    def test_nothing_due_yet_writes_nothing(self):
        self.connect(analytics=True)
        self.publish(1, "vidA", "2027-01-05 07:00")
        self.g.views["vidA"] = 40
        rep, out = self.run_metrics(dt.datetime(2027, 1, 5, 6, 0, tzinfo=UTC))  # 7 h after publishing
        self.assertEqual(rep["1"]["now"]["views"], 40)
        self.assertEqual(rep["1"]["analytics"]["averageViewPercentage"], 87.25)
        r = self.row(1)
        self.assertEqual(r.get("views_d2", ""), "")
        self.assertEqual(r.get("views_d7", ""), "")
        self.assertIn("avg viewed 87.2%", out)
        self.assertIn("engaged 40.0%", out)     # 200 engaged of 500 views
        self.assertIn("US 60.0%", out)

    def test_day2_then_day7_fill_and_mark_measured(self):
        self.connect(analytics=True)
        self.publish(1, "vidA", "2027-01-05 07:00")  # = Jan 4, 3 PM Pacific
        self.g.views["vidA"] = 321
        self.run_metrics(dt.datetime(2027, 1, 7, 0, 0, tzinfo=UTC))  # 49 h
        r = self.row(1)
        self.assertEqual(r["views_d2"], "321")
        self.assertIn("views_d2 read at 49 h", r["notes"])
        self.assertEqual(r["views_d7"], "")  # too early for day 7
        self.g.views["vidA"] = 999  # views_d2 is written once, never overwritten
        self.g.reports.clear()
        self.run_metrics(dt.datetime(2027, 1, 14, 12, 0, tzinfo=UTC))  # Jan 14 Pacific >= Jan 10 + 3 days
        r = self.row(1)
        self.assertEqual(r["views_d2"], "321")
        self.assertEqual((r["views_d7"], r["avg_pct_viewed_d7"], r["avg_view_duration_s_d7"]), ("500", "87.2", "25"))
        self.assertEqual((r["likes_d7"], r["comments_d7"], r["shares_d7"], r["subs_gained_d7"]), ("12", "2", "4", "3"))
        self.assertEqual(r["us_views_pct_d7"], "60.0")
        self.assertEqual(r.get("viewed_vs_swiped_pct_d7", ""), "")  # not in the API: stays manual
        windows = {(q["startDate"][0], q["endDate"][0]) for q in self.g.reports}
        self.assertIn(("2027-01-04", "2027-01-10"), windows)  # the first 7 Pacific days
        self.assertTrue(all(q["filters"] == ["video==vidA"] and q["ids"] == ["channel==MINE"] for q in self.g.reports))
        self.assertEqual(studio.effective_stage(r, studio.load_config()), "measured")

    def test_without_analytics_permission_explains_and_still_reads_views(self):
        self.connect(analytics=False)
        self.publish(1, "vidA", "2027-01-05 07:00")
        self.g.views["vidA"] = 77
        rep, out = self.run_metrics(dt.datetime(2027, 1, 14, 12, 0, tzinfo=UTC))
        self.assertIn("python3 tools/youtube.py auth", out)
        self.assertEqual(self.g.reports, [])  # never asked Analytics without the permission
        r = self.row(1)
        self.assertEqual(r["views_d2"], "77")
        self.assertEqual(r["views_d7"], "")

    def test_analytics_api_switched_off_gives_the_fix(self):
        self.connect(analytics=True)
        self.publish(1, "vidA", "2027-01-05 07:00")
        self.g.mode = "noanalytics"
        _, out = self.run_metrics(dt.datetime(2027, 1, 14, 12, 0, tzinfo=UTC))
        self.assertIn("Enable \"YouTube Analytics API\"", out)
        self.assertEqual(self.row(1)["views_d7"], "")

    def test_unpublished_and_future_rows_are_skipped(self):
        self.connect(analytics=True)
        self.publish(1, "vidA", "2027-02-01 07:00")  # still in the future
        rep, out = self.run_metrics(dt.datetime(2027, 1, 14, 12, 0, tzinfo=UTC))
        self.assertEqual(rep, {})
        self.assertIn("No published Shorts yet", out)


class ScriptGate(StudioTestBase):
    """studio.py script: show the VO + budget; --approve (the owner's step) fingerprints the text."""

    def write_beats(self, *lines, folder="short-99-test"):
        b = {"format": {"durationSec": 30}, "vo": [{"text": t, "start": 3.0 * i, "end": 3.0 * i + 2}
                                                   for i, t in enumerate(lines)]}
        with open(os.path.join(self.root, "shorts", folder, "beats.json"), "w") as f:
            json.dump(b, f)
        return b

    def run_cli(self, *argv):
        import contextlib
        import io
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = studio.main(list(argv))
        return code, out.getvalue() + err.getvalue()

    def test_show_then_approve_then_change(self):
        self.write_beats("A test plane is very long.", "Longer than this.")
        code, out = self.run_cli("script", "1")
        self.assertEqual(code, 0)
        self.assertIn("not approved yet", out)
        self.assertIn("A test plane is very long.", out)
        self.assertIn("script 1 --approve", out)
        code, out = self.run_cli("script", "1", "--approve")
        self.assertEqual(code, 0)
        sd = os.path.join(self.root, "shorts", "short-99-test")
        self.assertTrue(os.path.exists(os.path.join(sd, "script-approval.json")))
        self.assertIn("APPROVED", self.run_cli("script", "1")[1])
        self.write_beats("A test plane is VERY long.", "Longer than this.")
        self.assertIn("CHANGED", self.run_cli("script", "1")[1])

    def test_needs_a_folder_and_beats(self):
        self.assertEqual(self.run_cli("script", "3")[0], 1)  # day 3 has no folder
        code, out = self.run_cli("script", "2")               # folder, but no beats.json
        self.assertEqual(code, 1)
        self.assertIn("No beats.json", out)

    def test_stage_note_and_spend_in_status(self):
        self.write_beats("A test plane is very long.")
        self.assertEqual(self.run_cli("stage", "1", "script", "--note", "fact-check PASS")[0], 0)
        self.assertIn("fact-check PASS", self.row(1)["notes"])
        code, out = self.run_cli("status")
        self.assertEqual(code, 0)
        self.assertIn("spent: voice 0/", out)


class AutonomousMode(StudioTestBase):
    """--auto approvals: only with autonomy on, and only on a reviewer PASS for the current text/file."""

    def setUp(self):
        super().setUp()
        self.sd = os.path.join(self.root, "shorts", "short-99-test")
        with open(os.path.join(self.sd, "beats.json"), "w") as f:
            json.dump({"format": {"durationSec": 30},
                       "vo": [{"text": "A test plane is very long.", "start": 0, "end": 2}]}, f)

    def autonomy(self, on=True):
        cfg = studio.load_config()
        cfg["autonomy"] = {"enabled": on, "work_ahead_days": 4}
        studio.save_config(cfg)

    def report(self, name, text):
        with open(os.path.join(self.sd, name), "w") as f:
            f.write("| 1 | claim | OK | src | - |\n\n" + text + "\n")

    def vo_hash(self):
        import budget
        return budget.vo_hash(studio.load_beats(self.row(1)))

    def test_off_means_the_owner_approves(self):
        self.autonomy(False)
        self.report("factcheck.md", f"VERDICT: PASS vo_hash={self.vo_hash()}")
        with self.assertRaisesRegex(studio.StudioError, "Autonomy is off"):
            studio.auto_approve_script(1)
        with self.assertRaisesRegex(studio.StudioError, "Autonomy is off"):
            studio.auto_approve_meta(1)

    def test_script_needs_a_pass_for_the_current_text(self):
        self.autonomy()
        with self.assertRaisesRegex(studio.StudioError, "No fact-check verdict"):
            studio.auto_approve_script(1)
        self.report("factcheck.md", f"VERDICT: PASS vo_hash={self.vo_hash()}\nVERDICT: FIX vo_hash={self.vo_hash()}")
        with self.assertRaisesRegex(studio.StudioError, "FIX, not PASS"):  # the last verdict counts
            studio.auto_approve_script(1)
        self.report("factcheck.md", "VERDICT: PASS vo_hash=0000000000000000")
        with self.assertRaisesRegex(studio.StudioError, "isn't for the current VO text"):
            studio.auto_approve_script(1)
        self.report("factcheck.md", f"**VERDICT: PASS vo_hash={self.vo_hash()}**")
        a = studio.auto_approve_script(1)
        self.assertIn("fact-checker PASS", a["by"])

    def test_meta_needs_qa_on_the_current_final(self):
        self.autonomy()
        self.report("factcheck.md", f"VERDICT: PASS vo_hash={self.vo_hash()}")
        studio.auto_approve_script(1)
        self.finalize(1, approve=False)
        with self.assertRaisesRegex(studio.StudioError, "isn't PASS"):
            studio.auto_approve_meta(1)
        self.report("qa-final.md", "VERDICT: PASS file=final.mp4")
        final = os.path.join(self.sd, "output", "final.mp4")
        later = os.path.getmtime(os.path.join(self.sd, "qa-final.md")) + 60
        os.utime(final, (later, later))  # re-rendered after the review
        with self.assertRaisesRegex(studio.StudioError, "isn't a review of the current"):
            studio.auto_approve_meta(1)
        self.report("qa-final.md", "VERDICT: PASS file=final.mp4")
        os.utime(final, (later - 120, later - 120))
        meta = studio.auto_approve_meta(1)
        self.assertTrue(studio.meta_approved(meta))
        self.assertIn("frame-qa PASS", meta["reviewed_by"])

    def test_changed_script_blocks_the_title(self):
        self.autonomy()
        self.report("factcheck.md", f"VERDICT: PASS vo_hash={self.vo_hash()}")
        studio.auto_approve_script(1)
        self.finalize(1, approve=False)
        self.report("qa-final.md", "VERDICT: PASS file=final.mp4")
        os.utime(os.path.join(self.sd, "output", "final.mp4"), (1, 1))
        with open(os.path.join(self.sd, "beats.json"), "w") as f:
            json.dump({"vo": [{"text": "A test plane is very, very long.", "start": 0, "end": 2}]}, f)
        with self.assertRaisesRegex(studio.StudioError, "doesn't match its current VO"):
            studio.auto_approve_meta(1)

    def test_due_days(self):
        self.autonomy()
        cfg = studio.load_config()
        self.assertEqual(studio.due_days(cfg, 4, now=self.now), [1])     # day 1 publishes Jan 5 07:00 local
        self.assertEqual(studio.due_days(cfg, 6, now=self.now), [1, 2, 3])

    def test_filler_rows_take_their_own_date(self):
        rows, fields = studio.load_tracker()
        self.assertIn("publish_date", fields)
        cfg = studio.load_config()
        r1 = studio.find_row(rows, 1)
        r1.update(published_at_local="2027-01-01 09:12", stage="scheduled", youtube_video_id="vid1")  # went out early
        filler = dict(r1, day="13", publish_date="2027-01-05", published_at_local="",
                      short_folder="", stage="idea", youtube_video_id="")
        rows.append(filler)
        studio.save_tracker(rows, fields)
        self.assertEqual(studio.fmt_local(studio.row_publish_at(cfg, r1)), "2027-01-01 09:12")
        self.assertEqual(studio.fmt_local(studio.row_publish_at(cfg, filler)), "2027-01-05 07:00")
        order = [r["day"] for r in studio.by_publish_time(cfg, studio.load_tracker()[0])]
        self.assertEqual(order[:3], ["1", "13", "2"])            # the filler sits in day 1's old slot
        self.assertEqual(studio.due_days(cfg, 4, now=self.now), [13])  # day 1's slot, not day 1

    def test_publish_date_can_carry_its_own_time(self):
        rows, fields = studio.load_tracker()
        cfg = studio.load_config()
        spike = dict(rows[0], day="19", publish_date="2027-01-05 21:00", published_at_local="",
                     short_folder="", stage="idea", youtube_video_id="")
        rows.append(spike)
        studio.save_tracker(rows, fields)
        self.assertEqual(studio.fmt_local(studio.row_publish_at(cfg, spike)), "2027-01-05 21:00")
        self.assertIn(19, studio.due_days(cfg, 6, now=self.now))
        spike["publish_date"] = "2027-01-05 9pm"
        with self.assertRaisesRegex(studio.StudioError, "YYYY-MM-DD HH:MM"):
            studio.row_publish_at(cfg, spike)

    def test_approved_final_is_not_production_work(self):
        cfg = studio.load_config()
        self.finalize(1, approve=False)
        self.assertIn(1, studio.due_days(cfg, 4, now=self.now))   # metadata still to approve
        self.finalize(1)
        self.assertNotIn(1, studio.due_days(cfg, 4, now=self.now))  # only the upload is left

    def test_two_shorts_in_one_slot_are_refused(self):
        self.finalize(1)
        rows, fields = studio.load_tracker()
        rows[1]["publish_date"] = "2027-01-05"                    # day 2 moved onto day 1's slot
        studio.save_tracker(rows, fields)
        b, _, plan = studio.check_ready(self.row(1), studio.load_config(), self.now)
        self.assertIsNone(plan)
        self.assertTrue(any("also publishes" in x for x in b), b)

    def test_bad_publish_date_is_a_clear_error(self):
        rows, fields = studio.load_tracker()
        rows[0]["publish_date"] = "Jan 5"
        studio.save_tracker(rows, fields)
        with self.assertRaisesRegex(studio.StudioError, "isn't YYYY-MM-DD"):
            studio.row_publish_at(studio.load_config(), self.row(1))

    def test_swap_resets_the_row(self):
        studio.main(["stage", "1", "script", "--folder", "short-99-test"])
        self.assertEqual(studio.main(["stage", "1", "idea", "--idea-no", "15", "--title", "Reserve hook"]), 0)
        r = self.row(1)
        self.assertEqual((r["idea_no"], r["working_title"], r["short_folder"]), ("15", "Reserve hook", ""))
        self.assertEqual(studio.main(["stage", "1", "script", "--idea-no", "4"]), 1)  # only with 'idea'


class Board(StudioTestBase):
    def setUp(self):
        super().setUp()
        self.token = "T0KEN"
        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), studio.make_handler(0, self.token))
        self.port = self.srv.server_address[1]
        self.srv.RequestHandlerClass = studio.make_handler(self.port, self.token)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        super().tearDown()

    def req(self, path, body=None, token=None, host=None):
        r = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}",
                                   data=None if body is None else json.dumps(body).encode(),
                                   method="GET" if body is None else "POST")
        if token:
            r.add_header("X-Studio-Token", token)
        if host:
            r.add_header("Host", host)
        try:
            with urllib.request.urlopen(r, timeout=10) as resp:
                return resp.status, resp.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_page_embeds_token(self):
        code, html = self.req("/")
        self.assertEqual(code, 200)
        self.assertIn(b'const TOKEN = "T0KEN"', html)

    def test_api_needs_token_and_local_host(self):
        self.assertEqual(self.req("/api/state")[0], 403)
        self.assertEqual(self.req("/api/state", token="wrong")[0], 403)
        self.assertEqual(self.req("/api/state", token=self.token, host="evil.example:80")[0], 403)
        self.assertEqual(self.req("/api/schedule", {"go": True})[0], 403)
        code, body = self.req("/api/state", token=self.token)
        self.assertEqual(code, 200)
        self.assertEqual([r["day"] for r in json.loads(body)["rows"]], [1, 2, 3])

    def test_approve_then_schedule_through_board(self):
        self.finalize(1, approve=False)
        self.connect()
        code, _ = self.req("/api/approve", {"day": 1}, token=self.token)
        self.assertEqual(code, 200)
        state = json.loads(self.req("/api/state", token=self.token)[1])
        self.assertTrue(state["rows"][0]["meta"]["approved"])
        # the real clock is used through the board, so push the start date well into the future
        cfg = json.load(open(studio.CONFIG))
        cfg["batch_start_date"] = (dt.date.today() + dt.timedelta(days=30)).isoformat()
        json.dump(cfg, open(studio.CONFIG, "w"))
        code, body = self.req("/api/schedule", {"go": False}, token=self.token)
        self.assertEqual(code, 200)
        self.assertEqual(len(json.loads(body)["ready"]), 1)
        self.assertEqual(self.g.inits, [])
        code, body = self.req("/api/schedule", {"go": True}, token=self.token)
        self.assertEqual(code, 200)
        self.assertTrue(json.loads(body)["results"][0]["ok"])
        self.assertEqual(len(self.g.uploads), 1)


if __name__ == "__main__":
    unittest.main()
