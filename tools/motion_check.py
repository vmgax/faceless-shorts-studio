#!/usr/bin/env python3
"""Check a finished Short's mp4 for still pictures and jerks, measured from its pixels.

Frame QA reads sampled stills, so it can't see what happens between them. This reads every
frame, with ffmpeg alone (no API, nothing spent):

  1. Stills. brand.md §5: "every held shot drifts a little, so no shot is ever a still." A
     stretch where the picture changes less than STILL_LEVEL over every half second, for
     STILL_MIN_S or longer, is a still.
  2. Unplanned jumps. A one-frame jump (a hard cut, or something snapping to a new place) with
     no planned shot (beats.json `shots`) within CUT_TOL_S of it. brand.md §5: "no snaps".
  3. Stalls. One to three frames that repeat the frame before them in the middle of motion: a
     hitch the eye catches as a stutter.
  4. Planned shots the render doesn't show. A planned cut or glide with no change near its time.
     A planned cut that arrives as a smooth move instead is a note, not a problem.

Only the picture area is measured: below the top safe area (the progress bar moves every
frame) and above the captions (they change on every word), clear of the side margins. Signs
inside that area still count, so a sign animating over a frozen scene reads as motion; frame
QA's "a new picture every 5 s" check (5d) still covers that case.

Calibrated 2026-12-19 on the 16 finished renders in shorts/*/output/. The realistic Shorts'
longest still was 0.9 s; the older diagram Shorts with known holds (13, 14, 22) had 2.5-3.2 s.
Every one-frame jump in the four Shorts with a shot plan sat on a planned shot (most about 2
frames before it), and no render had a stall.

  python3 tools/motion_check.py shorts/short-N-topic/output/short-N-sfx.mp4
  python3 tools/motion_check.py <mp4> --short shorts/<folder>    # when the mp4 isn't in its folder
  python3 tools/motion_check.py <mp4> --json                     # the result as JSON
Exit 0 = PASS, 1 = FIX, 2 = couldn't check (no video, ffmpeg failed). Stdlib + ffmpeg.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shot_plan  # noqa: E402

# The picture area at 1080x1920 (scaled for other sizes): x 60-920, y 150-1240.
ROI = {"x": 60, "y": 150, "w": 860, "h": 1090, "W": 1080, "H": 1920}
SAMPLE = (215, 272)       # the area is shrunk to this before measuring (quarter size)
# Mean absolute change of a pixel's grey level, 0-255, over the measured area.
LAG_S = 0.5               # stills compare each frame with the one half a second earlier
STILL_LEVEL = 1.0         # under this over 0.5 s, the picture isn't moving
STILL_MIN_S = 1.5         # a still this long or longer is a problem
JUMP_MIN = 2.0            # a one-frame change at least this big...
JUMP_RATIO = 4.0          # ...and this many times both neighbours' change is a jump
JUMP_FLOOR = 0.3          # neighbours quieter than this count as this (no divide-by-still)
PLANNED_CUT_RATIO = 3.0   # a planned cut is found if a change this many times its neighbours lands near it
CUT_TOL_S = 0.35          # how far a cut may sit from its planned time
STALL_MAX = 0.15          # a frame changing less than this repeats the one before (encoder noise)
STALL_MOVING = 0.5        # ...and it's a stall only if the frames on both sides move at least this much
STALL_SIDE_RATIO = 3.0    # ...by similar amounts: a hold that ends on a cut isn't a hitch
STALL_MAX_FRAMES = 3      # longer than this is a hold, not a hitch (stills catch long ones)
GLIDE_WIN_S = 0.85        # a planned glide needs movement within this of its time
GLIDE_MIN = 3.0           # the biggest one-frame change in that window must reach this


class CheckError(Exception):
    pass


def probe(mp4: str) -> tuple[float, float]:
    """(fps, duration in seconds) of the first video stream."""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
             "stream=r_frame_rate:format=duration", "-of", "json", mp4],
            capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError) as e:
        raise CheckError(f"ffprobe couldn't read {mp4}: {getattr(e, 'stderr', '') or e}")
    info = json.loads(out)
    if not info.get("streams"):
        raise CheckError(f"{mp4} has no video stream")
    num, _, den = info["streams"][0]["r_frame_rate"].partition("/")
    fps = float(num) / float(den or 1)
    return fps, float(info.get("format", {}).get("duration") or 0)


def parse_metadata(text: str) -> list[tuple[float, float]]:
    """(pts_time, YAVG) pairs from ffmpeg's metadata=print output."""
    out: list[tuple[float, float]] = []
    t = None
    for line in text.splitlines():
        m = re.match(r"frame:\d+\s+pts:-?\d+\s+pts_time:(-?[0-9.eE+-]+)", line)
        if m:
            t = float(m.group(1))
            continue
        m = re.search(r"lavfi\.signalstats\.YAVG=([0-9.eE+-]+)", line)
        if m and t is not None:
            out.append((t, float(m.group(1))))
            t = None
    return out


