"""Tests for .claude/hooks/guard.py, the PreToolUse hook that keeps publishing, title approval
and paid generation with the owner.

Run from the repo root:  python3 -m unittest discover -s tests -v
Pure text checks plus two subprocess runs of the hook; nothing here runs the guarded tools.
"""
import importlib.util
import json
import os
import subprocess
import sys
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GUARD = os.path.join(REPO, ".claude", "hooks", "guard.py")
_spec = importlib.util.spec_from_file_location("guard", GUARD)
guard = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(guard)

ABS = '"/Users/someone/Claude Code/My Shorts channel'

DENY = [
    "python3 tools/studio.py schedule --go",
    "python3 tools/studio.py schedule 2 5 --go",
    f'cd {ABS}" && python3 tools/studio.py schedule --g',          # argparse prefix of --go
    f'python3 {ABS}/tools/studio.py" schedule --go',               # quoted path with spaces
    f'{ABS}/tools/studio.py" schedule --go',                       # executed directly
    "bash -c 'python3 tools/studio.py schedule --go'",
    "/opt/homebrew/bin/python3.12 -u tools/studio.py schedule --go",
    "uv run tools/studio.py schedule --go",
    "curl -X POST -H 'X-Studio-Token: t' http://127.0.0.1:8765/api/schedule -d '{}'",
    "python3 tools/autopilot.py run",
    "launchctl kickstart -k gui/501/com.faceless-shorts-studio.autopilot",
    "launchctl start com.faceless-shorts-studio.autopilot",
]

ASK = [
    "python3 tools/studio.py meta 2 --approve",
    "python3 tools/studio.py meta 2 --ap",
    "python3 tools/gen_voice.py --beats b.json --max-spend 412",
    "python3 tools/gen_voice.py --beats b.json --max-spend=412",
    "python3 tools/gen_voice.py --beats b.json --max-s 412",
    "python3 tools/gen_sfx.py --only jet-flyby-soft",
    "python3 tools/gen_music.py",
    "python3 tools/gen_image.py --prompt x --out y.png",
    "python3 tools/bakeoff_clip.py --prompt x",
    "curl -s http://127.0.0.1:8765/api/approve -d '{\"day\": 2}'",
    "python3 tools/studio.py script 3 --approve",
    "python3 tools/studio.py script 3 7 --ap",
    "python3 tools/gen_sfx.py --within-budget --for shorts/x --only a --force",  # overwrites library clips
    "python3 tools/gen_sfx.py --for shorts/x --only a",                         # no budget: owner's call
    # changing what the gates rest on
    "echo '{}' > studio.json",
    "sed -i '' s/650/9000/ studio.json",
    "rm shorts/short-19-x/spend.json",
    "git checkout -- shorts/short-19-x/script-approval.json",
    "python3 -c \"open('shorts/x/spend.json','w').write('{}')\"",
    "cat new.json | tee .claude/settings.json",
    "mv /tmp/g.py .claude/hooks/guard.py",
    "python3 tools/autopilot.py install",
    "python3 tools/autopilot.py uninstall",
    "launchctl bootout gui/501/com.faceless-shorts-studio.autopilot",
]

ALLOW = [  # no decision: the normal permission rules handle these
    "python3 tools/studio.py schedule",
    "python3 tools/studio.py status",
    "python3 tools/studio.py meta 2",
    "python3 tools/gen_voice.py --beats b.json --stability 0.3 --style 0.65 --max-pause 0.3",
    "python3 tools/gen_voice.py --beats b.json --max-spend 0",
    "python3 tools/gen_voice.py --beats b.json --max-spend 400 --dry-run",
    "python3 tools/gen_voice.py --engine chatterbox --max-spend 400 --beats b.json",
    "python3 tools/gen_sfx.py --dry-run",
    "python3 tools/gen_sfx.py --renorm",
    "python3 tools/mix_sfx.py shorts/x/sfx-plan.json",
    'grep -n "schedule --go" tools/studio.py',
    "sed -n '1,40p' tools/gen_sfx.py",
    "git diff tools/studio.py tools/gen_voice.py",
    "python3 -m unittest discover -s tests",
    "python3 tools/studio.py script 3",
    "python3 tools/gen_voice.py --beats b.json --within-budget --stability 0.4 --style 0.5",
    "python3 tools/gen_sfx.py --within-budget --for shorts/x --only a,b",
    "cat studio.json shorts/x/spend.json",
    "cat studio.json 2>/dev/null",
    "git diff studio.json shorts/x/script-approval.json",
    "git add studio.json shorts/x/spend.json",
    "python3 tools/studio.py start 2026-12-14",  # the tool itself may write studio.json
    "python3 tools/studio.py script 3 --auto",   # studio.py checks autonomy + the fact-check PASS
    "python3 tools/studio.py meta 3 --auto",
    "python3 tools/studio.py due",
    "python3 tools/autopilot.py run --dry-run",
    "python3 tools/autopilot.py status",
    "launchctl print gui/501/com.faceless-shorts-studio.autopilot",
]


