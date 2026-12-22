#!/usr/bin/env python3
"""
autopilot.py — the channel's nightly autopilot (stdlib only; autonomous mode only).

A run, from the repo root:
  1. Stops unless studio.json autonomy.enabled is true. That's the owner's off switch. Then it
     waits until the Mac has been awake and online for a few minutes (wait_online).
  2. Production: headless Claude Code runs /produce-batch for the days due within
     autonomy.work_ahead_days. It spends only inside the standing budgets and approves only
     through the reviewers' PASS verdicts (studio.py --auto). The repo's guard hook still applies.
     If the connection drops or the Mac sleeps mid-run, it waits again and retries (produce).
  3. Upload: `studio.py schedule --go`. Only `final` rows with approved metadata go up, private,
     with their scheduled publish time. All of studio.py's safety rails apply.
  4. Metrics: `studio.py metrics` (read-only).
  5. Commits the night's work: the tracker, plus each produced day's Short folder, shot folder
     and project media, in case the Claude run ended before its own commit.
  6. Only if studio.json autonomy.push_to_github is true: pushes main to `origin`, never with
     force. Use a PRIVATE repo of your own for that. This comes last, so a
     failed push can't hold up a Short; the next run pushes what this one couldn't. Logs
     everything to logs/autopilot/ and shows a macOS notification with the summary. When the Claude
     run fails, the notification says why (a usage limit and when it resets, a sign-in, the
     connection), which days are still unmade, and the next slot that has no Short yet.

  python3 tools/autopilot.py run [--dry-run] [--upload-only]
  python3 tools/autopilot.py install [--hour 21] [--upload-hour 5]   # adds the two launchd jobs
  python3 tools/autopilot.py uninstall
  python3 tools/autopilot.py status

launchd runs `run` at --hour (production + upload) and `run --upload-only` at --upload-hour (a
catch-up upload before the 07:00 slot), in the Mac's local time . A Mac that's
asleep starts a missed job when it wakes, even if that's a few seconds of maintenance with the lid
closed; the run then waits, across as many sleeps as it takes, for the lid to open and the
internet to come back. A Mac that's shut down skips the job. `caffeinate` keeps the Mac from
idling to sleep while a run works, but not while it waits for the internet.

The guard hook denies Claude running `run` without --dry-run, or starting these jobs by hand:
uploads come from launchd on the owner's schedule, never from a Claude tool call.
To veto a Short: set it to Private (or delete it) in YouTube Studio before its publish slot.
To stop everything: set studio.json autonomy.enabled to false, or run `uninstall`.
"""
import argparse
import datetime as dt
import fcntl
import os
import plistlib
import re
import shlex
import shutil
import socket
import ssl
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import studio  # noqa: E402
import youtube  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LABEL = "com.faceless-shorts-studio.autopilot"  # one channel per Mac; the guard hook matches this
UPLOAD_LABEL = LABEL + ".upload"
AGENTS_DIR = os.path.expanduser("~/Library/LaunchAgents")
LOG_DIR = os.path.join(ROOT, "logs", "autopilot")
LOCK = os.path.join(ROOT, ".autopilot.lock")
CLAUDE_TIMEOUT_S = 7 * 3600   # 21:00 + 7 h = 04:00, leaving time to upload before the 07:00 slot
MAX_PER_NIGHT = 3              # earliest publish dates first; the rest wait for the next night
# Headless Claude (-p) stops background agents 10 min after its last turn. The 2026-12-13 run
# lost day 3's final review that way, and with it the night's commit and day 3's title
# approval. 0 = wait for them, waking the model when they finish; CLAUDE_TIMEOUT_S still
# bounds the whole run.
CLAUDE_ENV = {"CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS": "0"}

