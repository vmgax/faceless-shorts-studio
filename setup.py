#!/usr/bin/env python3
"""
setup.py: first-run setup for your own channel (stdlib only).

  python3 setup.py           # check tools, ask about your channel, save your keys, install Remotion
  python3 setup.py --check   # only report what's ready (never prints a key)

Run it in your own terminal, not through Claude: your keys go straight into .env on this computer.
"""
import argparse
import getpass
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
KEYS = [("ELEVENLABS_API_KEY", "ElevenLabs key (voice and sound; needed)"),
        ("GEMINI_API_KEY", "Gemini key (optional: images, video watch check)"),
        ("FAL_KEY", "fal.ai key (optional: AI video clips)")]


def path(*p):
    return os.path.join(ROOT, *p)


def load_config():
    with open(path("studio.json"), encoding="utf-8") as f:
        return json.load(f)


def write(p, text, mode=None):
    tmp = p + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode or 0o644)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, p)


def read_env():
    env = {}
    if os.path.exists(path(".env")):
        with open(path(".env"), encoding="utf-8") as f:
            for line in f:
                if "=" in line and not line.lstrip().startswith("#"):
                    k, v = line.strip().split("=", 1)
                    env[k.strip()] = v.strip().strip("'\"")
    return env


def save_keys(new):
    """Set keys in .env (created from .env.example), keeping every other line."""
    src = path(".env") if os.path.exists(path(".env")) else path(".env.example")
    with open(src, encoding="utf-8") as f:
        text = f.read()
    for k, v in new.items():
        line = f"{k}={v}"
        text, n = re.subn(rf"(?m)^{k}=.*$", lambda _: line, text)
        if not n:
            text = text.rstrip("\n") + f"\n{line}\n"
    write(path(".env"), text, 0o600)


def valid_timezone(name):
    from zoneinfo import ZoneInfo
    try:
        ZoneInfo(name)
        return True
    except Exception:
        return False


def tool_checks():
    out = [("Python 3.10+", sys.version_info >= (3, 10), "install from python.org")]
    node = shutil.which("node")
    major = 0
    if node:
        m = re.match(r"v(\d+)", subprocess.run([node, "--version"], capture_output=True, text=True).stdout)
        major = int(m.group(1)) if m else 0
    out.append(("Node 18+", major >= 18, "install from nodejs.org"))
    for t in ("npm", "ffmpeg", "ffprobe"):
        out.append((t, bool(shutil.which(t)), "comes with Node" if t == "npm" else "macOS: brew install ffmpeg"))
    out.append(("Claude Code", bool(shutil.which("claude")), "see claude.com/claude-code"))
    return out


def check():
    cfg, env = load_config(), read_env()
    ready = True
    print("Tools")
    for name, ok, fix in tool_checks():
        ready &= ok
        print(f"  {'ok     ' if ok else 'MISSING'}  {name}" + ("" if ok else f": {fix}"))
    channel = bool((cfg.get("channel") or {}).get("niche"))
    installed = os.path.isdir(path("remotion", "node_modules"))
    voice = bool((cfg.get("voice") or {}).get("voice_id"))
    eleven = bool(env.get("ELEVENLABS_API_KEY") or os.environ.get("ELEVENLABS_API_KEY"))
    print("Channel")
    for name, ok, required, fix in [
            ("channel details", channel, True, "python3 setup.py"),
            ("ElevenLabs key", eleven, True, "python3 setup.py"),
            ("voice chosen", voice, False, "python3 setup.py (a default voice is used until then)"),
            ("Remotion installed", installed, True, "cd remotion && npm ci"),
            ("YouTube connected", os.path.exists(path(".secrets", "youtube-token.json")), False,
             "optional, docs/setup-youtube.md")]:
        ready &= ok or not required
        print(f"  {'ok     ' if ok else 'MISSING' if required else 'not yet'}  {name}" + ("" if ok else f": {fix}"))
    return ready


def ask(label, default="", ok=None, hint=""):
    while True:
        v = input(f"{label}{f' [{default}]' if default else ''}: ").strip() or default
        if ok is None or ok(v):
            return v
        print(f"  {hint}")


