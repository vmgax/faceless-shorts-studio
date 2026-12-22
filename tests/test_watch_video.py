"""tools/watch_video.py against a fake Gemini server: what it sends, what it prints, and that
every failure is a SKIPPED line with exit 0 (the pass is advisory and never blocks the pipeline)."""
import base64
import contextlib
import http.server
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import watch_video  # noqa: E402

ANSWER = {"problems": [
    {"t": 7.4, "kind": "sync", "what": "whoosh lands after the cut", "fix": "move it 0.3 s earlier",
     "viewer_would_notice": True},
    {"t": 2.0, "kind": "motion", "what": "small stutter", "fix": "", "viewer_would_notice": False},
], "summary": "Plays well."}


class FakeGemini:
    def __init__(self, status=200, answer=ANSWER, raw=None):
        self.requests = []
        outer = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                n = int(self.headers.get("Content-Length", 0))
                outer.requests.append({"path": self.path, "key": self.headers.get("x-goog-api-key"),
                                       "body": json.loads(self.rfile.read(n))})
                if status != 200:
                    body = b'{"error": {"message": "quota"}}'
                else:
                    text = raw if raw is not None else json.dumps(answer)
                    body = json.dumps({"candidates": [{"content": {"parts": [{"text": text}]}}],
                                       "usageMetadata": {"promptTokenCount": 41000,
                                                         "candidatesTokenCount": 120}}).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}/v1beta"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


@unittest.skipUnless(shutil.which("ffmpeg"), "needs ffmpeg")
class WatchVideoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.mp4 = os.path.join(cls.tmp, "short.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30",
                        "-f", "lavfi", "-i", "sine=frequency=440", "-t", "2", "-shortest",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", cls.mp4], check=True)
        cls.folder = os.path.join(cls.tmp, "short-99-test")
        os.makedirs(cls.folder)
        json.dump({"vo": [
            {"text": "This jet outran missiles.", "start": 0.3, "end": 1.6,
             "words": [{"w": "This", "start": 0.3, "end": 0.5}, {"w": "jet", "start": 0.5, "end": 0.7},
                       {"w": "outran", "start": 0.7, "end": 1.1}, {"w": "missiles.", "start": 1.1, "end": 1.6}]}],
            "shots": [{"line": 0, "view": "top", "shows": "the jet straight down"},
                      {"line": 0, "word": "outran", "view": "chase", "shows": "streaks past", "covers": ["outran"]}]},
            open(os.path.join(cls.folder, "beats.json"), "w"))
        json.dump({"events": [{"at_s": 0.7, "sfx_id": "whoosh-01"}]},
                  open(os.path.join(cls.folder, "sfx-plan.json"), "w"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    def run_tool(self, *extra, key="test-key", fake=None):
        out = io.StringIO()
        env = {"GEMINI_API_KEY": key} if key else {}
        with mock.patch.object(watch_video, "load_env", return_value=env), \
                mock.patch.object(watch_video, "API_BASE", fake.base if fake else "http://127.0.0.1:9/v1beta"), \
                contextlib.redirect_stdout(out):
            code = watch_video.main([self.mp4, "--for", self.folder, *extra])
        return code, out.getvalue()

    def test_sends_video_with_sound_and_the_plan(self):
        fake = FakeGemini()
        try:
            code, out = self.run_tool(fake=fake)
        finally:
            fake.close()
        self.assertEqual(code, 0)
        req = fake.requests[0]
        self.assertEqual(req["path"], "/v1beta/models/gemini-2.5-flash:generateContent")
        self.assertEqual(req["key"], "test-key")
        parts = req["body"]["contents"][0]["parts"]
        self.assertEqual(parts[0]["inline_data"]["mime_type"], "video/mp4")
        self.assertEqual(parts[0]["video_metadata"]["fps"], watch_video.FPS)
        # the proxy keeps the sound and is scaled down
        proxy = os.path.join(self.tmp, "proxy-check.mp4")
        open(proxy, "wb").write(base64.b64decode(parts[0]["inline_data"]["data"]))
        probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width",
                                "-of", "json", proxy], capture_output=True, text=True, check=True)
        streams = json.loads(probe.stdout)["streams"]
        self.assertIn("audio", [s["codec_type"] for s in streams])
        self.assertIn(watch_video.PROXY_WIDTH, [s.get("width") for s in streams])
        text = parts[1]["text"]
        self.assertIn("0.30-1.60  This jet outran missiles.", text)
        self.assertIn("0.70  chase: streaks past  [must show: outran]", text)
        self.assertIn("0.70  whoosh-01", text)
        # the report: sorted by time, minor marked, advisory header
        self.assertIn("advisory", out.splitlines()[0])
        self.assertLess(out.index("2.0 s · motion (minor)"), out.index("7.4 s · sync · whoosh lands"))
        self.assertIn("fix: move it 0.3 s earlier", out)
        self.assertIn("SUMMARY: Plays well.", out)
        self.assertIn("tokens in 41000", out)

    def test_dry_run_calls_nothing(self):
        fake = FakeGemini()
        try:
            code, out = self.run_tool("--dry-run", fake=fake)
        finally:
            fake.close()
        self.assertEqual(code, 0)
        self.assertEqual(fake.requests, [])
        self.assertIn("DRY RUN", out)
        self.assertIn("This jet outran missiles.", out)

    def test_no_key_skips(self):
        code, out = self.run_tool(key="")
        self.assertEqual(code, 0)
        self.assertTrue(out.startswith("WATCH PASS SKIPPED: GEMINI_API_KEY"))

    def test_api_error_skips(self):
        fake = FakeGemini(status=429)
        try:
            code, out = self.run_tool(fake=fake)
        finally:
            fake.close()
        self.assertEqual(code, 0)
        self.assertIn("WATCH PASS SKIPPED: Gemini API HTTP 429", out)

    def test_unreachable_skips(self):
        code, out = self.run_tool()
        self.assertEqual(code, 0)
        self.assertIn("WATCH PASS SKIPPED: couldn't reach", out)

    def test_unreadable_answer_skips(self):
        fake = FakeGemini(raw="I watched it and it was nice")
        try:
            code, out = self.run_tool(fake=fake)
        finally:
            fake.close()
        self.assertEqual(code, 0)
        self.assertIn("WATCH PASS SKIPPED: unreadable answer", out)

    def test_fenced_json_is_read(self):
        fake = FakeGemini(raw="```json\n" + json.dumps({"problems": [], "summary": "Fine."}) + "\n```")
        try:
            code, out = self.run_tool(fake=fake)
        finally:
            fake.close()
        self.assertIn("- no problems reported", out)

    def test_bad_command_line(self):
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(watch_video.main(["/nope.mp4", "--for", self.folder]), 2)


if __name__ == "__main__":
    unittest.main()