class GuardDecisions(unittest.TestCase):
    def test_deny(self):
        for cmd in DENY:
            with self.subTest(cmd=cmd):
                self.assertEqual(guard.check(cmd)[0], "deny")

    def test_ask(self):
        for cmd in ASK:
            with self.subTest(cmd=cmd):
                self.assertEqual(guard.check(cmd)[0], "ask")

    def test_no_decision(self):
        for cmd in ALLOW:
            with self.subTest(cmd=cmd):
                self.assertIsNone(guard.check(cmd)[0])

    def test_deny_outranks_ask_in_a_compound_command(self):
        cmd = "python3 tools/studio.py meta 2 --approve && python3 tools/studio.py schedule --go"
        self.assertEqual(guard.check(cmd)[0], "deny")

    def test_flag_in_another_command_does_not_count(self):
        self.assertIsNone(guard.check("python3 tools/studio.py schedule; echo --go")[0])


class GuardHookProtocol(unittest.TestCase):
    def run_hook(self, payload):
        p = subprocess.run([sys.executable, GUARD], input=payload, capture_output=True,
                           text=True, timeout=20)
        self.assertEqual(p.returncode, 0, p.stderr)
        return p.stdout

    def test_emits_a_pretooluse_decision(self):
        out = json.loads(self.run_hook(json.dumps(
            {"tool_name": "Bash", "tool_input": {"command": "python3 tools/studio.py schedule --go"}})))
        hso = out["hookSpecificOutput"]
        self.assertEqual(hso["hookEventName"], "PreToolUse")
        self.assertEqual(hso["permissionDecision"], "deny")
        self.assertIn("owner", hso["permissionDecisionReason"])

    def test_silent_for_other_tools_and_plain_commands(self):
        self.assertEqual(self.run_hook(json.dumps(
            {"tool_name": "Edit", "tool_input": {"file_path": "tools/studio.py"}})), "")
        self.assertEqual(self.run_hook(json.dumps(
            {"tool_name": "Bash", "tool_input": {"command": "ls"}})), "")

    def test_edit_tools_ask_for_protected_files_only(self):
        for tool, key, path in (("Edit", "file_path", "/r/studio.json"),
                                ("Write", "file_path", "/r/shorts/short-19-x/spend.json"),
                                ("MultiEdit", "file_path", "/r/shorts/short-19-x/script-approval.json"),
                                ("Edit", "file_path", "/r/.claude/hooks/guard.py"),
                                ("Write", "file_path", "/r/.claude/settings.local.json")):
            with self.subTest(path=path):
                out = json.loads(self.run_hook(json.dumps({"tool_name": tool, "tool_input": {key: path}})))
                self.assertEqual(out["hookSpecificOutput"]["permissionDecision"], "ask")
        for path in ("/r/tools/studio.py", "/r/shorts/short-19-x/beats.json", "/r/remotion/settings.json"):
            with self.subTest(path=path):
                self.assertEqual(self.run_hook(json.dumps(
                    {"tool_name": "Write", "tool_input": {"file_path": path}})), "")

    def test_bad_input_about_a_guarded_tool_asks(self):
        out = json.loads(self.run_hook('{not json, but mentions tools/studio.py schedule --go'))
        self.assertEqual(out["hookSpecificOutput"]["permissionDecision"], "ask")


if __name__ == "__main__":
    unittest.main()
