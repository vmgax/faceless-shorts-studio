#!/usr/bin/env python3
"""
mix_sfx.py — audition mixer for the SFX pass (step 4 of the AI Video Editor).

Reads a per-video sfx-plan.json (the audited source of truth: one event per cue, times
on the MASTER timeline) + the shared library catalog + a composited preview, and renders
an SFX-mixed preview: each clip is delayed to its cue time, gained per the plan, summed
into an SFX bus, optionally ducked under the voice (sidechain), and mixed over the master
audio. Video is copied through untouched.

This is the AUDITION mixer — get the cues right with the user here. Final polished
mix / ducking / loudness normalization is /assemble's job later.

Usage:
  python tools/mix_sfx.py [video-1/work/sfx-plan.json]
  python tools/mix_sfx.py plan.json --print         # show the resolved cue sheet, no render
  python tools/mix_sfx.py plan.json --no-optional    # drop events marked "optional": true
  python tools/mix_sfx.py plan.json --no-duck --end 60 --out path.mp4

ffmpeg/ffprobe on PATH. The preview + all referenced clips must exist.
"""
import json
import os
import subprocess
import sys

# Windows consoles default to cp1252 — force UTF-8 so unicode cue text (✓, →) prints
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def rp(p):
    """Engine/LIBRARY paths (catalog, clips) resolve relative to ROOT (=core/)."""
    return p if os.path.isabs(p) else os.path.join(ROOT, p)


def proj(p):
    """PROJECT-data paths (plan, preview, output) resolve relative to CWD — the type workspace
    you run from (longs/), where video-N lives — NOT ROOT (=core/, the shared engine)."""
    return p if os.path.isabs(p) else os.path.abspath(p)


def show(p):
    """relpath for display, but tolerate paths on a different drive (Windows)."""
    try:
        return os.path.relpath(p, ROOT)
    except ValueError:
        return p


def run(cmd):
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if r.returncode != 0:
        sys.stderr.write("\nFFMPEG FAILED:\n  " + " ".join(cmd) + "\n" + r.stdout[-4000:] + "\n")
        raise SystemExit(1)
    return r.stdout


