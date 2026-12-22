#!/usr/bin/env python3
"""Check a Short's shot plan (the `shots` list in beats.json) before any visuals are built.

The owner's animation rules (brand.md §5 "Shots", 2026-12-17):
  1. A new picture at least every 5 s. A sign or caption change doesn't count; a camera view, a
     cut or a new subject does.
  2. The picture does what the voice says. When the VO says "fast", "climbs", "freezes" or
     "carries", the shot on screen at that word shows it, and the plan says so in `covers`.
  3. The first new picture comes by 3.5 s (brand.md §5, the owner's rule since 2026-12-17).
     Retention on every Short with a curve held to about 0:04, then fell hard from 4 to 8 s
     while frame 0's picture was still on screen, so the first cut lands before the cliff.

beats.json gets a `shots` list next to `vo`. A shot starts at a VO line (and optionally at a word
in it), or at a fixed second for the loop:

  "shots": [
    {"line": 0, "view": "top", "shows": "the jet straight down, missile track falling behind"},
    {"line": 1, "word": "built", "view": "chase", "move": "cut",
     "shows": "chase view, clouds streaking past at Mach 3", "covers": ["mach"]},
    {"at": 29.6, "view": "top", "move": "glide", "shows": "back to frame 0 for the loop"}
  ]

Anchoring to VO words keeps the plan right when gen_voice.py re-times the lines.

  python3 tools/shot_plan.py shorts/short-27-example            # table + PASS / FIX, exit 1 on FIX
  python3 tools/shot_plan.py shorts/short-27-example --max-gap 4
Stdlib only.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

MAX_GAP_S = 5.0
FIRST_CUT_S = 3.5
VIEWS = {
    # 3D camera views (remotion/src/lib/shots3d.tsx)
    "top", "chase", "side", "front", "close", "wide",
    # 2D pictures that fill the frame
    "map", "diagram", "card", "inset",
}
# Words that describe motion or a visible change. When the VO says one, the picture must show it.
# Exact word forms (lower case, punctuation stripped): no stemming surprises.
ACTION_WORDS = {
    # speed
    "fast", "faster", "fastest", "speed", "speeds", "speeding", "accelerate", "accelerates",
    "accelerated", "accelerating", "mach", "supersonic", "rush", "rushes", "race", "races",
    "outrun", "outran", "outruns", "quick", "quickly", "zoom", "zooms",
    "slow", "slows", "slower", "slowed", "brake", "brakes", "stop", "stops", "stopped",
    # up and down
    "climb", "climbs", "climbed", "climbing", "rise", "rises", "rose", "soar", "soars", "soared",
    "lift", "lifts", "lifted", "takeoff", "launch", "launches", "launched",
    "dive", "dives", "dove", "drop", "drops", "dropped", "fall", "falls", "fell", "descend",
    "descends", "descended", "sink", "sinks", "sank", "land", "lands", "landed", "landing",
    # turning
    "turn", "turns", "turned", "bank", "banks", "banked", "roll", "rolls", "rolled", "spin",
    "spins", "spinning", "spun", "rotate", "rotates", "rotating", "swing", "swings", "flip",
    "flips", "hover", "hovers", "hovering", "glide", "glides", "gliding", "circle", "circles",
    # change of state or shape
    "freeze", "freezes", "froze", "frozen", "melt", "melts", "burn", "burns", "burned",
    "spread", "spreads", "vanish", "vanishes", "vanished", "disappear", "disappears",
    "appear", "appears", "grow", "grows", "grew", "shrink", "shrinks", "shrank", "stretch",
    "stretches", "expand", "expands", "open", "opens", "opened", "fold", "folds", "folded",
    "split", "splits", "break", "breaks", "shake", "shakes",
    # moving things
    "carry", "carries", "carried", "carrying", "load", "loads", "loaded", "chase", "chased",
    "catch", "caught", "escape", "escaped", "pull", "pulls", "push", "pushes", "tow", "tows",
    "fly", "flies", "flew", "cross", "crosses", "crossed",
}
# Often used loosely ("it flew from A to B", "turns out", "break a record"): a note, not a FIX.
# A planner may still list them in `covers`.
SOFT_WORDS = {"fly", "flies", "flew", "open", "turn", "turns", "break", "breaks", "cross", "crossed", "appear", "appears"}


def norm(w: str) -> str:
    return re.sub(r"[^a-z0-9]", "", w.lower())


def line_words(line: dict) -> list[dict]:
    """The line's words with times: the voice's exact times, or an even spread before voicing."""
    if line.get("words"):
        return [{"w": x["w"], "start": float(x["start"]), "end": float(x["end"])} for x in line["words"]]
    toks = line["text"].split()
    a, b = float(line["start"]), float(line["end"])
    step = (b - a) / max(1, len(toks))
    return [{"w": t, "start": a + i * step, "end": a + (i + 1) * step} for i, t in enumerate(toks)]


def tokens(w: str) -> list[str]:
    """'eighty-five' -> ['eightyfive', 'eighty', 'five']; 'take-off' -> ['takeoff', ...]."""
    parts = [norm(p) for p in re.split(r"[-/]", w) if norm(p)]
    whole = norm(w)
    return [whole] + [p for p in parts if p != whole]


class PlanError(Exception):
    pass


def resolve(beats: dict) -> list[dict]:
    """The shots with a start second each, sorted; raises PlanError on a broken anchor."""
    vo = beats.get("vo") or []
    out = []
    for i, s in enumerate(beats.get("shots") or []):
        if "at" in s:
            t = float(s["at"])
        elif "line" in s:
            li = int(s["line"])
            if not 0 <= li < len(vo):
                raise PlanError(f"shot {i}: line {li} doesn't exist (VO has {len(vo)} lines)")
            if s.get("word"):
                want = norm(s["word"])
                hit = next((w for w in line_words(vo[li]) if norm(w["w"]).startswith(want)), None)
                if hit is None:
                    raise PlanError(f"shot {i}: no word starting with {s['word']!r} in VO line {li}: {vo[li]['text']!r}")
                t = hit["start"]
            else:
                # line 0's shot is frame 0's picture, so it starts at 0, before the first word
                t = 0.0 if li == 0 else float(vo[li]["start"])
        else:
            raise PlanError(f"shot {i}: needs `line` (and optionally `word`) or `at` seconds")
        out.append({**s, "_i": i, "_t": t})
    out.sort(key=lambda s: (s["_t"], s["_i"]))
    return out


def check(beats: dict, max_gap: float = MAX_GAP_S, first_cut: float = FIRST_CUT_S) -> tuple[list[str], list[str], list[dict]]:
    """Returns (problems, notes, resolved shots). No problems = PASS."""
    problems: list[str] = []
    notes: list[str] = []
    if not beats.get("shots"):
        return ["no `shots` list in beats.json: plan one shot per picture (brand.md §5 \"Shots\")"], notes, []
    try:
        shots = resolve(beats)
    except PlanError as e:
        return [str(e)], notes, []
    dur = float(beats["format"]["durationSec"])

    for s in shots:
        tag = f"shot {s['_i']} at {s['_t']:.2f} s"
        if s.get("view") not in VIEWS:
            problems.append(f"{tag}: view {s.get('view')!r} isn't one of {', '.join(sorted(VIEWS))}")
        if not str(s.get("shows", "")).strip():
            problems.append(f"{tag}: `shows` is empty: say what the viewer sees")
        if s.get("move", "cut") not in ("cut", "glide"):
            problems.append(f"{tag}: move must be 'cut' or 'glide'")

    if shots[0]["_t"] > 0.05:
        problems.append(f"the first shot starts at {shots[0]['_t']:.2f} s: frame 0 needs a shot (line 0, or at 0)")
    second = next((s for s in shots if s["_t"] > 0.05), None)
    if second is None or second["_t"] > first_cut + 1e-6:
        when = f"comes at {second['_t']:.2f} s" if second else "never comes"
        problems.append(
            f"the first new picture {when}: cut or move off frame 0's picture by {first_cut:g} s, "
            f"before viewers start leaving at about 0:04 (anchor a shot to a word in the hook or at line 1)"
        )
    for a, b in zip(shots, shots[1:]):
        if b["_t"] - a["_t"] < 0.5:
            notes.append(f"shots {a['_i']} and {b['_i']} are only {b['_t'] - a['_t']:.2f} s apart: a viewer can't read a shot that short")
    stops = [s["_t"] for s in shots] + [dur]
    for k in range(len(shots)):
        gap = stops[k + 1] - stops[k]
        if gap > max_gap + 1e-6:
            s = shots[k]
            problems.append(
                f"shot {s['_i']} ({s.get('view')}) holds {gap:.1f} s, from {stops[k]:.2f} to {stops[k + 1]:.2f} s: "
                f"cut or move to a new picture within {max_gap:g} s"
            )

    def shot_at(t: float) -> dict:
        cur = shots[0]
        for s in shots:
            if s["_t"] <= t + 1e-6:
                cur = s
        return cur

    covered_used: dict[int, set[str]] = {s["_i"]: set() for s in shots}
    for li, line in enumerate(beats.get("vo") or []):
        for w in line_words(line):
            hits = [t for t in tokens(w["w"]) if t in ACTION_WORDS]
            if not hits:
                continue
            word = hits[0]
            s = shot_at(w["start"])
            covers = {norm(c) for c in s.get("covers", [])}
            if word in covers:
                covered_used[s["_i"]].add(word)
                continue
            msg = (
                f"VO line {li} says {w['w']!r} at {w['start']:.2f} s, and shot {s['_i']} ({s.get('view')}: "
                f"{s.get('shows', '')!r}) doesn't show it. Make the picture do it, then add {word!r} to that shot's `covers`"
            )
            (notes if word in SOFT_WORDS else problems).append(msg)
    for s in shots:
        stale = {norm(c) for c in s.get("covers", [])} - covered_used[s["_i"]]
        for c in sorted(stale):
            notes.append(f"shot {s['_i']} covers {c!r}, but the VO doesn't say it while that shot is on screen")
    return problems, notes, shots


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("short", help="shorts/<folder> or its beats.json")
    ap.add_argument("--max-gap", type=float, default=MAX_GAP_S, help="longest a shot may hold, seconds (default 5)")
    ap.add_argument("--first-cut", type=float, default=FIRST_CUT_S, help="latest the first new picture may start, seconds (default 3.5)")
    a = ap.parse_args(argv)
    path = a.short if a.short.endswith(".json") else os.path.join(a.short, "beats.json")
    with open(path, encoding="utf-8") as f:
        beats = json.load(f)
    problems, notes, shots = check(beats, a.max_gap, a.first_cut)
    dur = float(beats["format"]["durationSec"])
    stops = [s["_t"] for s in shots] + [dur]
    for k, s in enumerate(shots):
        cov = f"  covers: {', '.join(s['covers'])}" if s.get("covers") else ""
        print(f"{s['_t']:6.2f}s  {stops[k + 1] - s['_t']:4.1f}s  {s.get('move', 'cut'):5}  {s.get('view', '?'):7}  {s.get('shows', '')}{cov}")
    if shots:
        print(f"{len(shots)} shots over {dur:g} s, longest hold {max(stops[k + 1] - stops[k] for k in range(len(shots))):.1f} s")
    for n in notes:
        print("note:", n)
    for p in problems:
        print("FIX:", p)
    print("PASS" if not problems else f"FIX ({len(problems)})")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
