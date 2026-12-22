"""Tests for tools/shot_plan.py: a new picture every 5 s, and the picture does what the VO says.

Run from the repo root:  python3 -m unittest discover -s tests -v
"""
import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "tools"))
import shot_plan  # noqa: E402

SR71 = os.path.join(REPO, "tests", "fixtures", "beats-example.json")


def load_sr71():
    with open(SR71, encoding="utf-8") as f:
        return json.load(f)


# short-21 as it was built: straight down except one swing to a chase view during line 3
AS_BUILT = [
    {"line": 0, "view": "top", "shows": "jet straight down, dotted missile track behind"},
    {"line": 3, "view": "chase", "move": "glide", "shows": "swing to a chase view"},
    {"line": 4, "view": "top", "move": "glide", "shows": "back to straight down, record count"},
]

# the same VO under the new rules: a new picture every few seconds, and every action word shown
GOOD = [
    {"line": 0, "view": "top", "shows": "jet straight down, the missile track falling behind it",
     "covers": ["speed"]},
    {"line": 1, "view": "side", "shows": "profile of the SR-71 over the clouds"},
    {"line": 1, "word": "built", "view": "chase", "shows": "chase view, clouds streaking at Mach 3",
     "covers": ["mach"]},
    {"line": 2, "view": "close", "shows": "close on the back seat, the jammer ring",
     "covers": []},
    {"line": 2, "word": "missile", "view": "wide", "move": "glide",
     "shows": "wide: the missile track rises, the jet surges ahead, deck rushes 5x",
     "covers": ["launched", "accelerate"]},
    {"line": 3, "view": "chase", "shows": "low chase, streaks; the track can't catch up",
     "covers": ["speed", "catch"]},
    {"line": 4, "view": "top", "move": "glide", "shows": "straight down, the record count",
     "covers": ["speed"]},
    {"line": 4, "word": "two", "view": "close", "shows": "close on the nose, the counting pill"},
    {"line": 5, "view": "front", "shows": "head-on, the jet coming at the viewer"},
    {"line": 5, "word": "no", "view": "chase", "shows": "chase, deck rushing 5x, streaks",
     "covers": ["faster"]},
    {"line": 6, "view": "top", "move": "glide", "shows": "back to frame 0, track draws again"},
]


def with_shots(shots):
    b = load_sr71()
    b["shots"] = copy.deepcopy(shots)
    return b


