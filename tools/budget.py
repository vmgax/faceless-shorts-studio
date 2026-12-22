#!/usr/bin/env python3
"""
budget.py — the owner's standing spend budgets per Short, each Short's spend ledger, and the
script approval that voice spending depends on (stdlib only; used by gen_voice.py, gen_sfx.py
and studio.py).

The owner set the budgets in studio.json "budgets" (default: 650 voice characters and 150
SFX credits per Short). Inside them the pipeline may spend without asking. A run that would go
over stops before any API call; only the owner can OK more (gen_voice.py --max-spend N, or the
guard's prompt for a gen_sfx.py run without --within-budget).

  shorts/<folder>/spend.json            what this Short has spent, entry by entry (committed)
  shorts/<folder>/script-approval.json  the owner's OK of the VO text (studio.py script DAY --approve)

Voice spending inside the budget also needs the CURRENT VO text to be the text the owner
approved. Change one word and the approval stops matching, so the change goes back to them.
"""
import datetime as dt
import hashlib
import json
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(ROOT, "studio.json")
LEDGER = "spend.json"
APPROVAL = "script-approval.json"
# No budget set means nothing is pre-approved: --within-budget then refuses every paid call.
DEFAULTS = {"voice_chars_per_short": 0, "sfx_credits_per_short": 0, "sfx_credits_per_second": 20}
KINDS = {"voice_chars": "voice_chars_per_short", "sfx_credits": "sfx_credits_per_short"}
UNITS = {"voice_chars": "ElevenLabs voice characters", "sfx_credits": "ElevenLabs SFX credits"}


class BudgetError(Exception):
    pass


def _now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def _write(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def load_budgets(config=None):
    b = dict(DEFAULTS)
    path = config or CONFIG
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            b.update({k: v for k, v in (json.load(f).get("budgets") or {}).items() if not k.startswith("_")})
    return b


# ---------- the ledger ----------

def load_ledger(short_dir):
    p = os.path.join(short_dir, LEDGER)
    if not os.path.exists(p):
        return {"entries": []}
    with open(p, encoding="utf-8") as f:
        led = json.load(f)
    led.setdefault("entries", [])
    return led


def spent(short_dir, kind):
    return sum(int(e["amount"]) for e in load_ledger(short_dir)["entries"] if e["kind"] == kind)


def remaining(short_dir, kind, budgets):
    return int(budgets[KINDS[kind]]) - spent(short_dir, kind)


def record(short_dir, kind, amount, what, by):
    """Append one billed item. Called right after each successful paid API call."""
    if kind not in KINDS:
        raise ValueError(kind)
    led = load_ledger(short_dir)
    led["entries"].append({"at": _now(), "kind": kind, "amount": int(amount), "what": what, "by": by})
    led["totals"] = {k: sum(int(e["amount"]) for e in led["entries"] if e["kind"] == k) for k in KINDS}
    _write(os.path.join(short_dir, LEDGER), led)


def sfx_credits(duration_s, budgets):
    """Estimated credits for one generated clip: whole seconds (rounded up) x the observed rate."""
    return math.ceil(float(duration_s)) * int(budgets["sfx_credits_per_second"])


# ---------- script approval ----------

def vo_hash(beats):
    """Fingerprint of what the viewer hears and reads: each line's caption text and TTS text.
    Timings and word maps are left out, so re-timing a line never needs a new approval."""
    h = hashlib.sha256()
    for line in beats.get("vo") or []:
        text = line.get("text", "")
        h.update((text + "\x1f" + line.get("tts", text) + "\x1e").encode("utf-8"))
    return h.hexdigest()[:16]


def load_approval(short_dir):
    p = os.path.join(short_dir, APPROVAL)
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def approve_script(short_dir, beats, by="owner"):
    """Record approval of the current VO text. `by` is "owner" (studio.py script DAY --approve) or
    an automated approval in autonomous mode (studio.py script DAY --auto, after a fact-check PASS)."""
    if not beats.get("vo"):
        raise BudgetError("This beats.json has no VO lines to approve.")
    obj = {"approved_at": _now(), "by": by, "vo_hash": vo_hash(beats),
           "lines": [line.get("text", "") for line in beats["vo"]],
           "note": "Approval of this VO text. Voice runs on the standing budget need the current VO "
                   "to match vo_hash."}
    _write(os.path.join(short_dir, APPROVAL), obj)
    return obj


def approval_state(short_dir, beats):
    """'approved', 'changed' (approved, but the VO text has changed since) or 'none'."""
    a = load_approval(short_dir)
    if not a:
        return "none"
    return "approved" if a.get("vo_hash") == vo_hash(beats) else "changed"


# ---------- the decision ----------

def authorize(short_dir, kind, amount, *, max_spend=None, within_budget=False, beats=None, budgets=None):
    """May this run bill `amount` (characters or credits) for the Short in short_dir?

    Returns the label to record against each billed item, or None when there is nothing to bill.
    Raises BudgetError with what to do next. The owner's explicit --max-spend wins; otherwise
    --within-budget draws on the standing budget, and voice also needs the approved script.
    """
    if amount <= 0:
        return None
    unit = UNITS[kind]
    if max_spend is not None:
        if amount <= max_spend:
            return f"owner OK (--max-spend {max_spend})"
        raise BudgetError(f"Stopped before billing: this run needs ~{amount} {unit}, over --max-spend "
                          f"{max_spend}. Get the owner's OK, then re-run with --max-spend {amount}.")
    if not within_budget:
        raise BudgetError(f"Stopped before billing: this run needs ~{amount} {unit}. Use this Short's "
                          f"standing budget with --within-budget, or get the owner's OK and re-run with "
                          f"--max-spend {amount}.")
    budgets = budgets or load_budgets()
    if kind == "voice_chars":
        state = approval_state(short_dir, beats or {})
        if state != "approved":
            why = ("the VO text has changed since the owner approved it" if state == "changed"
                   else "the owner hasn't approved this script yet")
            raise BudgetError(f"Stopped before billing: {why}. Show them the VO lines "
                              f"(python3 tools/studio.py script DAY) and, once they OK it in chat, run "
                              f"python3 tools/studio.py script DAY --approve.")
    cap = int(budgets[KINDS[kind]])
    left = cap - spent(short_dir, kind)
    if amount > left:
        raise BudgetError(f"Stopped before billing: this run needs ~{amount} {unit}, but this Short has "
                          f"{max(left, 0)} of its {cap} left (studio.json budgets; spent so far in "
                          f"{os.path.join(os.path.basename(short_dir), LEDGER)}). Ask the owner. With their "
                          f"OK in chat, re-run with --max-spend {amount}.")
    return f"standing budget ({cap} per Short)"