# The 2026-12-15 run started in a 2-second maintenance wake with the lid closed, found no
# internet, failed, and used up the night. So a run works only once the Mac has been awake and
# online for STEADY_S without a break (that night's maintenance wakes lasted up to 127 s).
ONLINE_HOSTS = ("api.anthropic.com", "www.googleapis.com")
STEADY_S = 180
POLL_S = 30
WAIT_LIMIT_S = 12 * 3600       # time awake without internet before giving up; sleep doesn't count
SLEEP_GAP_S = 5                # wall clock this far ahead of the awake clock = the Mac slept
LOCK_WAIT_S = 30 * 60          # a production run waits this long for an upload-only run to finish
CLAUDE_TRIES = 4               # the first try plus retries after a lost connection
PUSH_TIMEOUT_S = 300
NET_ERROR = re.compile(r"ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|ECONN(?:RESET|REFUSED|ABORTED)"
                       r"|ENET(?:DOWN|UNREACH)|EHOSTUNREACH|can't reach the API|unable to connect"
                       r"|connection error|socket hang up|fetch failed|request timed out", re.I)
# The 2026-12-18 and 2026-12-19 nights printed "You've hit your weekly limit · resets Dec 20 at 8pm
# (Asia/Manila)" and the notification said only "Claude run failed (exit 1)".
USAGE_LIMIT = re.compile(r"hit your (?:\w+ )?limit(?:\s*[·•\-–—]\s*(resets[^\n]*))?", re.I)
SIGNED_OUT = re.compile(r"invalid api key|please run /login|not logged in|authentication_error"
                        r"|oauth token (?:has )?expired", re.I)

# What headless Claude may do without anyone to ask. Everything else is refused (not prompted),
# and the guard hook still denies publishing and asks (so refuses) anything over budget.
ALLOWED_TOOLS = [
    "Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "WebSearch", "WebFetch",
    "Agent", "Task", "Skill", "TodoWrite",
    "Bash(python3 tools/*)", "Bash(PYTHONIOENCODING=utf-8 python3 tools/*)",
    "Bash(cd *)", "Bash(node scripts/*)", "Bash(npm run gen)",
    "Bash(ffmpeg *)", "Bash(ffprobe *)", "Bash(mkdir *)", "Bash(cp *)",
    "Bash(ls *)", "Bash(cat *)", "Bash(head *)", "Bash(tail *)", "Bash(wc *)", "Bash(grep *)",
    "Bash(find *)", "Bash(git status*)", "Bash(git diff*)", "Bash(git log*)", "Bash(git add *)",
    "Bash(git commit *)",
]


class Run:
    def __init__(self, dry):
        os.makedirs(LOG_DIR, exist_ok=True)
        stamp = dt.datetime.now().strftime("%Y-%m-%d_%H%M%S")
        self.path = os.path.join(LOG_DIR, f"{stamp}{'-dry' if dry else ''}.log")
        self.f = open(self.path, "a", encoding="utf-8")
        self.summary = []

    def log(self, msg=""):
        print(msg, flush=True)
        self.f.write(msg + "\n")
        self.f.flush()

    def sh(self, cmd, timeout=600, stdin=None, env=None, cwd=None):
        """Run a command (from the repo root unless `cwd`), logging its output. `env` adds to the
        environment. Returns (code, output)."""
        self.log("$ " + "".join(f"{k}={v} " for k, v in (env or {}).items()) + shlex.join(cmd))
        try:
            p = subprocess.run(cmd, cwd=cwd or ROOT, input=stdin, capture_output=True, text=True, timeout=timeout,
                               env={**os.environ, **env} if env else None)
            out, code = (p.stdout or "") + (p.stderr or ""), p.returncode
        except subprocess.TimeoutExpired as e:
            out, code = f"(stopped after {timeout} s)\n{e.stdout or ''}", 124
        except OSError as e:  # e.g. a command launchd's PATH can't find: log it, don't end the run
            out, code = f"(couldn't start: {e})", 127
        self.log(out.rstrip())
        self.log(f"(exit {code})")
        return code, out


# ---------- internet and sleep ----------

