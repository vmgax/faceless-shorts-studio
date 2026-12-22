#!/usr/bin/env python3
"""Gemini watches a finished Short, picture and sound together, and lists what looks or sounds off.

frame-qa reads still frames and measures loudness; nothing else in the pipeline watches the
video moving or listens to it. This is that pass. It is ADVISORY: its notes are leads for
frame-qa to check on real frames, never a verdict. It writes nothing in the repo and approves
nothing (owner's ask, 2026-12-17).

  python3 tools/watch_video.py shorts/short-27-example/output/short-27-sfx-blended.mp4 \
      --for shorts/short-27-example
  python3 tools/watch_video.py <mp4> --for shorts/<folder> --dry-run   # proxy + prompt, no API call

What it sends: a small proxy of the mp4 (540 px wide, sound kept), the VO lines with their
times, the planned shots and the SFX cues, and a list of things to look and listen for.
What it prints: one line per problem (time · kind · what · fix), then a summary line.

Model: gemini-2.5-flash by default (video and audio input, on the Gemini API free tier;
--model for another). A ~30 s Short at 4 fps is about 40k input tokens: free on a free-tier
key, about $0.01 on a paid one. Free-tier uploads may be used by Google to improve its products,
which is fine for a video that goes public anyway.

Never blocks the pipeline: no GEMINI_API_KEY, a network error or an unreadable answer prints
"WATCH PASS SKIPPED: <why>" and exits 0. Exit 2 only for a wrong command line.
Needs GEMINI_API_KEY in .env (the same key gen_image.py uses) and ffmpeg. Stdlib only.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import shot_plan  # noqa: E402  (same folder; resolves the shot plan's start times)

API_BASE = os.environ.get("GEMINI_API_BASE", "https://generativelanguage.googleapis.com/v1beta")
DEFAULT_MODEL = "gemini-2.5-flash"
FPS = 4              # frames Gemini samples per second; motion and word sync need more than its default 1
PROXY_WIDTH = 540    # the size frame-qa reviews at; keeps the upload to a few MB
MAX_INLINE_MB = 18   # the API takes inline requests up to 20 MB
TIMEOUT_S = 300
KINDS = ("static", "motion", "sync", "audio", "mismatch", "hook", "loop", "other")


def load_env() -> dict:
    env = {}
    p = os.path.join(ROOT, ".env")
    if os.path.exists(p):
        for line in open(p, encoding="utf-8"):
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return {**env, **os.environ}


def read_json(path: str):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def skip(why: str) -> int:
    print(f"WATCH PASS SKIPPED: {why}")
    return 0


def make_proxy(mp4: str, out: str) -> None:
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-i", mp4, "-vf", f"scale={PROXY_WIDTH}:-2",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out],
        check=True)


def context(folder: str) -> str:
    """The plan for this Short as plain text: VO lines, shots and SFX cues, all in seconds."""
    parts = []
    beats_p = os.path.join(folder, "beats.json")
    beats = read_json(beats_p) if os.path.exists(beats_p) else {}
    vo = beats.get("vo") or []
    if vo:
        parts.append("VOICE-OVER LINES (seconds; captions show the line being spoken):")
        parts += [f"  {float(l['start']):.2f}-{float(l['end']):.2f}  {l['text']}" for l in vo]
    try:
        shots = shot_plan.resolve(beats) if beats.get("shots") else []
    except shot_plan.PlanError as e:
        shots = []
        parts.append(f"(shot plan unreadable: {e})")
    if shots:
        parts.append("PLANNED SHOTS (start second, camera view, what the picture should show):")
        for s in shots:
            covers = f"  [must show: {', '.join(s['covers'])}]" if s.get("covers") else ""
            parts.append(f"  {s['_t']:.2f}  {s.get('view', '?')}: {s.get('shows', '')}{covers}")
    sfx_p = os.path.join(folder, "sfx-plan.json")
    if os.path.exists(sfx_p):
        events = (read_json(sfx_p) or {}).get("events") or []
        if events:
            parts.append("SOUND EFFECT CUES (second, effect):")
            parts += [f"  {float(e['at_s']):.2f}  {e.get('sfx_id', '?')}" for e in events if "at_s" in e]
    return "\n".join(parts) if parts else "(no beats.json or sfx-plan.json found: judge the video on its own)"


def prompt(folder: str) -> str:
    return f"""You are reviewing a finished 9:16 YouTube Short (about 30 s) for a faceless YouTube Shorts channel (its niche is in studio.json),
the way a viewer on a phone experiences it: watch the picture AND listen to the sound.
Another reviewer already checks still frames for layout, text size, safe areas and colors, and
measures loudness. Do not repeat that. Report only what you can tell from watching it move and
hearing it:

