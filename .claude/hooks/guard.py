#!/usr/bin/env python3
"""PreToolUse guard for Claude's Bash and file-edit calls in this repo (wired in .claude/settings.json).

It enforces the owner-only steps from CLAUDE.md, whatever permission mode a session runs in:

  deny  publishing: `studio.py schedule ... --go`, POSTs to the board's /api/schedule,
        `autopilot.py run` without --dry-run, and starting the autopilot's launchd job by hand.
        Uploads happen from the owner's board, their own terminal, or the autopilot job that
        launchd runs on their schedule (autonomous mode), never from a Claude tool call.
  ask   adding or removing the autopilot job (`autopilot.py install|uninstall`, launchctl).
  ask   approving a title/description: `studio.py meta ... --approve`, and /api/approve.
  ask   approving a script: `studio.py script ... --approve` (voice may then spend on that text).
        In autonomous mode `--auto` replaces both; studio.py refuses it unless studio.json turns
        autonomy on and a reviewer's PASS covers the current text or file, so it isn't asked here.
  ask   spending credits beyond the owner's standing budgets (studio.json "budgets"):
          gen_voice.py with --max-spend N (N > 0). Without it the tool bills nothing, or with
            --within-budget only the approved script inside the Short's budget (tools/budget.py
            enforces that), so those runs go through untouched.
          gen_sfx.py / gen_music.py (ElevenLabs), unless --dry-run, --renorm (no API) or
            gen_sfx's --within-budget (the tool enforces the Short's budget; --force still asks).
          gen_clip.py / bakeoff_clip.py / gen_image.py (fal, Gemini), unless --dry-run.
  ask   changing what those rules rest on: the budgets (studio.json), a Short's spend.json or
        script-approval.json, this guard, or .claude/settings*.json. That covers the Edit /
        Write / MultiEdit / NotebookEdit tools and Bash commands that write, move or delete them.

"ask" shows the owner a permission prompt. In a run with nobody to answer (claude -p), it is
denied. Everything else gets no decision here and goes through the normal permission rules.

This guards against mistakes, not against a determined adversary: it reads the command text,
so a deliberately disguised command can get past it.

Pipe-test:
  echo '{"tool_name":"Bash","tool_input":{"command":"python3 tools/studio.py schedule --go"}}' \
    | python3 .claude/hooks/guard.py
"""
import json
import re
import sys

TOOLS = ("studio", "gen_voice", "gen_sfx", "gen_music", "gen_clip", "bakeoff_clip", "gen_image", "autopilot")
AUTOPILOT_LABEL = "com.faceless-shorts-studio.autopilot"  # the launchd job tools/autopilot.py installs
# A tool counts as RUN when a Python launcher comes before it in the same command (python3,
# /opt/.../python3.12 -u, uv run, bash -c "python3 ..."), or when its path starts the command
# (./tools/gen_sfx.py, or a quoted absolute path, which in this repo contains spaces).
RUN = re.compile(
    r"(?:\b(?:python[0-9.]*|uv\s+run)\b.*?"
    r"|^\s*(?:\w+=\S*\s+)*(?:'[^']*/|\"[^\"]*/|\S*/)?)"
    r"\b(" + "|".join(TOOLS) + r")\.py\b(.*)", re.S)
HTTP = re.compile(r"\b(?:curl|wget|http|https|urllib|requests|fetch)\b")

# Files the owner's rules rest on. Reading them is fine; changing them asks.
PROTECTED = re.compile(r"(?:^|[\s'\"/=(])(studio\.json|spend\.json|script-approval\.json"
                       r"|\.claude/hooks/guard\.py|\.claude/settings(?:\.local)?\.json)(?=$|[\s'\";|&)<>,])")
WRITES = re.compile(r"\b(?:rm|mv|cp|tee|truncate|dd|unlink|ln|install)\b"
                    r"|\b(?:sed|perl)\b[^\n]*\s-i"
                    r"|\bgit\s+(?:checkout|restore|reset|stash|rm|mv)\b"
                    r"|\bopen\([^)]*,\s*['\"][wa+]")
REDIRECT = re.compile(r">{1,2}\s*['\"]?[^\s'\";|&]*(?:studio\.json|spend\.json|script-approval\.json"
                      r"|guard\.py|settings(?:\.local)?\.json)")
EDIT_TOOLS = ("Edit", "Write", "MultiEdit", "NotebookEdit")

OWNER_PUBLISHES = ("Uploads never run from a Claude tool call (CLAUDE.md). Don't retry it another way. "
                   "In autonomous mode the autopilot's launchd job uploads approved finals on its own "
                   "schedule; leave the row at 'final' with its metadata approved (--auto) and move on. "
                   "Otherwise the owner clicks Schedule on the board (python3 tools/studio.py serve) or "
                   "runs `python3 tools/studio.py schedule --go` in their own terminal. A dry run without "
                   "--go is fine.")
OWNER_APPROVES = ("Only the owner approves a Short's title and description. Allow this only if "
                  "you told Claude in chat to approve this day.")
OWNER_APPROVES_SCRIPT = ("Only the owner approves a script. Approving lets the voice tool spend this "
                         "Short's standing budget on exactly this text. Allow this only if you told "
                         "Claude in chat to approve this day's script.")
OWNER_RULES = ("holds what the owner's gates rest on (spend budgets, a Short's spend log or script "
               "approval, this guard, or Claude's settings). Allow this only if you asked for this change.")


def protected_edit(path):
    """For the file-edit tools: the protected file this path is, or None."""
    m = PROTECTED.search(" " + str(path or "").replace("\\", "/"))
    return m.group(1) if m else None