def main():
    args = sys.argv[1:]
    flags = {"print": "--print" in args, "no_optional": "--no-optional" in args}
    duck_override = None
    if "--no-duck" in args:
        duck_override = False
    if "--duck" in args:
        duck_override = True
    end_override = out_override = preview_override = None
    if "--end" in args:
        end_override = float(args[args.index("--end") + 1])
    if "--out" in args:
        out_override = args[args.index("--out") + 1]
    if "--preview" in args:  # mix over a different composited video than the plan names
        preview_override = args[args.index("--preview") + 1]
    positional = [a for a in args if not a.startswith("--")
                  and a not in {str(end_override), out_override, preview_override}]
    plan_path = proj(positional[0]) if positional else proj(os.path.join("video-1", "work", "sfx-plan.json"))

    with open(plan_path, encoding="utf-8") as f:
        plan = json.load(f)
    render = plan.get("render", {})
    catalog_path = rp(plan.get("catalog", "media/library/sfx/catalog.json"))
    with open(catalog_path, encoding="utf-8") as f:
        catalog = json.load(f)
    lib = {c["id"]: c for c in catalog.get("clips", [])}

    preview = proj(preview_override or render.get("preview", "video-1/output/video-1-preview.mp4"))
    out = proj(out_override or render.get("out", "video-1/output/video-1-first60-sfx.mp4"))
    end = end_override if end_override is not None else float(render.get("end_s", 60))
    duck = duck_override if duck_override is not None else bool(render.get("duck", True))

    # resolve + filter events
    events = []
    missing = set()
    for e in plan["events"]:
        if flags["no_optional"] and e.get("optional"):
            continue
        if float(e["at_s"]) >= end:
            continue
        clip = lib.get(e["sfx_id"])
        if not clip:
            missing.add(e["sfx_id"])
            continue
        f = rp(os.path.join("media", "library", "sfx", clip["file"]))
        if not os.path.exists(f):
            missing.add(e["sfx_id"] + " (file)")
            continue
        events.append({**e, "file": f, "clip": clip})
    events.sort(key=lambda e: e["at_s"])

    # cue sheet
    print(f"plan: {show(plan_path)}   catalog: {len(lib)} clips")
    print(f"preview: {show(preview)}   end: {end}s   duck: {duck}")
    print(f"events: {len(events)}" + (f"  (dropping {sum(1 for e in plan['events'] if e.get('optional'))} optional)"
                                      if flags["no_optional"] else ""))
    print(f"  {'at_s':>7}  {'sfx_id':<14} {'gain':>5}  cue")
    for e in events:
        opt = " (opt)" if e.get("optional") else ""
        print(f"  {e['at_s']:>7.2f}  {e['sfx_id']:<14} {e.get('gain_db', 0):>4}dB  {e.get('cue', '')[:64]}{opt}")
    if missing:
        print("  MISSING from library (run tools/gen_sfx.py):", ", ".join(sorted(missing)))
    if flags["print"]:
        return
    if not events:
        sys.exit("no events to mix.")
    if missing:
        sys.exit("missing clips — generate them first (tools/gen_sfx.py).")
    for p in (preview,):
        if not os.path.exists(p):
            sys.exit(f"missing preview: {p}")
    os.makedirs(os.path.dirname(out), exist_ok=True)

    # ffmpeg: input 0 = preview; inputs 1..N = each event's clip
    cmd = ["ffmpeg", "-y", "-hide_banner", "-i", preview]
    for e in events:
        cmd += ["-i", e["file"]]

    # Optional "blend" stage (opt-in per plan: render.blend). Without it the mix is unchanged.
    #   eq:    [highpass_hz, lowpass_hz] on the SFX bus so it doesn't fight the voice's body/air
    #   space: reverb send in dB (shared synthetic room, decorrelated L/R) so every SFX sits in
    #          ONE space behind the voice instead of dry on top of it
    #   duck:  smoother sidechain (no makeup boost, slower attack/release = no pumping)
    #   bed:   constant room-tone in dB (filtered brown noise) so gaps aren't digital silence
    blend = render.get("blend") or {}
    n_ev = len(events)
    extra = 1 + n_ev  # next free input index
    if blend.get("space") is not None:
        rt = float(blend.get("space_s", 0.9))
        cmd += ["-f", "lavfi", "-i",
                f"anoisesrc=d={rt}:c=pink:r=48000:a=0.5:seed=11,lowpass=f=4500[l];"
                f"anoisesrc=d={rt}:c=pink:r=48000:a=0.5:seed=29,lowpass=f=4500[r];"
                f"[l][r]amerge=inputs=2,afade=t=out:st=0:d={rt}:curve=exp"]
        ir_in, extra = extra, extra + 1
    if blend.get("bed") is not None:
        cmd += ["-f", "lavfi", "-i",
                f"anoisesrc=d={end + 1:.2f}:c=brown:r=48000:a=0.5:seed=5[a];"
                f"anoisesrc=d={end + 1:.2f}:c=brown:r=48000:a=0.5:seed=17[b];"
                f"[a][b]amerge=inputs=2,highpass=f=45,lowpass=f=650"]
        bed_in, extra = extra, extra + 1

    parts, labels = [], []
    for i, e in enumerate(events):
        ms = int(round(float(e["at_s"]) * 1000))
        g = float(e.get("gain_db", 0))
        fade = ",afade=t=in:d=0.006" if blend else ""  # no click at a clip's first sample
        parts.append(f"[{i + 1}:a]aformat=sample_rates=48000:channel_layouts=stereo{fade},"
                     f"adelay={ms}:all=1,volume={g:.2f}dB[e{i}]")
        labels.append(f"[e{i}]")

    bus = "sfxraw"
    if len(labels) == 1:
        parts.append(f"{labels[0]}anull[sfxraw]")
    else:
        parts.append("".join(labels) + f"amix=inputs={len(labels)}:normalize=0:"
                     f"dropout_transition=0[sfxraw]")
    if blend.get("eq"):
        hp, lp = blend["eq"]
        parts.append(f"[{bus}]highpass=f={hp},lowpass=f={lp}[sfxeq]")
        bus = "sfxeq"
    if blend.get("space") is not None:
        parts.append(f"[{bus}]asplit=2[sdry][swet]")
        parts.append(f"[{ir_in}:a]aformat=sample_rates=48000:channel_layouts=stereo[ir]")
        parts.append(f"[swet][ir]afir,volume={float(blend['space']):.1f}dB[srev]")
        parts.append("[sdry][srev]amix=inputs=2:normalize=0[sfxsp]")
        bus = "sfxsp"

    if duck:
        parts.append("[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[v1][v2]")
        d = blend.get("duck") or {}
        if d:
            parts.append(f"[{bus}][v1]sidechaincompress=threshold={d.get('threshold', 0.08)}:"
                         f"ratio={d.get('ratio', 2.5)}:attack={d.get('attack', 40)}:"
                         f"release={d.get('release', 450)}:makeup={d.get('makeup', 1)}[sfxduck]")
        else:
            # GENTLE duck: only tuck the SFX a few dB under the loudest speech, never bury them.
            # (The per-cue gain_db already sets them under the voice; this just cleans overlaps.)
            parts.append(f"[{bus}][v1]sidechaincompress=threshold=0.15:ratio=2:attack=5:"
                         "release=200:makeup=2[sfxduck]")
        parts.append("[v2][sfxduck]amix=inputs=2:normalize=0[mixvs]")
    else:
        parts.append("[0:a]aformat=sample_rates=48000:channel_layouts=stereo[v2]")
        parts.append(f"[v2][{bus}]amix=inputs=2:normalize=0[mixvs]")
    if blend.get("bed") is not None:
        parts.append(f"[{bed_in}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                     f"volume={float(blend['bed']):.1f}dB[bed]")
        parts.append("[mixvs][bed]amix=inputs=2:normalize=0:duration=first[mixraw]")
    else:
        parts.append("[mixvs]anull[mixraw]")
    # gentle safety limiter so summed peaks never clip
    # limit 0.84 = -1.5 dBFS, matching gen_voice's TP=-1.5 ; level=disabled stops alimiter's default auto-level from scaling the output back up to 0 dBFS
    parts.append("[mixraw]alimiter=level_in=1:level_out=1:limit=0.84:level=disabled[mix]")

    cmd += ["-filter_complex", ";".join(parts),
            "-map", "0:v:0", "-map", "[mix]",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
            "-t", f"{end:.3f}", "-movflags", "+faststart", out]
    print(f"\nrendering -> {show(out)}")
    run(cmd)
    dur = run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
               "-of", "default=nw=1:nk=1", out]).strip()
    print(f"done -> {show(out)}  ({dur}s, {len(events)} cues)")


if __name__ == "__main__":
    main()