class ShotPlan(unittest.TestCase):
    def test_missing_plan_is_fix(self):
        problems, _, _ = shot_plan.check(load_sr71())
        self.assertEqual(len(problems), 1)
        self.assertIn("no `shots`", problems[0])

    def test_as_built_sr71_fails_both_rules(self):
        problems, _, _ = shot_plan.check(with_shots(AS_BUILT))
        text = "\n".join(problems)
        self.assertIn("holds", text)  # 14 s on one picture
        self.assertIn("'accelerate'", text)  # the VO says it; the picture doesn't show it
        self.assertIn("'mach'", text.lower())

    def test_good_plan_passes(self):
        problems, notes, shots = shot_plan.check(with_shots(GOOD))
        self.assertEqual(problems, [], "\n".join(problems))
        self.assertEqual(shots[0]["_t"], 0.0)  # line 0's shot is frame 0
        self.assertEqual([n for n in notes if "covers" in n], [])

    def test_frame_zero_needs_a_shot(self):
        b = with_shots(GOOD)
        b["shots"][0] = {"at": 1.0, "view": "top", "shows": "late", "covers": ["speed"]}
        problems, _, _ = shot_plan.check(b)
        self.assertTrue(any("frame 0" in p for p in problems))

    def test_first_cut_by_3_5_s(self):
        # GOOD's first cut is line 1 at 2.84 s; drop it and the next picture comes at 5.45 s ("built")
        b = with_shots([s for i, s in enumerate(GOOD) if i != 1])
        problems, _, _ = shot_plan.check(b)
        self.assertTrue(any("first new picture comes at 5.45 s" in p for p in problems), "\n".join(problems))
        # a cut on a hook word fixes it
        b["shots"].insert(1, {"line": 0, "word": "speed", "view": "chase", "shows": "deck rushing", "covers": ["speed"]})
        b["shots"][0]["covers"] = []
        problems, _, _ = shot_plan.check(b)
        self.assertFalse(any("first new picture" in p for p in problems), "\n".join(problems))
        # the limit is a flag
        problems, _, _ = shot_plan.check(with_shots(GOOD), first_cut=2.5)
        self.assertTrue(any("first new picture comes at 2.84 s" in p for p in problems))

    def test_one_shot_never_cuts(self):
        b = {"format": {"durationSec": 4}, "vo": [{"text": "Hello there.", "start": 0.3, "end": 1.5}],
             "shots": [{"line": 0, "view": "top", "shows": "x"}]}
        problems, _, _ = shot_plan.check(b)
        self.assertTrue(any("first new picture never comes" in p for p in problems))

    def test_word_anchor_follows_the_voice(self):
        b = with_shots(GOOD)
        _, _, shots = shot_plan.check(b)
        built = next(s for s in shots if s.get("word") == "built")
        self.assertAlmostEqual(built["_t"], 5.452)  # the word's own start in beats.json

    def test_bad_word_anchor(self):
        b = with_shots(GOOD)
        b["shots"][2]["word"] = "nonsense"
        problems, _, _ = shot_plan.check(b)
        self.assertIn("no word starting with 'nonsense'", problems[0])

    def test_unknown_view_and_empty_shows(self):
        b = with_shots(GOOD)
        b["shots"][1]["view"] = "drone"
        b["shots"][1]["shows"] = " "
        problems, _, _ = shot_plan.check(b)
        self.assertTrue(any("view 'drone'" in p for p in problems))
        self.assertTrue(any("`shows` is empty" in p for p in problems))

    def test_stale_cover_is_a_note(self):
        b = with_shots(GOOD)
        b["shots"][8]["covers"] = ["climbs"]
        problems, notes, _ = shot_plan.check(b)
        self.assertEqual(problems, [])
        self.assertTrue(any("covers 'climbs'" in n for n in notes))

    def test_estimated_times_before_voicing(self):
        b = {"format": {"durationSec": 8}, "vo": [
            {"text": "It climbs fast.", "start": 0.3, "end": 2.0},
            {"text": "Then it flew home.", "start": 2.2, "end": 4.0},
        ], "shots": [
            {"line": 0, "view": "chase", "shows": "nose up, clouds dropping away", "covers": ["climbs", "fast"]},
            {"at": 0, "view": "top", "shows": "frame 0"},
            {"line": 1, "view": "side", "shows": "flare and touchdown"},
            {"at": 6.0, "view": "top", "move": "glide", "shows": "loop"},
        ]}
        problems, notes, shots = shot_plan.check(b)
        # 'at 0' sorts first, so the climb happens under the top shot: flagged
        self.assertTrue(any("'climbs'" in p for p in problems))
        # 'flew' is a soft word (often loose): a note, not a FIX
        self.assertTrue(any("'flew'" in n for n in notes))
        self.assertFalse(any("'flew'" in p for p in problems))

    def test_hyphenated_words_count(self):
        b = {"format": {"durationSec": 3}, "vo": [{"text": "A record-breaking take-off.", "start": 0, "end": 2}],
             "shots": [{"at": 0, "view": "side", "shows": "x"}]}
        problems, _, _ = shot_plan.check(b)
        self.assertTrue(any("'takeoff'" in p for p in problems))

    def test_cli_exit_codes(self):
        d = tempfile.mkdtemp()
        p = os.path.join(d, "beats.json")
        with open(p, "w", encoding="utf-8") as f:
            json.dump(with_shots(GOOD), f)
        ok = subprocess.run([sys.executable, os.path.join(REPO, "tools", "shot_plan.py"), d], capture_output=True, text=True)
        self.assertEqual(ok.returncode, 0, ok.stdout)
        self.assertIn("PASS", ok.stdout)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(with_shots(AS_BUILT), f)
        bad = subprocess.run([sys.executable, os.path.join(REPO, "tools", "shot_plan.py"), p], capture_output=True, text=True)
        self.assertEqual(bad.returncode, 1)
        self.assertIn("FIX", bad.stdout)


if __name__ == "__main__":
    unittest.main()
