"""Tests for tools/analytics.py against a fake local Google server.

Run from the repo root:  python3 -m unittest discover -s tests -v
Never touches the network or a real channel.
"""
import csv
import datetime as dt
import http.server
import json
import os
import shutil
import stat
import sys
import tempfile
import threading
import unittest
import urllib.parse
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "tools"))
import analytics  # noqa: E402
import youtube  # noqa: E402

UTC = dt.timezone.utc

# Three public Shorts (two 'why', one 'record') + one still scheduled (private).
VIDEOS = {
    "vidA": {"title": "Contrails", "publishedAt": "2027-01-01T23:00:00Z", "privacy": "public", "dur": "PT32S", "views": 1400},
    "vidB": {"title": "Wingtips", "publishedAt": "2027-01-02T23:00:00Z", "privacy": "public", "dur": "PT30S", "views": 800},
    "vidC": {"title": "Fastest", "publishedAt": "2027-01-03T23:00:00Z", "privacy": "public", "dur": "PT1M2S", "views": 300},
    "vidD": {"title": "Tomorrow", "publishedAt": "2027-01-04T10:00:00Z", "privacy": "private", "dur": "PT31S", "views": 0},
}
TRACKER = ("day,type,youtube_video_id,working_title\n"
           "1,why,vidA,Contrails\n2,why,vidB,Wingtips\n3,record,vidC,Fastest\n4,record,vidD,Tomorrow\n5,history,,Not yet\n")


class FakeGoogle:
    def __init__(self):
        self.reports, self.mode, self.auth_seen = [], "ok", []
        fake = self

        class H(http.server.BaseHTTPRequestHandler):
            def _json(self, code, obj):
                data = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
                f = urllib.parse.parse_qs(body)
                if self.path == "/token" and f["grant_type"][0] == "authorization_code":
                    return self._json(200, {"access_token": "AT", "expires_in": 3600, "refresh_token": "RT",
                                            "scope": " ".join(analytics.SCOPES)})
                self._json(404, {})

            def do_GET(self):
                fake.auth_seen.append(self.headers.get("Authorization"))
                if self.headers.get("Authorization") != "Bearer AT":
                    return self._json(401, {"error": {"message": "no auth", "errors": [{"reason": "authError"}]}})
                u = urllib.parse.urlparse(self.path)
                q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
                if u.path == "/youtube/v3/channels":
                    return self._json(200, {"items": [{"id": "UC123", "snippet": {"title": "Test Channel"},
                                                       "contentDetails": {"relatedPlaylists": {"uploads": "UU123"}}}]})
                if u.path == "/youtube/v3/playlistItems":
                    ids = list(VIDEOS)
                    page = q.get("pageToken")  # two pages, to exercise paging
                    chunk = ids[2:] if page else ids[:2]
                    d = {"items": [{"contentDetails": {"videoId": v}} for v in chunk]}
                    if not page:
                        d["nextPageToken"] = "P2"
                    return self._json(200, d)
                if u.path == "/youtube/v3/videos":
                    return self._json(200, {"items": [{
                        "id": v, "snippet": {"title": VIDEOS[v]["title"], "publishedAt": VIDEOS[v]["publishedAt"]},
                        "contentDetails": {"duration": VIDEOS[v]["dur"]},
                        "status": {"privacyStatus": VIDEOS[v]["privacy"]},
                        "statistics": {"viewCount": str(VIDEOS[v]["views"]), "likeCount": "5", "commentCount": "1"},
                    } for v in q["id"].split(",")]})
                if u.path == "/v2/reports":
                    if fake.mode == "apioff":
                        return self._json(403, {"error": {"message": "API not used",
                                                          "errors": [{"reason": "accessNotConfigured"}]}})
                    fake.reports.append(q)
                    vid = q["filters"].split("==")[1]
                    names = q["metrics"].split(",")
                    dim = q.get("dimensions")
                    start = dt.date.fromisoformat(q["startDate"])
                    end = dt.date.fromisoformat(q["endDate"])
                    days = (end - start).days + 1
                    per_day = VIDEOS[vid]["views"] // 20
                    if dim == "day":
                        rows = [[(start + dt.timedelta(days=i)).isoformat()] + [per_day if n == "views" else 1 for n in names]
                                for i in range(days)]
                        cols = ["day"] + names
                    elif dim == "insightTrafficSourceType":
                        rows = [["SHORTS", 90, 80, 40.0], ["YT_SEARCH", 10, 9, 5.0]]
                        cols = [dim] + names
                    elif dim == "elapsedVideoTimeRatio":
                        rows = [[0.01, 1.2, 0.6], [0.5, 0.8, 0.55], [1.0, 0.4, 0.5]]
                        cols = [dim] + names
                    else:
                        vals = {"views": per_day * days, "averageViewPercentage": 81.5}
                        rows = [[vals.get(n, 2) for n in names]]
                        cols = names
                    return self._json(200, {"columnHeaders": [{"name": c} for c in cols], "rows": rows})
                self._json(404, {})

            def log_message(self, *a):
                pass

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


class AnalyticsTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.g = FakeGoogle()
        self.saved = {k: getattr(youtube, k) for k in ("SECRETS_DIR", "CLIENT_FILE", "TOKEN_FILE", "API_BASE",
                                                       "ANALYTICS_BASE")}
        self.saved_a = {k: getattr(analytics, k) for k in ("TOKEN_FILE", "TRACKER")}
        sec = os.path.join(self.root, ".secrets")
        os.makedirs(sec)
        youtube.SECRETS_DIR, youtube.CLIENT_FILE = sec, os.path.join(sec, "client_secret.json")
        youtube.TOKEN_FILE = os.path.join(sec, "youtube-token.json")
        youtube.API_BASE = youtube.ANALYTICS_BASE = self.g.base
        analytics.TOKEN_FILE = os.path.join(sec, "analytics-token.json")
        analytics.TRACKER = os.path.join(self.root, "batch-tracker.csv")
        with open(analytics.TRACKER, "w") as f:
            f.write(TRACKER)
        with open(youtube.CLIENT_FILE, "w") as f:
            json.dump({"installed": {"client_id": "cid", "client_secret": "cs", "token_uri": self.g.base + "/token"}}, f)
        self.out = os.path.join(self.root, "analytics")
        # Pacific 2027-01-14: vidA (PT 2027-01-01) and vidB (PT 01-02) have complete first-7-day windows
        # (end + 3 days), vidC (PT 01-03, window ends 01-09, complete from 01-12) too; check one that isn't below.
        self.now = dt.datetime(2027, 1, 14, 20, 0, tzinfo=UTC)

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(youtube, k, v)
        for k, v in self.saved_a.items():
            setattr(analytics, k, v)
        self.g.close()
        shutil.rmtree(self.root)

    def connect(self):
        youtube._write_private_json(analytics.TOKEN_FILE, {"refresh_token": "RT", "access_token": "AT",
                                                           "expires_at": 9e12, "scope": " ".join(analytics.SCOPES)})

    def read(self, name):
        with open(os.path.join(self.out, name), newline="") as f:
            return list(csv.DictReader(f))

    def test_signin_asks_for_read_only_scopes_and_keeps_its_own_token(self):
        seen = {}

        def fake_browser(url):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            seen.update(q)
            target = q["redirect_uri"][0] + "/?" + urllib.parse.urlencode({"code": "CODE", "state": q["state"][0]})
            threading.Thread(target=lambda: urllib.request.urlopen(target, timeout=5).read(), daemon=True).start()

        ch = youtube.authorize(open_browser=fake_browser, timeout_s=10, scopes=analytics.SCOPES,
                               token_file=analytics.TOKEN_FILE)
        self.assertEqual(ch["title"], "Test Channel")
        scopes = seen["scope"][0].split()
        self.assertEqual(sorted(scopes), sorted(["https://www.googleapis.com/auth/youtube.readonly",
                                                 "https://www.googleapis.com/auth/yt-analytics.readonly"]))
        self.assertTrue(all(s.endswith(".readonly") for s in scopes))
        self.assertTrue(os.path.exists(analytics.TOKEN_FILE))
        self.assertFalse(os.path.exists(youtube.TOKEN_FILE), "must not touch the uploader's sign-in")
        self.assertEqual(stat.S_IMODE(os.stat(analytics.TOKEN_FILE).st_mode), 0o600)

    def test_uploader_signin_is_not_used(self):
        youtube._write_private_json(youtube.TOKEN_FILE, {"refresh_token": "RT", "access_token": "AT",
                                                         "expires_at": 9e12})
        with self.assertRaises(youtube.YouTubeError) as e:
            analytics.pull(self.out, now=self.now, log=lambda *_: None)
        self.assertIn("analytics.py auth", str(e.exception))
        self.assertEqual(self.g.auth_seen, [])

    def test_pull_writes_every_csv(self):
        self.connect()
        rep = analytics.pull(self.out, now=self.now, log=lambda *_: None)
        vids = {r["video_id"]: r for r in self.read("videos.csv")}
        self.assertEqual(set(vids), set(VIDEOS))
        a = vids["vidA"]
        self.assertEqual((a["batch_day"], a["type"], a["duration_s"], a["live_views"]), ("1", "why", "32", "1400"))
        self.assertEqual(vids["vidC"]["duration_s"], "62")
        # first-7-days window in Pacific dates: published 2027-01-01 23:00 UTC = 15:00 PT on 01-01
        self.assertEqual(a["d7_window"], "2027-01-01..2027-01-07")
        self.assertEqual(a["d7_complete"], "yes")
        self.assertEqual(a["views_d7"], str(70 * 7))
        # the scheduled one gets no Analytics calls
        self.assertEqual(vids["vidD"]["privacy"], "private")
        self.assertEqual(vids["vidD"]["views"], "")
        self.assertFalse(any(r["filters"] == "video==vidD" for r in self.g.reports))
        # every Analytics call is for one video, channel==MINE
        self.assertTrue(all(r["ids"] == "channel==MINE" for r in self.g.reports))

        daily = [r for r in self.read("daily.csv") if r["video_id"] == "vidA"]
        self.assertEqual(daily[0]["date"], "2027-01-01")
        self.assertEqual(daily[0]["batch_day"], "1")
        self.assertEqual(len(daily), 14)  # 2027-01-01 .. 2027-01-14 Pacific
        traffic = self.read("traffic_sources.csv")
        self.assertEqual(traffic[0]["insightTrafficSourceType"], "SHORTS")
        ret = [r for r in self.read("retention.csv") if r["video_id"] == "vidB"]
        self.assertEqual([r["elapsedVideoTimeRatio"] for r in ret], ["0.01", "0.5", "1.0"])

        types = {t["type"]: t for t in self.read("content_types.csv")}
        self.assertEqual(set(types), {"why", "record"})
        self.assertEqual((types["why"]["shorts_published"], types["why"]["shorts_complete"]), ("2", "2"))
        self.assertEqual(types["why"]["views_d7_mean"], f"{(70 * 7 + 40 * 7) / 2:.1f}")
        self.assertEqual(types["why"]["batch_days_complete"], "1 2")
        self.assertEqual(types["record"]["shorts_published"], "1")  # vidD is still private
        self.assertEqual(len(rep["videos"]), 4)

    def test_incomplete_window_is_not_scored(self):
        self.connect()
        now = dt.datetime(2027, 1, 11, 20, 0, tzinfo=UTC)  # PT 01-11: vidC's window (to 01-09) + 3 days not reached
        analytics.pull(self.out, now=now, log=lambda *_: None)
        vids = {r["video_id"]: r for r in self.read("videos.csv")}
        self.assertEqual(vids["vidC"]["d7_complete"], "no")
        types = {t["type"]: t for t in self.read("content_types.csv")}
        self.assertEqual(types["record"]["shorts_complete"], "0")
        self.assertEqual(types["record"]["views_d7_mean"], "")

    def test_api_switched_off_gives_the_fix(self):
        self.connect()
        self.g.mode = "apioff"
        with self.assertRaises(youtube.YouTubeError) as e:
            analytics.pull(self.out, now=self.now, log=lambda *_: None)
        self.assertIn("YouTube Analytics API", str(e.exception))
        self.assertIn("Library", str(e.exception))
        self.assertFalse(os.path.exists(os.path.join(self.out, "videos.csv")))

    def test_tracker_is_never_written(self):
        self.connect()
        before = os.stat(analytics.TRACKER).st_mtime_ns
        analytics.pull(self.out, now=self.now, log=lambda *_: None)
        self.assertEqual(os.stat(analytics.TRACKER).st_mtime_ns, before)
        with open(analytics.TRACKER) as f:
            self.assertEqual(f.read(), TRACKER)

    def test_iso_durations(self):
        self.assertEqual(analytics.iso_duration_s("PT32S"), 32)
        self.assertEqual(analytics.iso_duration_s("PT1M2S"), 62)
        self.assertEqual(analytics.iso_duration_s("PT1H"), 3600)
        self.assertIsNone(analytics.iso_duration_s(""))


if __name__ == "__main__":
    unittest.main()
