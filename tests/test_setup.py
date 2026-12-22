"""Tests for setup.py and the daylight-saving timezone. No network, no real keys."""
import datetime as dt
import json
import os
import shutil
import stat
import sys
import tempfile
import unittest
from unittest import mock

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [REPO, os.path.join(REPO, "tools")]
import setup  # noqa: E402
import studio  # noqa: E402


class Setup(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.root)
        for f in ("studio.json", "brand.md", ".env.example"):
            shutil.copy(os.path.join(REPO, f), self.root)
        p = mock.patch.object(setup, "ROOT", self.root)
        p.start()
        self.addCleanup(p.stop)

    def read(self, name):
        with open(os.path.join(self.root, name), encoding="utf-8") as f:
            return f.read()

    def test_full_run_writes_config_brand_and_private_env(self):
        answers = iter(["Space Bits", "space facts", "UK teens", "Mars/Base", "Europe/London", "7am", "08:30", "2"])
        with mock.patch("builtins.input", lambda *_: next(answers)), \
             mock.patch("getpass.getpass", side_effect=[r"fake\1key", "", ""]), \
             mock.patch.object(setup, "list_voices", return_value=([("id-a", "Ann"), ("id-b", "Bo")], None)), \
             mock.patch.object(setup.sys.stdin, "isatty", return_value=True, create=True), \
             mock.patch.object(setup.shutil, "which", return_value=None):
            setup.setup()
        cfg = json.loads(self.read("studio.json"))
        self.assertEqual((cfg["channel"]["niche"], cfg["timezone"], cfg["publish_time_local"], cfg["voice"]["voice_id"]),
                         ("space facts", "Europe/London", "08:30", "id-b"))
        self.assertFalse(cfg["autonomy"]["enabled"])
        self.assertIn("**Niche:** space facts", self.read("brand.md"))
        self.assertIn(r"ELEVENLABS_API_KEY=fake\1key", self.read(".env"))
        self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.root, ".env")).st_mode), 0o600)

    def test_save_keys_keeps_the_others(self):
        setup.save_keys({"ELEVENLABS_API_KEY": "a", "FAL_KEY": "b"})
        setup.save_keys({"FAL_KEY": "c"})
        self.assertEqual({k: v for k, v in setup.read_env().items() if v}, {"ELEVENLABS_API_KEY": "a", "FAL_KEY": "c"})


class Timezone(unittest.TestCase):
    CFG = {"timezone": "America/New_York", "utc_offset_hours": 8, "publish_time_local": "07:00",
           "batch_start_date": "2027-03-13"}

    def test_publish_time_follows_daylight_saving(self):
        # US clocks change on 2027-03-14: 07:00 is 12:00 UTC the day before, 11:00 UTC on the day
        self.assertEqual(studio.publish_at(self.CFG, 1).astimezone(dt.timezone.utc).hour, 12)
        self.assertEqual(studio.publish_at(self.CFG, 2).astimezone(dt.timezone.utc).hour, 11)

    def test_start_date_before_any_ideas(self):
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root)
        paths = {"TRACKER": "batch-tracker.csv", "CONFIG": "studio.json", "LOCKFILE": ".studio.lock"}
        for k, f in paths.items():
            if k != "LOCKFILE":
                shutil.copy(os.path.join(REPO, f), root)
            p = mock.patch.object(studio, k, os.path.join(root, f))
            p.start()
            self.addCleanup(p.stop)
        self.assertEqual(studio.main(["start", "2099-01-01"]), 0)

    def test_bad_zone_is_a_clear_error(self):
        with self.assertRaises(studio.StudioError):
            studio.tz_local({"timezone": "Mars/Base"})


if __name__ == "__main__":
    unittest.main()