def list_voices(key):
    """(voices, problem). Listing is free; the key goes only to ElevenLabs."""
    req = urllib.request.Request("https://api.elevenlabs.io/v1/voices", headers={"xi-api-key": key})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return [(v["voice_id"], v["name"]) for v in json.load(r).get("voices", [])], None
    except urllib.error.HTTPError as e:
        return [], ("ElevenLabs refused that key, or it lacks the Voices permission" if e.code in (401, 403)
                    else f"ElevenLabs answered {e.code}")
    except (OSError, ValueError, KeyError):
        return [], "couldn't reach ElevenLabs"


def choose_voice(key, current):
    voices, problem = list_voices(key)
    if problem:
        print(f"  {problem}. You can run setup again later.")
        return current
    for i, (_, name) in enumerate(voices[:30], 1):
        print(f"  {i:2}. {name}")
    v = ask("Voice number, or paste a voice ID (Enter to skip)", current)
    if v.isdigit() and 1 <= int(v) <= len(voices[:30]):
        return voices[int(v) - 1][0]
    return v


def write_identity(ch):
    with open(path("brand.md"), encoding="utf-8") as f:
        text = f.read()
    block = (f"<!-- setup:identity -->\n- **Channel:** {ch['name']}\n- **Niche:** {ch['niche']}\n"
             f"- **Audience:** {ch['audience']}. Spelling, units and reference objects follow the audience.\n"
             "<!-- /setup:identity -->")
    write(path("brand.md"), re.sub(r"<!-- setup:identity -->.*?<!-- /setup:identity -->", lambda _: block, text, flags=re.S))


def setup():
    if not sys.stdin.isatty():
        sys.exit("Run this in your own terminal, so your keys never pass through a chat.")
    print("Let's set up your channel. Press Enter to keep a value in [brackets].\n")
    cfg = load_config()
    ch = cfg.get("channel") or {}
    need = dict(ok=bool, hint="Please type something.")
    ch["name"] = ask("Channel name", ch.get("name", ""), **need)
    ch["niche"] = ask("Niche (e.g. space facts, chess traps)", ch.get("niche", ""), **need)
    ch["audience"] = ask("Audience (e.g. US adults, curious beginners)", ch.get("audience", ""), **need)
    cfg["channel"] = ch
    cfg["timezone"] = ask("Your timezone (e.g. Asia/Manila, America/New_York)", cfg.get("timezone") or "",
                          valid_timezone, "Use a name like Asia/Manila or Europe/London.")
    cfg["publish_time_local"] = ask("Daily publish time, 24-hour", cfg.get("publish_time_local", "07:00"),
                                    lambda v: re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v), "Use HH:MM, e.g. 07:00.")
    print("\nKeys are hidden as you type and saved only in .env on this computer.")
    env, new = read_env(), {}
    for k, label in KEYS:
        v = getpass.getpass(f"{label}{' [saved, Enter to keep]' if env.get(k) else ' [Enter to skip]'}: ").strip()
        if v:
            new[k] = v
    if new or not os.path.exists(path(".env")):
        save_keys(new)
    key = new.get("ELEVENLABS_API_KEY") or env.get("ELEVENLABS_API_KEY")
    if key:
        voice = cfg.setdefault("voice", {})
        voice["voice_id"] = choose_voice(key, voice.get("voice_id", ""))
    write(path("studio.json"), json.dumps(cfg, indent=2, ensure_ascii=False) + "\n")
    write_identity(ch)
    if shutil.which("npm") and not os.path.isdir(path("remotion", "node_modules")):
        if ask("Install Remotion now? (y/n)", "y").lower().startswith("y"):
            subprocess.run(["npm", "ci"], cwd=path("remotion"))
    print()
    ready = check()
    print("\nReady. Run `claude` here, then type /setup-channel." if ready
          else "\nFix what's MISSING above, then run: python3 setup.py --check")


def main():
    ap = argparse.ArgumentParser(description="Set up your own Shorts channel")
    ap.add_argument("--check", action="store_true", help="report what's ready, change nothing")
    if ap.parse_args().check:
        sys.exit(0 if check() else 1)
    try:
        setup()
    except (KeyboardInterrupt, EOFError):
        sys.exit("\nStopped. Run python3 setup.py to start again.")


if __name__ == "__main__":
    main()
