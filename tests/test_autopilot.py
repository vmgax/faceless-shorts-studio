"""Tests for tools/autopilot.py's run plumbing: the headless Claude environment, waiting for the
internet, retrying, the lock, and the nightly commit and push. Never starts Claude, uploads anything, uses
the network or touches the real repo (it works in temp folders, on a fake clock).

Run from the repo root:  python3 -m unittest discover -s tests -v
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "tools"))
import autopilot  # noqa: E402
import studio  # noqa: E402


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=True).stdout


def write(root, rel, text="x\n"):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


class TempLogs(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.patch(autopilot, "LOG_DIR", os.path.join(self.tmp, "logs"))

    def new_run(self):
        r = autopilot.Run(dry=True)
        self.addCleanup(r.f.close)
        return r

    def patch(self, target, name, value):
        p = mock.patch.object(target, name, value)
        p.start()
        self.addCleanup(p.stop)


class RunPlumbing(TempLogs):
    def test_claude_waits_for_background_reviewers(self):
        # 2026-12-13: headless Claude stopped day 3's final review 10 min after its last turn
        self.assertEqual(autopilot.CLAUDE_ENV, {"CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS": "0"})
        r = self.new_run()
        code, out = r.sh([sys.executable, "-c",
                          "import os; print(os.environ['CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS'], 'PATH' in os.environ)"],
                         env=autopilot.CLAUDE_ENV)
        self.assertEqual(code, 0)
        self.assertIn("0 True", out)  # added to the environment, not replacing it

    def test_a_missing_command_is_logged_not_fatal(self):
        code, out = self.new_run().sh(["no-such-command-xyz"])
        self.assertEqual(code, 127)
        self.assertIn("couldn't start", out)


class FakeMac(TempLogs):
    """A Mac on a fake clock. `naps` maps the Nth poll to the seconds the Mac sleeps during it;
    `net` says whether the internet is up at a given wall time (seconds since the test began)."""

    def setUp(self):
        super().setUp()
        self.wall = self.awake = 0.0
        self.polls = 0
        self.naps = lambda poll: 0
        self.net = lambda wall: True
        self.keep = mock.Mock()
        self.patch(autopilot, "clock", lambda: (self.wall, self.awake))
        self.patch(autopilot, "online", lambda: self.net(self.wall))
        self.patch(autopilot.time, "sleep", self.poll)
        self.patch(autopilot.time, "monotonic", lambda: self.awake)

    def poll(self, seconds):
        self.polls += 1
        self.wall += seconds + self.naps(self.polls)
        self.awake += seconds

    def log_text(self, r):
        with open(r.path, encoding="utf-8") as f:
            return f.read()


class WaitOnline(FakeMac):
    def test_a_normal_night_starts_after_the_steady_check(self):
        self.assertTrue(autopilot.wait_online(self.new_run(), self.keep))
        self.assertEqual(self.wall, autopilot.STEADY_S)
        self.keep.start.assert_called()
        self.keep.stop.assert_not_called()

    def test_the_2026_12_15_night_waits_for_the_lid_to_open(self):
        # lid closed: a short maintenance wake every 17 min, with internet or without, until 03:29
        for net in (lambda wall: False, lambda wall: True):
            with self.subTest(online_in_maintenance_wakes=net(0)):
                self.wall = self.awake = 0.0
                self.polls = 0
                lid_opens = 6 * 3600
                self.naps = lambda poll: 1000 if self.wall < lid_opens else 0
                self.net = lambda wall, net=net: net(wall) or wall >= lid_opens
                r = self.new_run()
                self.assertTrue(autopilot.wait_online(r, self.keep))
                self.assertGreaterEqual(self.wall, lid_opens + autopilot.STEADY_S)
                self.assertLess(self.wall, lid_opens + autopilot.STEADY_S + 1200)
                self.assertIn("No steady internet yet", self.log_text(r))

    def test_a_drop_restarts_the_steady_check(self):
        self.net = lambda wall: not 90 <= wall < 120
        self.assertTrue(autopilot.wait_online(self.new_run(), self.keep))
        self.assertEqual(self.wall, 120 + autopilot.STEADY_S)

    def test_offline_gives_up_after_the_limit_awake_and_lets_the_mac_sleep(self):
        self.net = lambda wall: False
        self.naps = lambda poll: 600     # sleep mustn't count toward the limit
        self.assertFalse(autopilot.wait_online(self.new_run(), self.keep))
        self.assertEqual(self.awake, autopilot.WAIT_LIMIT_S)
        self.assertGreater(self.wall, autopilot.WAIT_LIMIT_S * 10)
        self.keep.start.assert_not_called()


class OnlineCheck(unittest.TestCase):
    def test_no_dns_is_offline(self):
        with mock.patch.object(autopilot.socket, "create_connection", side_effect=socket.gaierror(8, "no name")):
            self.assertFalse(autopilot.online())

    def test_a_wifi_login_page_is_offline(self):
        # something answers, but not with the real server's TLS certificate
        ours, theirs = socket.socketpair()
        self.addCleanup(theirs.close)
        theirs.sendall(b"HTTP/1.1 302 Found\r\nLocation: http://login.wifi/\r\n\r\n")
        with mock.patch.object(autopilot.socket, "create_connection", return_value=ours):
            self.assertFalse(autopilot.online())


@unittest.skipUnless(sys.platform == "darwin", "caffeinate is macOS only")
class KeepAwake(unittest.TestCase):
    def test_holds_and_releases(self):
        k = autopilot.KeepAwake()
        k.start()
        p = k.p
        k.start()                        # a second start keeps the same one
        self.assertIs(k.p, p)
        self.assertIsNone(p.poll())
        k.stop()
        self.assertIsNotNone(p.poll())   # gone
        k.stop()                         # stopping twice is fine


class Produce(FakeMac):
    """produce() with a stand-in for the headless Claude command."""

    OFFLINE = (1, "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)\n")
    DONE = (0, "Day 7: final\n")

    def setUp(self):
        super().setUp()
        self.due = [17, 7]
        self.patch(studio, "due_days", lambda cfg, ahead: list(self.due))

    def produce(self, *results, days=(17, 7), before=None):
        r, self.calls = self.new_run(), []
        results = list(results)

        def sh(cmd, timeout=600, stdin=None, env=None, cwd=None):
            self.calls.append((timeout, stdin))
            self.wall += 60
            self.awake += 60
            if before:
                before(len(self.calls))
            return results.pop(0)
        r.sh = sh
        return autopilot.produce(r, {}, list(days), self.keep)

    def test_success_runs_once(self):
        self.assertEqual(self.produce(self.DONE), self.DONE)
        self.assertEqual(len(self.calls), 1)
        self.assertNotIn("earlier try", self.calls[0][1])

    def test_retries_a_lost_connection_with_the_days_still_due(self):
        self.due = [7]                   # the first try finished day 17
        self.assertEqual(self.produce(self.OFFLINE, self.DONE), self.DONE)
        self.assertEqual(len(self.calls), 2)
        self.assertTrue(self.calls[1][1].startswith("/produce-batch 7\n"))
        self.assertIn("earlier try", self.calls[1][1])
        self.assertEqual(self.calls[1][0], autopilot.CLAUDE_TIMEOUT_S - 60)  # waiting isn't charged

    def test_retries_after_the_mac_slept_mid_run(self):
        def nap(call):
            self.wall += 3600 if call == 1 else 0
        self.assertEqual(self.produce((1, "stream closed\n"), self.DONE, before=nap), self.DONE)

    def test_other_failures_are_not_retried(self):
        for result in ((1, "You've hit your usage limit\n"), (124, "(stopped after 25200 s)\n")):
            with self.subTest(result=result):
                self.assertEqual(self.produce(result), result)
                self.assertEqual(len(self.calls), 1)

    def test_stops_after_the_last_try(self):
        self.assertEqual(self.produce(*[self.OFFLINE] * 9), self.OFFLINE)
        self.assertEqual(len(self.calls), autopilot.CLAUDE_TRIES)

    def test_nothing_left_to_retry(self):
        self.due = []
        self.assertEqual(self.produce(self.OFFLINE)[0], 0)
        self.assertEqual(len(self.calls), 1)


class Lock(FakeMac):
    def setUp(self):
        super().setUp()
        self.patch(autopilot, "LOCK", os.path.join(self.tmp, "lock"))
        self.other = autopilot.take_lock(self.new_run(), 0)   # another run holds it
        self.addCleanup(self.other.close)

    def test_upload_only_steps_aside(self):
        self.assertIsNone(autopilot.take_lock(self.new_run(), 0))
        self.assertEqual(self.polls, 0)

    def test_production_waits_for_the_upload_run_to_finish(self):
        self.naps = lambda poll: self.other.close() or 0 if poll == 3 else 0
        lock = autopilot.take_lock(self.new_run(), autopilot.LOCK_WAIT_S)
        self.assertIsNotNone(lock)
        lock.close()
        self.assertEqual(self.polls, 3)

    def test_production_gives_up_eventually(self):
        self.assertIsNone(autopilot.take_lock(self.new_run(), autopilot.LOCK_WAIT_S))


class WholeRun(FakeMac):
    """run() end to end, with every command replaced by a recorder."""

    def setUp(self):
        super().setUp()
        self.patch(autopilot, "LOCK", os.path.join(self.tmp, "lock"))
        self.autonomy = self.push_on = True
        self.cmds, self.notes, self.committed, self.pushed = [], [], [], []
        self.claude = [(0, "Day 17: final\n")]
        self.patch(studio, "load_config", lambda: {"autonomy": {"enabled": self.autonomy, "work_ahead_days": 4,
                                                                     "push_to_github": self.push_on}})
        self.patch(studio, "due_days", lambda cfg, ahead: [17])
        self.patch(studio, "signin_warning", lambda: "")
        self.patch(autopilot.youtube, "is_connected", lambda: True)
        self.patch(autopilot, "KeepAwake", lambda: self.keep)
        self.patch(autopilot, "notify", self.notes.append)
        self.patch(autopilot, "commit_night", lambda r, days: self.committed.append(days))
        self.patch(autopilot, "next_slot", lambda cfg, days: f"day {days[0]} goes out Sat Dec 19 07:00 local")
        # how many commits had been made, and whether it was a dry run
        self.patch(autopilot, "push_night", lambda r, dry: self.pushed.append((len(self.committed), dry)))
        test = self

        def sh(r, cmd, timeout=600, stdin=None, env=None, cwd=None):
            name = "claude" if "-p" in cmd else " ".join(cmd[2:])
            test.cmds.append(name)
            return test.claude.pop(0) if name == "claude" else (0, "")
        self.patch(autopilot.Run, "sh", sh)

    def test_never_pushes_unless_switched_on(self):
        self.push_on = False
        autopilot.run()
        self.assertEqual((self.committed, self.pushed), ([[17]], []))

    def test_a_good_night(self):
        autopilot.run()
        self.assertEqual(self.cmds, ["schedule --go", "claude", "schedule --go", "metrics", "status"])
        self.assertEqual(self.committed, [[17]])
        self.assertEqual(self.pushed, [(1, False)])   # once, after the commit
        self.keep.stop.assert_called()       # released at the end

    def test_offline_never_starts_claude_or_an_upload(self):
        self.net = lambda wall: False
        autopilot.run()
        self.assertEqual(self.cmds, [])
        self.assertIn("No internet", self.notes[0])

    def test_waiting_for_internet_leaves_the_lock_free(self):
        held = []

        def net(wall):
            lock = autopilot.take_lock(self.new_run(), 0)
            held.append(lock is None)
            if lock:
                lock.close()
            return wall > 600
        self.net = net
        autopilot.run(upload_only=True)
        self.assertFalse(any(held))
        self.assertEqual(self.cmds, ["schedule --go", "metrics", "status"])
        self.assertEqual(self.pushed, [(1, False)])   # the 05:00 run commits the tracker, so it pushes too

    def test_no_upload_on_a_dead_connection_but_the_work_is_committed(self):
        self.claude = [(1, "You've hit your usage limit\n")]
        self.patch(autopilot, "wait_online", mock.Mock(side_effect=[True, False]))
        autopilot.run()
        self.assertEqual(self.cmds, ["schedule --go", "claude", "status"])
        self.assertEqual(self.committed, [[17]])
        self.assertEqual(self.pushed, [])    # the next run sends it

    def test_a_usage_limit_says_why_and_which_slot_is_next(self):
        # the 2026-12-19 night: the notification said only "Claude run failed (exit 1)"
        self.claude = [(1, "You've hit your weekly limit · resets Dec 20 at 8pm (Asia/Manila)\n")]
        autopilot.run()
        self.assertEqual(self.notes, ["Claude run failed (Claude's usage limit, resets Dec 20 at 8pm "
                                      "(Asia/Manila)). Not made: day 17; day 17 goes out Sat Dec 19 07:00 local"])

    def test_a_good_night_still_reports_claudes_last_lines(self):
        autopilot.run()
        self.assertEqual(self.notes, ["Day 17: final"])

    def test_switched_off_during_the_wait(self):
        def net(wall):
            self.autonomy = False
            return True
        self.net = net
        autopilot.run()
        self.assertEqual(self.cmds, [])

    def test_dry_run_doesnt_wait(self):
        self.net = lambda wall: False
        autopilot.run(dry=True)
        self.assertEqual(self.polls, 0)
        self.assertEqual(self.cmds, ["schedule", "schedule", "metrics --dry-run", "status"])
        self.assertEqual((self.notes, self.committed), ([], []))
        self.assertEqual(self.pushed, [(0, True)])


class FailureReport(TempLogs):
    def test_why_failed(self):
        for (code, out), want in [
            ((1, "You've hit your weekly limit · resets 8pm (Asia/Manila)\n"), "Claude's usage limit, resets 8pm (Asia/Manila)"),
            ((1, "You've hit your usage limit\n"), "Claude's usage limit"),
            ((1, "Invalid API key · Please run /login\n"), "Claude isn't signed in: run claude, then /login"),
            ((1, "API Error: Can't reach the API server (ENOTFOUND)\n"), "lost the connection"),
            ((124, "(stopped after 25200 s)\n"), "stopped after 7 h"),
            ((2, "some log\nSomething else broke\n"), "exit 2: Something else broke"),
            ((3, ""), "exit 3"),
        ]:
            with self.subTest(out=out):
                self.assertEqual(autopilot.why_failed(code, out), want)

    def test_only_the_days_still_unmade_are_named(self):
        # the run finished day 9 before the limit hit; day 10 is still due
        self.patch(studio, "due_days", lambda cfg, ahead: [10, 18])
        self.patch(autopilot, "next_slot", lambda cfg, days: f"day {days[0]} goes out soon")
        note = autopilot.failure_note({}, 4, [9, 10], 1, "You've hit your usage limit\n")
        self.assertEqual(note, "Claude run failed (Claude's usage limit). Not made: day 10; day 10 goes out soon")

    def test_next_slot_reads_the_tracker(self):
        tracker = os.path.join(self.tmp, "batch-tracker.csv")
        write(self.tmp, "batch-tracker.csv", "day,type,working_title,publish_date,stage\n"
                                             "9,record,Cessna,2026-12-22,idea\n10,history,ORD,,idea\n")
        self.patch(studio, "TRACKER", tracker)
        cfg = {"batch_start_date": "2026-12-14", "publish_time_local": "07:00", "utc_offset_hours": 8}
        self.assertEqual(autopilot.next_slot(cfg, [9, 10]), "day 9 goes out Tue Dec 22 07:00 local")
        self.assertEqual(autopilot.next_slot(cfg, [10]), "day 10 goes out Wed Dec 23 07:00 local")
        self.assertEqual(autopilot.next_slot(cfg, [99]), "")     # not in the tracker: say nothing


class Launchd(TempLogs):
    def test_the_job_doesnt_hold_the_mac_awake_while_it_waits(self):
        args = autopilot._plist("x", 21, ["run"])["ProgramArguments"]
        self.assertEqual(args[0], sys.executable)
        self.assertEqual(args[-1], "run")


class NightCommit(TempLogs):
    """A throwaway git repo standing in for the checkout."""

    def setUp(self):
        super().setUp()
        self.root = os.path.join(self.tmp, "repo")
        os.makedirs(self.root)
        self.patch(autopilot, "ROOT", self.root)
        self.patch(studio, "TRACKER", os.path.join(self.root, "batch-tracker.csv"))
        git(self.root, "init", "-q")
        git(self.root, "config", "user.name", "test")
        git(self.root, "config", "user.email", "test@example.com")
        write(self.root, "batch-tracker.csv", "day,type,short_folder,working_title,stage\n"
                                              "7,why,short-30-test,Test,final\n8,why,,Idea,idea\n")
        write(self.root, "media/library/sfx/catalog.json", "{}\n")
        write(self.root, "remotion/src/registry.gen.tsx", "// old\n")
        write(self.root, "remotion/src/shots.manifest.json", "[]\n")
        # `npm run gen` stand-in: rewrites the registry
        write(self.root, "remotion/package.json", json.dumps(
            {"scripts": {"gen": "echo '// regenerated' > src/registry.gen.tsx"}}))
        git(self.root, "add", "-A")
        git(self.root, "commit", "-q", "-m", "start")

    def produce_day_7(self):
        write(self.root, "shorts/short-30-test/script.md")
        write(self.root, "remotion/src/shots/short-30/Short30Test.tsx")
        write(self.root, "batch-tracker.csv", "day,type,short_folder,working_title,stage\n"
                                              "7,why,short-30-test,Test,final\n8,why,,Idea,idea\n9,why,,New,idea\n")
        write(self.root, "media/library/sfx/catalog.json", '{"used_in": ["short-30-test"]}\n')

    def test_night_paths_only_the_produced_days(self):
        self.produce_day_7()
        rows, _ = studio.load_tracker()
        self.assertEqual(autopilot.night_paths(rows, [7, 8, 99]), [
            "batch-tracker.csv", "media/library/sfx",
            "shorts/short-30-test", "remotion/src/shots/short-30",
        ])
        self.assertEqual(autopilot.night_paths(rows, []), ["batch-tracker.csv"])

    def test_commits_the_nights_short_and_nothing_else(self):
        self.produce_day_7()
        write(self.root, "other-shorts/other/script.md")      # another session's work, untracked
        write(self.root, "notes.md")                           # ...and something it staged
        git(self.root, "add", "notes.md")
        autopilot.commit_night(self.new_run(), [7])
        self.assertTrue(git(self.root, "log", "-1", "--format=%s").startswith("autopilot: days 7 after the "))
        committed = git(self.root, "show", "--name-only", "--format=", "HEAD").split()
        self.assertEqual(sorted(committed), sorted([
            "batch-tracker.csv", "media/library/sfx/catalog.json",
            "remotion/src/registry.gen.tsx",
            "remotion/src/shots/short-30/Short30Test.tsx", "shorts/short-30-test/script.md",
        ]))
        status = git(self.root, "status", "--short")
        self.assertIn("A  notes.md", status)          # still staged, not committed
        self.assertIn("?? other-shorts/", status)    # untouched

    def test_registry_waits_when_another_shot_is_untracked(self):
        self.produce_day_7()
        write(self.root, "remotion/src/shots/other-1/Other1.tsx")
        autopilot.commit_night(self.new_run(), [7])
        committed = git(self.root, "show", "--name-only", "--format=", "HEAD").split()
        self.assertIn("shorts/short-30-test/script.md", committed)
        self.assertNotIn("remotion/src/registry.gen.tsx", committed)

    def test_a_failed_night_is_not_called_the_days_it_didnt_make(self):
        # 2026-12-19: Claude hit its limit, only the tracker's metrics changed, and the commit
        # still read "autopilot: days 9, 10 after the 2026-12-19 run"
        write(self.root, "batch-tracker.csv", "day,type,short_folder,working_title,stage,views_d2\n"
                                              "7,why,short-30-test,Test,final,1200\n8,why,,Idea,idea,\n")
        autopilot.commit_night(self.new_run(), [8])
        self.assertTrue(git(self.root, "log", "-1", "--format=%s").startswith("autopilot: tracker after the "))

    def test_nothing_to_commit(self):
        autopilot.commit_night(self.new_run(), [])
        self.assertEqual(git(self.root, "log", "--format=%s"), "start\n")


class NightPush(TempLogs):
    """A throwaway checkout with folders standing in for GitHub."""

    def setUp(self):
        super().setUp()
        self.root, self.origin, self.upstream = (os.path.join(self.tmp, x) for x in ("repo", "origin.git", "upstream.git"))
        os.makedirs(self.root)
        self.patch(autopilot, "ROOT", self.root)
        for bare in (self.origin, self.upstream):
            git(self.tmp, "init", "-q", "--bare", "-b", "main", bare)
        git(self.root, "init", "-q", "-b", "main")
        self.identify(self.root)
        git(self.root, "remote", "add", "origin", self.origin)
        git(self.root, "remote", "add", "upstream", self.upstream)
        self.commit(self.root, "start")
        git(self.root, "push", "-q", "origin", "main")

    def identify(self, root):
        git(root, "config", "user.name", "test")
        git(root, "config", "user.email", "test@example.com")

    def commit(self, root, name):
        write(root, name + ".md")
        git(root, "add", "-A")
        git(root, "commit", "-q", "-m", name)

    def on_github(self):
        return git(self.origin, "log", "--format=%s", "main").split()

    def push(self, dry=False):
        r = self.new_run()
        autopilot.push_night(r, dry)
        return r.summary

    def test_pushes_main_to_origin_only_and_leaves_open_edits_alone(self):
        self.commit(self.root, "night")
        write(self.root, "start.md", "half-done\n")
        self.assertEqual(self.push(), [])
        self.assertEqual(self.on_github(), ["night", "start"])
        self.assertEqual(git(self.upstream, "for-each-ref"), "")          # the public original
        self.assertEqual(git(self.root, "status", "--short").strip(), "M start.md")
        self.assertEqual(self.push(), [])                                   # nothing new: no noise

    def test_a_dry_run_sends_nothing(self):
        self.commit(self.root, "night")
        self.assertEqual(self.push(dry=True), [])
        self.assertEqual(self.on_github(), ["start"])

    def test_a_merged_pull_request_is_never_overwritten(self):
        other = os.path.join(self.tmp, "other")
        git(self.tmp, "clone", "-q", self.origin, other)
        self.identify(other)
        self.commit(other, "merged-pr")
        git(other, "push", "-q", "origin", "main")
        self.commit(self.root, "night")
        for fetched in (False, True):     # git words the refusal differently once it has fetched
            with self.subTest(fetched=fetched):
                if fetched:
                    git(self.root, "fetch", "-q", "origin")
                self.assertIn("git pull --no-rebase", self.push()[0])
                self.assertEqual(self.on_github(), ["merged-pr", "start"])
                self.assertEqual(git(self.root, "log", "--format=%s").split(), ["night", "start"])
        # the advice works as given, and the next night's push goes through
        git(self.root, "pull", "-q", "--no-rebase", "--no-edit", "origin", "main")
        self.assertEqual(self.push(), [])
        self.assertIn("night", self.on_github())

    def test_github_out_of_reach_is_reported_not_fatal(self):
        self.commit(self.root, "night")
        shutil.rmtree(self.origin)
        self.assertEqual(self.push(), ["GitHub push failed; the next run tries again"])

    def test_another_branch_is_not_pushed(self):
        git(self.root, "switch", "-q", "-c", "experiment")
        self.commit(self.root, "night")
        self.assertIn("on experiment, not main", self.push()[0])
        self.assertEqual(self.on_github(), ["start"])


if __name__ == "__main__":
    unittest.main()