def segments(cmd):
    """Split a command line on shell control operators, so a flag in one command can't count
    for another. Quoted text isn't parsed, which only ever makes a segment larger."""
    return [s for s in re.split(r"&&|\|\||[;|\n]", cmd) if s.strip()]


def check(cmd):
    """Return ("deny" | "ask" | None, reason)."""
    decision, reasons = None, []
    rank = {None: 0, "ask": 1, "deny": 2}

    def flag(d, why):
        nonlocal decision
        if rank[d] > rank[decision]:
            decision = d
        reasons.append(why)

    # argparse accepts any unambiguous prefix of a long flag (--g for --go), so match prefixes.
    def has(words, prefix):
        return any(w.startswith(prefix) for w in words)

    for seg in segments(cmd):
        if HTTP.search(seg) and "/api/schedule" in seg:
            flag("deny", "This calls the board's /api/schedule endpoint. " + OWNER_PUBLISHES)
        if HTTP.search(seg) and "/api/approve" in seg:
            flag("ask", "This calls the board's /api/approve endpoint. " + OWNER_APPROVES)
        p = PROTECTED.search(seg)
        if p and (WRITES.search(seg) or REDIRECT.search(seg)):
            flag("ask", f"This command may change {p.group(1)}, which " + OWNER_RULES)
        if re.search(r"\blaunchctl\b", seg) and AUTOPILOT_LABEL in seg:
            if re.search(r"\b(?:kickstart|start)\b", seg):
                flag("deny", "Starting the autopilot job by hand uploads Shorts to YouTube. " + OWNER_PUBLISHES)
            elif re.search(r"\b(?:bootstrap|bootout|load|unload|enable|disable)\b", seg):
                flag("ask", "This adds, removes or switches the nightly autopilot job. Allow it only if "
                            "you asked for this.")

        m = RUN.search(seg)
        if not m:
            continue
        tool, rest = m.group(1), m.group(2)
        words = re.findall(r"[^\s'\"]+", rest)
        dry = "--dry-run" in words  # only the full spelling counts as safe

        if tool == "studio":
            sub = next((w for w in words if not w.startswith("-")), "")
            # --approve is the owner's; --auto (autonomous mode) is checked by studio.py itself:
            # it needs studio.json autonomy.enabled plus a reviewer PASS for the current text/file.
            if sub == "schedule" and has(words, "--g"):
                flag("deny", "`studio.py schedule --go` uploads Shorts to YouTube. " + OWNER_PUBLISHES)
            elif sub == "meta" and has(words, "--ap"):
                flag("ask", "`studio.py meta --approve` marks a title and description ready to "
                            "publish. " + OWNER_APPROVES)
            elif sub == "script" and has(words, "--ap"):
                flag("ask", "`studio.py script --approve` approves a script. " + OWNER_APPROVES_SCRIPT)
        elif tool == "autopilot":
            sub = next((w for w in words if not w.startswith("-")), "")
            if sub in ("install", "uninstall"):
                flag("ask", f"`autopilot.py {sub}` {'adds' if sub == 'install' else 'removes'} the nightly "
                            "job that produces Shorts and uploads them to YouTube. Allow it only if you "
                            "asked for this.")
            elif sub == "run" and not dry:
                flag("deny", "`autopilot.py run` uploads Shorts to YouTube; launchd runs it, not Claude. "
                             + OWNER_PUBLISHES)
        elif tool == "gen_voice":
            n = re.search(r"--max-s[a-z-]*(?:=|\s+)['\"]?(\d+)", rest)
            if n and int(n.group(1)) > 0 and not dry and "chatterbox" not in rest:
                flag("ask", f"This voice run may bill up to {n.group(1)} ElevenLabs characters "
                            "(uncached lines only). Allow it only if you OK'd this spend.")
        elif tool in ("gen_sfx", "gen_music"):
            budgeted = tool == "gen_sfx" and "--within-budget" in words and "--force" not in words
            if not dry and "--renorm" not in words and not budgeted:  # --renorm only rebalances clips
                kind = "sound effects" if tool == "gen_sfx" else "music"
                flag("ask", f"`{tool}.py` generates {kind} with the ElevenLabs API and spends "
                            "credits for every missing clip. Allow it only if you OK'd new clips.")
        elif tool in ("gen_clip", "bakeoff_clip", "gen_image"):
            if not dry:
                flag("ask", f"`{tool}.py` calls a paid image/video API (fal or Gemini). "
                            "Allow it only if you OK'd this spend.")
    return decision, " ".join(reasons)


def emit(decision, reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": decision,
        "permissionDecisionReason": "Repo guard (.claude/hooks/guard.py): " + reason}}))


def main():
    raw = sys.stdin.read()
    try:
        data = json.loads(raw)
        name, ti = data.get("tool_name"), data.get("tool_input") or {}
        if name in EDIT_TOOLS:
            hit = protected_edit(ti.get("file_path") or ti.get("notebook_path"))
            decision, reason = ("ask", f"This edits {hit}, which " + OWNER_RULES) if hit else (None, "")
        elif name == "Bash":
            decision, reason = check(str(ti.get("command", "")))
        else:
            return
    except Exception as e:  # fail closed, but only for commands that touch what we guard
        if re.search(r"studio\.py|/api/(?:schedule|approve)|--max-spend|spend\.json|script-approval|"
                     r"studio\.json|guard\.py|settings|" + "|".join(TOOLS[2:]), raw):
            emit("ask", f"the guard hit an error ({e.__class__.__name__}), so check this command "
                        "yourself before allowing it.")
        return
    if decision:
        emit(decision, reason)


if __name__ == "__main__":
    main()