def measure(mp4: str) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
    """Two series over the picture area: each frame's change from the frame before it, and from
    the frame LAG_S earlier. Times are the later frame's."""
    r = ROI
    crop = (f"crop=w=iw*{r['w']}/{r['W']}:h=ih*{r['h']}/{r['H']}:"
            f"x=iw*{r['x']}/{r['W']}:y=ih*{r['y']}/{r['H']}")
    stats = "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file={}"
    graph = (f"[0:v]{crop},scale={SAMPLE[0]}:{SAMPLE[1]},format=gray,split=3[a][b][c];"
             f"[a]tblend=all_mode=difference,{stats.format('d1.txt')}[o1];"
             f"[c]setpts=PTS+{LAG_S}/TB[d];"
             f"[b][d]blend=all_mode=difference:shortest=1,{stats.format('lag.txt')}[o2]")
    mp4 = os.path.abspath(mp4)
    with tempfile.TemporaryDirectory(prefix="motion_check-") as tmp:
        # file= paths are relative to tmp, so nothing in the filter graph needs escaping
        p = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", mp4, "-an", "-filter_complex", graph,
                            "-map", "[o1]", "-f", "null", "-", "-map", "[o2]", "-f", "null", "-"],
                           cwd=tmp, capture_output=True, text=True)
        if p.returncode != 0:
            raise CheckError(f"ffmpeg failed on {mp4}: {p.stderr.strip()[-400:]}")
        with open(os.path.join(tmp, "d1.txt")) as f:
            d1 = parse_metadata(f.read())
        with open(os.path.join(tmp, "lag.txt")) as f:
            lag = parse_metadata(f.read())
    # before LAG_S there is no frame half a second earlier to compare with
    lag = [(t, v) for t, v in lag if t >= LAG_S - 1e-6]
    if len(d1) < 3:
        raise CheckError(f"{mp4} is too short to check ({len(d1) + 1} frames)")
    return d1, lag


def find_stills(lag: list[tuple[float, float]], fps: float) -> list[dict]:
    """Stretches where every half-second change stays under STILL_LEVEL, longest first. Each
    sample looks back LAG_S, so a run of samples from a to b means the picture held from a - LAG_S
    to b. Runs that overlap (one brief flicker inside a long hold) merge into one still."""
    spans, start = [], None
    for k, (_, v) in enumerate(lag + [(0.0, float("inf"))]):
        if v < STILL_LEVEL:
            if start is None:
                start = k
        elif start is not None:
            a, b = lag[start][0] - LAG_S, lag[k - 1][0]
            if spans and a <= spans[-1][1] + 1.5 / fps:
                spans[-1][1] = b
            else:
                spans.append([a, b])
            start = None
    runs = [{"start": round(a, 2), "end": round(b, 2), "seconds": round(b - a, 2)} for a, b in spans]
    return sorted(runs, key=lambda r: -r["seconds"])


