"""Tests for tools/budget.py (standing budgets, spend ledger, script approval) and for the
refusal paths in gen_voice.py / gen_sfx.py that depend on it.

Run from the repo root:  python3 -m unittest discover -s tests -v
Nothing here calls ElevenLabs: the tool runs use a dummy API key and only take paths that stop
before any API call.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "tools"))
import budget  # noqa: E402

BUDGETS = {"voice_chars_per_short": 650, "sfx_credits_per_short": 150, "sfx_credits_per_second": 20}


def beats(*lines):
    return {"format": {"durationSec": 30}, "vo": [
        {"text": t, "start": i * 3.0, "end": i * 3.0 + 2.5, "words": []} for i, t in enumerate(lines)]}


class Ledger(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_record_adds_up_per_kind(self):
        budget.record(self.dir, "voice_chars", 120, "line 0", "standing budget")
        budget.record(self.dir, "voice_chars", 80, "line 1", "standing budget")
        budget.record(self.dir, "sfx_credits", 40, "sfx prop-idle", "standing budget")
        self.assertEqual(budget.spent(self.dir, "voice_chars"), 200)
        self.assertEqual(budget.remaining(self.dir, "voice_chars", BUDGETS), 450)
        self.assertEqual(budget.remaining(self.dir, "sfx_credits", BUDGETS), 110)
        led = json.load(open(os.path.join(self.dir, "spend.json")))
        self.assertEqual(led["totals"], {"voice_chars": 200, "sfx_credits": 40})
        self.assertEqual(len(led["entries"]), 3)

    def test_sfx_estimate_rounds_seconds_up(self):
        self.assertEqual(budget.sfx_credits(2, BUDGETS), 40)
        self.assertEqual(budget.sfx_credits(2.1, BUDGETS), 60)

    def test_budgets_read_from_config_and_default_to_nothing(self):
        cfg = os.path.join(self.dir, "studio.json")
        self.assertEqual(budget.load_budgets(cfg)["voice_chars_per_short"], 0)  # no file: nothing pre-approved
        json.dump({"budgets": {"_note": "x", "voice_chars_per_short": 650}}, open(cfg, "w"))
        b = budget.load_budgets(cfg)
        self.assertEqual((b["voice_chars_per_short"], b["sfx_credits_per_short"]), (650, 0))
        self.assertNotIn("_note", b)


class ScriptApproval(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.b = beats("Its defense against missiles? Speed up.", "It flew above Mach 3.")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_states(self):
        self.assertEqual(budget.approval_state(self.dir, self.b), "none")
        budget.approve_script(self.dir, self.b)
        self.assertEqual(budget.approval_state(self.dir, self.b), "approved")
        self.b["vo"][1]["text"] = "It flew above Mach 3.2."
        self.assertEqual(budget.approval_state(self.dir, self.b), "changed")

    def test_retiming_keeps_the_approval_but_spoken_text_does_not(self):
        budget.approve_script(self.dir, self.b)
        self.b["vo"][0]["start"], self.b["vo"][0]["words"] = 0.3, [{"w": "Its", "start": 0.3, "end": 0.5}]
        self.assertEqual(budget.approval_state(self.dir, self.b), "approved")
        self.b["vo"][1]["tts"] = "It flew above Mach three point two."
        self.assertEqual(budget.approval_state(self.dir, self.b), "changed")

    def test_nothing_to_approve(self):
        with self.assertRaises(budget.BudgetError):
            budget.approve_script(self.dir, {"vo": []})


class Authorize(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.b = beats("Runway 27 points west.", "The number is the direction.")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def auth(self, kind, amount, **kw):
        return budget.authorize(self.dir, kind, amount, beats=self.b, budgets=BUDGETS, **kw)

    def test_nothing_to_bill_needs_nothing(self):
        self.assertIsNone(self.auth("voice_chars", 0))

    def test_no_flag_means_no_billing(self):
        with self.assertRaisesRegex(budget.BudgetError, "--within-budget"):
            self.auth("voice_chars", 100)

    def test_owner_max_spend(self):
        self.assertIn("owner OK", self.auth("voice_chars", 100, max_spend=100))
        with self.assertRaisesRegex(budget.BudgetError, "over --max-spend 99"):
            self.auth("voice_chars", 100, max_spend=99)

    def test_within_budget_needs_the_approved_script(self):
        with self.assertRaisesRegex(budget.BudgetError, "hasn't approved"):
            self.auth("voice_chars", 100, within_budget=True)
        budget.approve_script(self.dir, self.b)
        self.assertIn("standing budget", self.auth("voice_chars", 100, within_budget=True))
        self.b["vo"][0]["text"] = "Runway 27 points due west."
        with self.assertRaisesRegex(budget.BudgetError, "changed since"):
            self.auth("voice_chars", 100, within_budget=True)

    def test_budget_runs_out(self):
        budget.approve_script(self.dir, self.b)
        budget.record(self.dir, "voice_chars", 600, "first pass", "standing budget")
        self.assertIn("standing budget", self.auth("voice_chars", 50, within_budget=True))
        with self.assertRaisesRegex(budget.BudgetError, "has 50 of its 650 left"):
            self.auth("voice_chars", 51, within_budget=True)

    def test_sfx_needs_no_script_approval(self):
        self.assertIn("standing budget", self.auth("sfx_credits", 150, within_budget=True))
        with self.assertRaises(budget.BudgetError):
            self.auth("sfx_credits", 151, within_budget=True)


class ToolRefusals(unittest.TestCase):
    """The real tools stop before any API call. A dummy key makes sure a mistake couldn't bill."""

    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.short = os.path.join(self.dir, "short-97-test")
        os.makedirs(self.short)
        self.b = beats("Runway 27 points west.", "The number is the direction.")
        json.dump(self.b, open(os.path.join(self.short, "beats.json"), "w"))
        self.env = {**os.environ, "ELEVENLABS_API_KEY": "dummy-not-a-key"}

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_tool(self, *args):
        return subprocess.run([sys.executable, *args], capture_output=True, text=True, env=self.env,
                              cwd=REPO, timeout=60)

    def voice(self, *extra):
        return self.run_tool("tools/gen_voice.py", "--beats", os.path.join(self.short, "beats.json"),
                             "--stability", "0.4", "--style", "0.5", *extra)

    def assert_no_clips(self):
        vdir = os.path.join(self.short, "voice")
        self.assertEqual([f for f in os.listdir(vdir) if f.endswith(".mp3")] if os.path.isdir(vdir) else [], [])
        self.assertFalse(os.path.exists(os.path.join(self.short, "spend.json")))

    def test_voice_without_flags_stops(self):
        p = self.voice()
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("Stopped before billing", p.stdout + p.stderr)
        self.assert_no_clips()

    def test_voice_within_budget_stops_on_an_unapproved_script(self):
        p = self.voice("--within-budget")
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("hasn't approved", p.stdout + p.stderr)
        self.assert_no_clips()

    def test_voice_within_budget_stops_when_the_budget_is_spent(self):
        budget.approve_script(self.short, self.b)
        budget.record(self.short, "voice_chars", 100000, "test: budget already spent", "test")
        p = self.voice("--within-budget")
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("left", p.stdout + p.stderr)
        self.assertEqual(budget.spent(self.short, "voice_chars"), 100000)  # nothing new recorded

    def test_voice_dry_run_says_what_a_real_run_would_do(self):
        p = self.voice("--within-budget", "--dry-run")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("a real run would stop", p.stdout)
        budget.approve_script(self.short, self.b)
        p = self.voice("--within-budget", "--dry-run")
        self.assertIn("a real run would go ahead", p.stdout)
        self.assert_no_clips()

    def test_sfx_within_budget_needs_for_and_only_and_refuses_force(self):
        for args, msg in ((["--within-budget", "--only", "x"], "needs --for"),
                          (["--within-budget", "--for", self.short], "needs --for"),
                          (["--within-budget", "--for", self.short, "--only", "x", "--force"], "refuses --force"),
                          (["--within-budget", "--for", self.dir, "--only", "x"], "no beats.json")):
            with self.subTest(args=args):
                p = self.run_tool("tools/gen_sfx.py", *args)
                self.assertNotEqual(p.returncode, 0)
                self.assertIn(msg, p.stdout + p.stderr)


if __name__ == "__main__":
    unittest.main()