def clock():
    """(wall time, awake time). macOS stops the monotonic clock while the Mac sleeps."""
    return time.time(), time.monotonic()


def slept_since(mark):
    """True if the Mac slept after `mark`, an earlier clock() reading."""
    wall, awake = clock()
    return (wall - mark[0]) - (awake - mark[1]) > SLEEP_GAP_S


def online():
    """True if Claude's and YouTube's servers answer with a valid certificate (a Wi-Fi login page
    doesn't count). Sends nothing beyond the TLS handshake."""
    for host in ONLINE_HOSTS:
        try:
            with socket.create_connection((host, 443), timeout=5) as s:
                with ssl.create_default_context().wrap_socket(s, server_hostname=host):
                    pass
        except OSError:  # includes DNS, timeout and certificate errors
            return False
    return True


class KeepAwake:
    """Stops the Mac idling to sleep between start() and stop(). Closing the lid still sleeps it."""
    def __init__(self):
        self.p = None

    def start(self):
        if self.p is None:
            try:
                self.p = subprocess.Popen(["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())])
            except OSError:
                pass  # not a Mac: nothing to hold

    def stop(self):
        if self.p is not None:
            self.p.terminate()
            self.p.wait()
            self.p = None


def wait_online(r, keep):
    """Wait until the Mac has been awake and online for STEADY_S in a row. Returns False after
    WAIT_LIMIT_S awake without that. Leaves `keep` holding the Mac awake only on success."""
    began, steady, told = clock(), None, False
    while True:
        up = online()
        broken = not up or (steady is not None and slept_since(steady))
        if broken:
            steady = None
            if not told:
                r.log(f"{dt.datetime.now():%H:%M} No steady internet yet (offline, or the Mac is asleep). Waiting.")
                told = True
        if up:
            keep.start()
            steady = steady or clock()
            if clock()[1] - steady[1] >= STEADY_S:
                if told:
                    r.log(f"{dt.datetime.now():%Y-%m-%d %H:%M} Online and awake. Going ahead.")
                return True
        else:
            keep.stop()  # don't drain the battery waiting
        if clock()[1] - began[1] >= WAIT_LIMIT_S:
            keep.stop()
            r.log(f"Gave up: no steady internet in {WAIT_LIMIT_S // 3600} h awake.")
            return False
        time.sleep(POLL_S)


def take_lock(r, wait_s):
    """The one-run-at-a-time lock, or None if another run still has it after `wait_s`."""
    f = open(LOCK, "w")
    end = time.monotonic() + wait_s
    while True:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return f
        except BlockingIOError:
            if time.monotonic() >= end:
                f.close()
                r.log("Another autopilot run is still going; this one stops.")
                return None
            time.sleep(POLL_S)


# ---------- production ----------

def claude_bin():
    return shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")


def claude_cmd():
    """Headless Claude Code. The prompt goes in on stdin, so it can't be mistaken for a tool name."""
    return [claude_bin(), "-p", "--permission-mode", "acceptEdits", "--output-format", "text",
            "--allowedTools", *ALLOWED_TOOLS]


def claude_prompt(days, retry=False):
    return (f"/produce-batch {' '.join(str(d) for d in days)}\n\nThis is the nightly autopilot run "
            "(autonomous mode, nobody is watching). Follow the produce-batch skill's autonomous "
            "mode. The days are listed earliest publish date first: get each to 'final' with its "
            "metadata approved in that order, so the soonest slot is never the one left unfinished. "
            + ("An earlier try at this run stopped when the connection dropped. Check each day's "
               "stage and files first, and carry on from there instead of redoing finished work. "
               if retry else "")
            + "End with its one-line-per-day report.")


def lost_connection(out, mark):
    """Did a failed Claude run that started at `mark` fail for want of a connection? Any other
    failure (a usage limit, a sign-in problem) would only fail again."""
    tail = "\n".join(out.strip().splitlines()[-10:])
    return bool(NET_ERROR.search(tail)) or slept_since(mark) or not online()


def produce(r, cfg, days, keep):
    """Run headless Claude on `days`, again after a lost connection. Returns (code, output)."""
    ahead = (cfg.get("autonomy") or {}).get("work_ahead_days", 4)
    left = CLAUDE_TIMEOUT_S      # shared by all tries; waiting for the internet doesn't use it
    for n in range(1, CLAUDE_TRIES + 1):
        mark = clock()
        code, out = r.sh(claude_cmd(), timeout=left, stdin=claude_prompt(days, retry=n > 1), env=CLAUDE_ENV)
        left -= int(clock()[1] - mark[1])
        if code in (0, 124) or n == CLAUDE_TRIES or left <= 0 or not lost_connection(out, mark):
            break
        r.log(f"Try {n} of {CLAUDE_TRIES} lost its connection.")
        if not wait_online(r, keep):
            break
        due = studio.due_days(cfg, ahead)
        days = [d for d in days if d in due]   # whatever the earlier try finished stays finished
        if not days:
            r.log("Nothing left to produce.")
            return 0, out
        r.log(f"Trying again: days {', '.join(map(str, days))}")
    return code, out


def why_failed(code, out):
    """A few words on why a Claude run failed, for the notification."""
    if code == 124:
        return f"stopped after {CLAUDE_TIMEOUT_S // 3600} h"
    tail = "\n".join(out.strip().splitlines()[-10:])
    m = USAGE_LIMIT.search(tail)
    if m:
        return "Claude's usage limit" + (f", {m.group(1).strip()}" if m.group(1) else "")
    if SIGNED_OUT.search(tail):
        return "Claude isn't signed in: run claude, then /login"
    if NET_ERROR.search(tail):
        return "lost the connection"
    last = next((x.strip() for x in reversed(tail.splitlines()) if x.strip()), "")
    return f"exit {code}" + (f": {last[:80]}" if last else "")


def next_slot(cfg, days):
    """'day 9 goes out Tue Dec 22 07:00 local' for the first of `days` (earliest publish first), or
    '' if the tracker can't say. Only for the notification, so it never stops a run."""
    try:
        rows, _ = studio.load_tracker()
        for d in days:
            when = studio.row_publish_at(cfg, studio.find_row(rows, d))
            if when:
                return f"day {d} goes out {when:%a %b %d %H:%M} local"
    except (studio.StudioError, OSError, ValueError, KeyError):
        pass
    return ""


def failure_note(cfg, ahead, days, code, out):
    """What a failed production run tells the owner: why, which of tonight's days are still
    unmade, and the next slot that has no Short yet."""
    try:
        left = [d for d in studio.due_days(cfg, ahead) if d in days]
    except (studio.StudioError, OSError, ValueError, KeyError):
        left = list(days)
    note = f"Claude run failed ({why_failed(code, out)})."
    if left:
        note += f" Not made: day{'s' if len(left) > 1 else ''} {', '.join(map(str, left))}"
        slot = next_slot(cfg, left)
        note += f"; {slot}" if slot else ""
    return note


def night_paths(rows, days):
    """What a night's production writes, as repo paths that exist: the tracker, and for each
    produced day its Short folder, shot folder and project media, plus the shared SFX library
    (new clips and used_in). Never anything else, so another session's work in this checkout
    isn't swept in. Voice and output folders stay out through .gitignore."""
    paths = ["batch-tracker.csv"]
    if days:
        paths.append("media/library/sfx")
    for d in days:
        try:
            folder = (studio.find_row(rows, d).get("short_folder") or "").strip()
        except studio.StudioError:
            continue
        m = re.match(r"short-(\d+)-", folder)
        if m:
            paths += [f"shorts/{folder}", f"remotion/src/shots/short-{m.group(1)}", f"media/projects/{folder}"]
    return [x for x in paths if os.path.exists(os.path.join(ROOT, x))]


def commit_night(r, days):
    """Commit the night's work (push_night sends it to GitHub). The Claude run is told to commit
    its own work, but a run that ends early (a timeout, a crash) mustn't leave a Short uncommitted."""
    rows, _ = studio.load_tracker()
    paths = night_paths(rows, days)
    r.sh(["git", "add", "--", *paths])
    if days:
        # The registry lists every shot folder on disk. Commit it only when no shot is left
        # untracked, so the committed tree never imports a file that isn't in it.
        r.sh(["npm", "run", "gen"], cwd=os.path.join(ROOT, "remotion"), timeout=300)
        loose = subprocess.run(["git", "ls-files", "--others", "--exclude-standard", "--", "remotion/src/shots"],
                               cwd=ROOT, capture_output=True, text=True).stdout.split()
        if loose:
            r.log("Registry left uncommitted: shots not in git yet: " + ", ".join(sorted({x.split("/")[3] for x in loose})))
        else:
            reg = ["remotion/src/registry.gen.tsx", "remotion/src/shots.manifest.json"]
            r.sh(["git", "add", "--", *reg])
            paths += reg
    staged = subprocess.run(["git", "diff", "--cached", "--name-only", "--", *paths],
                            cwd=ROOT, capture_output=True, text=True).stdout.split()
    if not staged:
        r.log("Nothing new to commit.")
        return
    # Name the days only when their work is in the commit: a night whose Claude run failed
    # commits just the tracker's metrics, and its message shouldn't claim the days were made.
    tracker_only = {"batch-tracker.csv", "remotion/src/registry.gen.tsx", "remotion/src/shots.manifest.json"}
    made = days and any(p not in tracker_only for p in staged)
    what = f"days {', '.join(map(str, days))}" if made else "tracker"
    # exactly these files: anything else staged in this checkout stays as it was
    r.sh(["git", "commit", "-m", f"autopilot: {what} after the {dt.date.today()} run", "--", *staged])


def push_night(r, dry=False):
    """Push main to GitHub, so cloud sessions and the backup see last night's work. Sends every
    commit on main that GitHub lacks, the owner's own included. Never forces and never pulls:
    if GitHub has commits this Mac doesn't (a merged pull request), the owner brings them in."""
    branch = subprocess.run(["git", "symbolic-ref", "--short", "-q", "HEAD"],
                            cwd=ROOT, capture_output=True, text=True).stdout.strip()
    if branch != "main":
        msg = f"Not pushed to GitHub: this folder is on {branch or 'no branch'}, not main"
        r.log(msg)
        r.summary.append(msg)
        return
    # No prompt: launchd has no terminal to ask in, so a missing sign-in must fail, not hang.
    code, out = r.sh(["git", "push", *(["--dry-run"] if dry else []), "origin", "refs/heads/main:refs/heads/main"],
                     timeout=PUSH_TIMEOUT_S, env={"GIT_TERMINAL_PROMPT": "0"})
    if code == 0:
        return
    if "fetch first" in out or "non-fast-forward" in out:
        r.summary.append("Not pushed: GitHub has commits this Mac doesn't. Run: git pull --no-rebase")
    else:
        r.summary.append("GitHub push failed; the next run tries again")


def notify(text):
    text = text.replace('"', "'").replace("\\", "/")[:230]
    subprocess.run(["osascript", "-e", f'display notification "{text}" with title "Shorts autopilot"'],
                   capture_output=True)


def run(dry=False, upload_only=False):
    r = Run(dry)
    r.log(f"Autopilot {'DRY RUN ' if dry else ''}{'(upload only) ' if upload_only else ''}"
          f"{dt.datetime.now():%Y-%m-%d %H:%M} local")
    keep = KeepAwake()
    try:
        if not autonomy_on(r):
            return 0
        if dry:
            r.log(f"Internet: {'online' if online() else 'offline'} (a real run waits until it's steady)")
        elif not wait_online(r, keep):
            notify("No internet, so nothing was made or uploaded.")
            return 0
        # The lock comes after the wait, so a waiting run never blocks one that could work. An
        # upload-only run steps aside (production uploads too); production waits its turn.
        lock = take_lock(r, 0 if dry or upload_only else LOCK_WAIT_S)
        if lock is None:
            return 0
        with lock:
            return work(r, keep, dry, upload_only)
    finally:
        keep.stop()
        r.f.close()


def autonomy_on(r):
    if studio.autonomous(studio.load_config()):
        return True
    r.log("Autonomy is off (studio.json autonomy.enabled), so the autopilot does nothing.")
    return False


def work(r, keep, dry, upload_only):
    """Everything a run does once it's online and holds the lock."""
    if not autonomy_on(r):  # the owner may have switched it off during the wait
        return 0
    cfg = studio.load_config()
    warn = studio.signin_warning()
    if warn or not youtube.is_connected():
        msg = warn or "YouTube isn't connected. Run: python3 tools/youtube.py auth"
        r.log("! " + msg)
        r.summary.append(msg)

    days, can_upload = [], True
    if not upload_only:
        # anything already finished goes up first, so a long production night can't delay it
        r.sh([sys.executable, "tools/studio.py", "schedule"] + ([] if dry else ["--go"]))
        ahead = (cfg.get("autonomy") or {}).get("work_ahead_days", 4)
        due = studio.due_days(cfg, ahead)          # earliest publish date first
        days = due[:MAX_PER_NIGHT]
        if len(due) > len(days):
            r.log(f"Due: {', '.join(map(str, due))}; tonight only the first {MAX_PER_NIGHT}, the rest next night.")
        if not days:
            r.log(f"Nothing to produce: no unfinished Short publishes in the next {ahead} days.")
        else:
            r.log(f"Producing days {', '.join(str(d) for d in days)}")
            if dry:
                r.log("$ " + "".join(f"{k}={v} " for k, v in CLAUDE_ENV.items()) + shlex.join(claude_cmd()) + "  < prompt")
                r.log("(dry run: Claude not started)")
            else:
                code, out = produce(r, cfg, days, keep)
                if code == 0:
                    r.summary.append(" | ".join([x for x in out.strip().splitlines() if x.strip()][-len(days) - 1:]))
                else:
                    note = failure_note(cfg, ahead, days, code, out)
                    r.log("! " + note)
                    r.summary.append(note)
                can_upload = wait_online(r, keep)  # an upload must not start on a dying connection

    if can_upload:
        code, out = r.sh([sys.executable, "tools/studio.py", "schedule"] + ([] if dry else ["--go"]))
        done = [x.strip().split("·")[0].replace("DONE", "").strip() for x in out.splitlines() if x.strip().startswith("DONE")]
        failed = [x.strip() for x in out.splitlines() if x.strip().startswith("FAILED")]
        if done:
            r.summary.append("Uploaded " + "; ".join(done))
        if failed:
            r.summary.append("; ".join(failed))
        r.sh([sys.executable, "tools/studio.py", "metrics"] + (["--dry-run"] if dry else []), timeout=300)
    else:
        r.summary.append("No internet for the upload; the next run uploads what's finished")

    if not dry:
        commit_night(r, days)
    if can_upload and (cfg.get("autonomy") or {}).get("push_to_github"):  # opt-in; no connection = next run pushes
        push_night(r, dry)
    r.sh([sys.executable, "tools/studio.py", "status"])
    r.log(f"Log: {os.path.relpath(r.path, ROOT)}")
    if not dry:
        notify(" · ".join(r.summary) or "Run finished; nothing new to report.")
    return 0


# ---------- launchd ----------

def plist_path(label):
    return os.path.join(AGENTS_DIR, f"{label}.plist")


def _plist(label, hour, args):
    os.makedirs(LOG_DIR, exist_ok=True)
    return {
        "Label": label,
        # no caffeinate here: the run holds its own (KeepAwake), and only while it works
        "ProgramArguments": [sys.executable, os.path.join(ROOT, "tools", "autopilot.py"), *args],
        "WorkingDirectory": ROOT,
        "StartCalendarInterval": {"Hour": hour, "Minute": 0},
        # launchd starts with a bare PATH; keep the one that finds claude, node, ffmpeg and python3
        "EnvironmentVariables": {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": "en_US.UTF-8"},
        "StandardOutPath": os.path.join(LOG_DIR, "launchd.out.log"),
        "StandardErrorPath": os.path.join(LOG_DIR, "launchd.err.log"),
    }


def install(hour, upload_hour):
    os.makedirs(AGENTS_DIR, exist_ok=True)
    uid = os.getuid()
    for label, h, args in ((LABEL, hour, ["run"]), (UPLOAD_LABEL, upload_hour, ["run", "--upload-only"])):
        p = plist_path(label)
        subprocess.run(["launchctl", "bootout", f"gui/{uid}/{label}"], capture_output=True)
        with open(p, "wb") as f:
            plistlib.dump(_plist(label, h, args), f)
        res = subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", p], capture_output=True, text=True)
        if res.returncode != 0:
            sys.exit(f"launchctl bootstrap failed for {label}: {res.stderr.strip()}")
        print(f"Installed {label}: daily at {h:02d}:00 local ({' '.join(args)})")
    print("To stop: python3 tools/autopilot.py uninstall, or set studio.json autonomy.enabled to false.")
    return 0


def uninstall():
    uid = os.getuid()
    for label in (LABEL, UPLOAD_LABEL):
        subprocess.run(["launchctl", "bootout", f"gui/{uid}/{label}"], capture_output=True)
        if os.path.exists(plist_path(label)):
            os.remove(plist_path(label))
        print(f"Removed {label}")
    return 0


def status():
    uid = os.getuid()
    cfg = studio.load_config()
    print(f"Autonomy: {'ON' if studio.autonomous(cfg) else 'off'} (studio.json autonomy.enabled)")
    for label in (LABEL, UPLOAD_LABEL):
        loaded = subprocess.run(["launchctl", "print", f"gui/{uid}/{label}"], capture_output=True).returncode == 0
        when = ""
        if os.path.exists(plist_path(label)):
            with open(plist_path(label), "rb") as f:
                pl = plistlib.load(f)
            when = f" daily at {pl['StartCalendarInterval']['Hour']:02d}:00"
        print(f"{label}: {'installed' if loaded else 'not installed'}{when}")
    logs = sorted(f for f in os.listdir(LOG_DIR) if f.endswith(".log") and f[0].isdigit()) if os.path.isdir(LOG_DIR) else []
    if logs:
        print(f"Last run log: logs/autopilot/{logs[-1]}")
        with open(os.path.join(LOG_DIR, logs[-1]), encoding="utf-8") as f:
            print("".join(f.readlines()[-12:]).rstrip())
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="Nightly autopilot")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("run")
    p.add_argument("--dry-run", action="store_true", help="plan only: no Claude run, no upload, no commit, no push")
    p.add_argument("--upload-only", action="store_true", help="skip production; upload and measure")
    p = sub.add_parser("install")
    p.add_argument("--hour", type=int, default=21, help="production + upload run (local hour, default 21)")
    p.add_argument("--upload-hour", type=int, default=5, help="catch-up upload run (local hour, default 5)")
    sub.add_parser("uninstall")
    sub.add_parser("status")
    a = ap.parse_args(argv)
    if a.cmd == "run":
        return run(dry=a.dry_run, upload_only=a.upload_only)
    if a.cmd == "install":
        return install(a.hour, a.upload_hour)
    if a.cmd == "uninstall":
        return uninstall()
    return status()


if __name__ == "__main__":
    sys.exit(main())