def find_jumps(d1: list[tuple[float, float]], ratio: float = JUMP_RATIO) -> list[dict]:
    """One-frame changes that stand out from both neighbours."""
    out = []
    for i in range(1, len(d1) - 1):
        t, v = d1[i]
        nb = max(d1[i - 1][1], d1[i + 1][1])
        if v >= JUMP_MIN and v >= ratio * max(nb, JUMP_FLOOR):
            out.append({"t": round(t, 3), "change": round(v, 2), "neighbours": round(nb, 2)})
    return out


def find_stalls(d1: list[tuple[float, float]]) -> list[dict]:
    """Runs of 1-STALL_MAX_FRAMES repeated frames inside one continuing move: similar motion on
    both sides. Calibration: on the 16 renders, a 2-3 frame hold followed by a planned cut was the
    only near miss, and the side-ratio rule is what tells it apart."""
    out, i, n = [], 1, len(d1)
    while i < n - 1:
        if d1[i][1] < STALL_MAX:
            j = i
            while j + 1 < n and d1[j + 1][1] < STALL_MAX:
                j += 1
            if j - i + 1 <= STALL_MAX_FRAMES and j + 1 < n:
                before, after = d1[i - 1][1], d1[j + 1][1]
                lo, hi = min(before, after), max(before, after)
                if lo >= STALL_MOVING and hi <= STALL_SIDE_RATIO * lo:
                    out.append({"t": round(d1[i][0], 3), "frames": j - i + 1})
            i = j + 1
        else:
            i += 1
    return out


def load_plan(short: str | None) -> tuple[list[dict] | None, str]:
    """The resolved shot plan, or (None, why not)."""
    if not short:
        return None, "no shorts/<folder> given or found, so jumps can't be checked against a plan"
    path = short if short.endswith(".json") else os.path.join(short, "beats.json")
    path = os.path.relpath(path) if os.path.isabs(path) else path
    if not os.path.exists(path):
        return None, f"no {path}, so jumps can't be checked against a plan"
    with open(path, encoding="utf-8") as f:
        beats = json.load(f)
    if not beats.get("shots"):
        return None, f"{path} has no `shots` plan, so jumps can't be checked against one"
    try:
        return shot_plan.resolve(beats), path
    except shot_plan.PlanError as e:
        return None, f"the shot plan in {path} doesn't resolve ({e}), so jumps can't be checked against it"


def analyze(d1: list[tuple[float, float]], lag: list[tuple[float, float]], fps: float,
            plan: list[dict] | None, still_min: float = STILL_MIN_S) -> dict:
    """Problems, notes and the measurements. No problems = PASS."""
    problems: list[str] = []
    notes: list[str] = []
    f = lambda t: f"f{round(t * fps)}"  # noqa: E731  (frame-qa names frames this way)

    stills = find_stills(lag, fps)
    for s in stills:
        if s["seconds"] >= still_min:
            problems.append(
                f"{f(s['start'])}-{f(s['end'])} · the picture is still from {s['start']:.2f} to {s['end']:.2f} s "
                f"({s['seconds']:.1f} s) · push, pull or drift the camera through the hold (brand.md §5: no shot is ever a still)")

    jumps = find_jumps(d1)
    planned = [s for s in (plan or []) if s["_t"] > 0.05]
    for j in jumps:
        near = min(planned, key=lambda s: abs(s["_t"] - j["t"]), default=None)
        j["planned_shot"] = near["_i"] if near and abs(near["_t"] - j["t"]) <= CUT_TOL_S else None
        if plan is not None and j["planned_shot"] is None:
            problems.append(
                f"{f(j['t'])} · a one-frame jump at {j['t']:.2f} s (change {j['change']:.1f} vs {j['neighbours']:.1f} around it) "
                f"with no planned shot within {CUT_TOL_S:g} s · something cuts or snaps: ease it, or add the cut to the plan")
    if plan is None and jumps:
        notes.append("one-frame jumps (cuts or snaps) at " + ", ".join(f"{j['t']:.2f} s" for j in jumps))

    stalls = find_stalls(d1)
    for s in stalls:
        n = s["frames"]
        problems.append(
            f"{f(s['t'])} · the picture stops for {n} frame{'s' if n > 1 else ''} at {s['t']:.2f} s in the middle of a move "
            f"(a hitch) · look for a repeated or held value in that shot's animation")

    shots_found = []
    if plan is not None:
        cut_hits = find_jumps(d1, PLANNED_CUT_RATIO)
        for s in planned:
            t, move = s["_t"], s.get("move", "cut")
            tag = f"shot {s['_i']} ({s.get('view', '?')}: {s.get('shows', '')!r})"
            cut = next((j for j in cut_hits if abs(j["t"] - t) <= CUT_TOL_S), None)
            window = [v for (u, v) in d1 if t - GLIDE_WIN_S <= u <= t + GLIDE_WIN_S]
            moving = max(window, default=0.0)
            found = "cut" if cut else ("move" if moving >= GLIDE_MIN else None)
            shots_found.append({"shot": s["_i"], "t": round(t, 3), "move": move, "found": found,
                                "at": cut["t"] if cut else None})
            if found is None:
                problems.append(
                    f"{f(t)} · {tag} is planned to {move} in at {t:.2f} s, and the picture barely changes there "
                    f"(largest one-frame change within {GLIDE_WIN_S:g} s: {moving:.1f}) · build the shot, or fix the plan")
            elif move == "cut" and found == "move":
                notes.append(f"{tag} is planned as a cut at {t:.2f} s, and the render moves smoothly there instead")

    return {"problems": problems, "notes": notes, "stills": stills, "jumps": jumps, "stalls": stalls,
            "shots": shots_found, "verdict": "PASS" if not problems else "FIX"}