- static: any stretch over 5 s where the picture barely changes (signs and captions changing don't count);
- motion: jerky, stuttering, snapping or bouncing movement; anything that jumps between frames;
- sync: captions or on-screen numbers that arrive early or late against the spoken words; a sound
  effect that lands noticeably before or after the action it belongs to;
- audio: clicks, pops, clipping, a cut-off word, a sound effect that drowns the voice, silence gaps,
  an abrupt start or end of sound;
- mismatch: the voice describes something (fast, climbs, turns, the old one) and the picture shows
  something else or nothing at that moment;
- hook: would a stranger keep watching past second 3? Answer only if the answer is no;
- loop: the last second does not flow back into the first (picture or sound jumps);
- other: anything else a viewer would notice.

Here is what the video is meant to do:
{context(folder)}

Give times in seconds from the start of the video, to the nearest 0.1 s. Only report what you
actually saw or heard; if you are unsure, say so in "what". It is fine to report nothing.
Answer with JSON only, in this shape:
{{"problems": [{{"t": 12.3, "kind": "one of {'|'.join(KINDS)}", "what": "...", "fix": "...",
"viewer_would_notice": true}}], "summary": "one sentence on how it plays overall"}}"""


def call(api_key: str, model: str, video_b64: str, text: str) -> dict:
    body = {
        "contents": [{"role": "user", "parts": [
            {"inline_data": {"mime_type": "video/mp4", "data": video_b64},
             "video_metadata": {"fps": FPS}},
            {"text": text},
        ]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
    }
    req = urllib.request.Request(
        f"{API_BASE}/models/{model}:generateContent",
        data=json.dumps(body).encode(), method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key})
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
        return json.load(r)


def parse(resp: dict) -> dict:
    """The model's JSON answer; raises ValueError if there isn't a readable one."""
    cands = resp.get("candidates") or []
    if not cands:
        raise ValueError(f"no answer (promptFeedback: {resp.get('promptFeedback')})")
    text = "".join(p.get("text", "") for p in (cands[0].get("content") or {}).get("parts") or [])
    text = text.strip()
    if text.startswith("```"):
        text = text.strip("`").removeprefix("json").strip()
    data = json.loads(text)
    if not isinstance(data, dict) or not isinstance(data.get("problems", []), list):
        raise ValueError("answer is not {problems: [...]}")
    return data


def report(data: dict, model: str, usage: dict) -> str:
    probs = sorted((p for p in data.get("problems") or [] if isinstance(p, dict)),
                   key=lambda p: float(p.get("t") or 0))
    lines = [f"GEMINI WATCH PASS ({model}, advisory: confirm each note on real frames before acting on it)"]
    for p in probs:
        notice = "" if p.get("viewer_would_notice", True) else " (minor)"
        t = p.get("t")
        t = f"{float(t):.1f} s" if isinstance(t, (int, float)) else "?"
        lines.append(f"- {t} · {p.get('kind', 'other')}{notice} · {p.get('what', '').strip()}"
                     f" · fix: {p.get('fix', '').strip() or '-'}")
    if not probs:
        lines.append("- no problems reported")
    lines.append(f"SUMMARY: {str(data.get('summary', '')).strip() or '-'}")
    if usage:
        lines.append(f"(tokens in {usage.get('promptTokenCount', '?')}, out {usage.get('candidatesTokenCount', '?')})")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("mp4")
    ap.add_argument("--for", dest="folder", required=True, help="the Short's folder, shorts/<folder>")
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--dry-run", action="store_true", help="make the proxy and print the prompt; no API call")
    a = ap.parse_args(argv)

    if not os.path.isfile(a.mp4):
        print(f"no such file: {a.mp4}", file=sys.stderr)
        return 2
    if not os.path.isdir(a.folder):
        print(f"no such folder: {a.folder}", file=sys.stderr)
        return 2

    text = prompt(a.folder)
    with tempfile.TemporaryDirectory(prefix="watch-") as tmp:
        proxy = os.path.join(tmp, "proxy.mp4")
        try:
            make_proxy(a.mp4, proxy)
        except (subprocess.CalledProcessError, FileNotFoundError) as e:
            return skip(f"ffmpeg couldn't make the proxy ({e})")
        size_mb = os.path.getsize(proxy) / 1e6
        if a.dry_run:
            print(f"DRY RUN: proxy {size_mb:.1f} MB at {PROXY_WIDTH} px, {FPS} fps sampled, model {a.model}")
            print(text)
            return 0
        if size_mb > MAX_INLINE_MB:
            return skip(f"proxy is {size_mb:.1f} MB, over the {MAX_INLINE_MB} MB inline limit")
        key = load_env().get("GEMINI_API_KEY", "").strip()
        if not key:
            return skip("GEMINI_API_KEY is not set in .env")
        with open(proxy, "rb") as f:
            video_b64 = base64.b64encode(f.read()).decode()

    try:
        resp = call(key, a.model, video_b64, text)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:300]
        return skip(f"Gemini API HTTP {e.code}: {detail}")
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return skip(f"couldn't reach the Gemini API ({e})")
    try:
        data = parse(resp)
    except (ValueError, json.JSONDecodeError) as e:
        return skip(f"unreadable answer from {a.model}: {e}")
    print(report(data, a.model, resp.get("usageMetadata") or {}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