def guess_short(mp4: str) -> str | None:
    """shorts/<folder>/output/x.mp4 -> shorts/<folder>."""
    folder = os.path.dirname(os.path.dirname(os.path.abspath(mp4)))
    return folder if os.path.exists(os.path.join(folder, "beats.json")) else None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("mp4", help="the finished Short (or any render of it)")
    ap.add_argument("--short", help="shorts/<folder> or its beats.json, for the shot plan (default: the mp4's folder)")
    ap.add_argument("--max-still", type=float, default=STILL_MIN_S, help=f"longest still allowed, seconds (default {STILL_MIN_S:g})")
    ap.add_argument("--json", action="store_true", help="print the result as JSON")
    a = ap.parse_args(argv)
    try:
        fps, dur = probe(a.mp4)
        d1, lag = measure(a.mp4)
    except CheckError as e:
        print(f"motion check couldn't run: {e}", file=sys.stderr)
        return 2
    plan, plan_src = load_plan(a.short or guess_short(a.mp4))
    res = analyze(d1, lag, fps, plan, a.max_still)
    res.update({"file": a.mp4, "fps": fps, "duration_s": round(dur, 2), "frames": len(d1) + 1,
                "plan": plan_src if plan is not None else None})
    if plan is None:
        res["notes"].insert(0, plan_src)
    if a.json:
        print(json.dumps(res, indent=2))
        return 0 if res["verdict"] == "PASS" else 1

    print(f"motion check · {os.path.basename(a.mp4)} · {dur:.1f} s at {fps:g} fps · "
          f"picture area only (captions and progress bar left out)")
    if plan is not None:
        n_found = sum(1 for s in res["shots"] if s["found"])
        print(f"plan: {len(res['shots'])} shot changes in {plan_src} · {n_found} found in the render")
    top = res["stills"][0] if res["stills"] else None
    print(f"longest still: {top['seconds']:.1f} s from {top['start']:.2f} s" if top else "longest still: none",
          f"(limit {a.max_still:g} s)")
    unplanned = sum(1 for j in res["jumps"] if j.get("planned_shot") is None)
    print(f"one-frame jumps: {len(res['jumps'])}" + (f", {unplanned} not on a planned shot" if plan is not None else "")
          + f" · stalls: {len(res['stalls'])}")
    for n in res["notes"]:
        print("note:", n)
    for p in res["problems"]:
        print("FIX:", p)
    print("PASS" if not res["problems"] else f"FIX ({len(res['problems'])})")
    return 0 if not res["problems"] else 1


if __name__ == "__main__":
    sys.exit(main())
