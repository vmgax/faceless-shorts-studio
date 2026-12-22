#!/usr/bin/env python3
"""
gen_voice.py — ElevenLabs TTS voice track for a TSX short, driven by its beats.json.

Shorts-track voice step. Reads a short's beats.json (vo[] lines with estimated
start/end seconds), generates each line with ElevenLabs text-to-speech (per line, so a
single line can be re-rolled without re-billing the rest), time-fits any clip that
overflows its window (gentle atempo, capped), assembles one timed voice track, and
writes the ACTUAL line timings back into beats.json — the TSX captions retime from it.

LIBRARY-FIRST: generated lines are cached by (index, text-hash); unchanged lines are
never re-billed, even when a re-cut script moves them to a new position (a clip with the
same text-hash under another index is reused). --force regenerates everything.

Usage:
  python tools/gen_voice.py --beats shorts/short-1-chess/beats.json
  python tools/gen_voice.py --beats ... --mux remotion/out/Short1Chess.mp4   # + voiced preview
  python tools/gen_voice.py --beats ... --dry-run                            # plan only
  python tools/gen_voice.py --beats ... --within-budget  # bill uncached lines from the Short's
                                                         # standing budget (needs the approved script)

Spending: a run that needs uncached lines stops before any API call unless --within-budget
(the Short's standing budget in studio.json, and only for the VO text the owner approved) or
--max-spend N (the owner's explicit OK; the guard hook asks them) covers it. Every billed line
is logged in the Short's spend.json. See tools/budget.py.

Needs ELEVENLABS_API_KEY in .env. ffmpeg/ffprobe on PATH.
Default voice: ElevenLabs premade "Liam".
"""
import argparse
import glob
import hashlib
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import budget  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FALLBACK_VOICE = "TX3LPaxmHKxFdv7VOQHJ"  # ElevenLabs premade "Liam", until setup.py picks yours


def voice_settings():
    """studio.json `voice`: the channel's voice and delivery, so every run (and cache key) matches."""
    try:
        with open(os.path.join(ROOT, "studio.json"), encoding="utf-8") as f:
            return json.load(f).get("voice") or {}
    except (OSError, ValueError):
        return {}


VOICE = voice_settings()
DEFAULT_VOICE = VOICE.get("voice_id") or FALLBACK_VOICE
DEFAULT_MODEL = "eleven_multilingual_v2"
MAX_ATEMPO = 1.3  # never speed a line up more than 30%


def load_env():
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


def cached_clip(vdir, i, h, force=False):
    """The clip to use for line i with text-hash h: its own `line-NN-h.mp3` when it and its word
    map exist, else the same text's clip from another position (a re-cut script that moved a line
    keeps its paid audio), else its own path, to be generated. With force, always its own path."""
    own = os.path.join(vdir, f"line-{i:02d}-{h}.mp3")
    if force or (os.path.exists(own) and os.path.exists(own + ".words.json")):
        return own
    for other in sorted(glob.glob(os.path.join(glob.escape(vdir), f"line-*-{h}.mp3"))):
        if os.path.exists(other + ".words.json"):
            return other
    return own


def run(cmd):
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if r.returncode != 0:
        sys.exit(f"command failed: {' '.join(cmd)}\n{r.stdout}")
    return r.stdout


def probe_duration(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
               "-of", "default=noprint_wrappers=1:nokey=1", path])
    return float(out.strip())


def tts_line(key, voice, model, text, prev_text, next_text, out_path, stability=0.5, style=0.3):
    """TTS with character-level timestamps -> writes the mp3 AND <out_path>.words.json
    (per-word start/end seconds in the RAW clip) so captions can sync exactly.

    `text` may contain eleven_v3 audio tags like [excited] — they steer delivery and are
    FILTERED out of the word map (never captioned). If the model rejects /with-timestamps,
    falls back to plain TTS with an empty word map (captions then use estimated timing)."""
    body = {"text": text, "model_id": model}
    if not model.startswith("eleven_v3"):
        # v3 rejects the classic settings block AND previous/next context stitching;
        # server defaults are right for it
        body["voice_settings"] = {"stability": stability, "similarity_boost": 0.75, "style": style,
                                  "use_speaker_boost": True}
        if prev_text:
            body["previous_text"] = prev_text
        if next_text:
            body["next_text"] = next_text

    import base64

    def call(url):
        req = urllib.request.Request(url, data=json.dumps(body).encode(),
                                     headers={"xi-api-key": key, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=180) as r:
            ctype = r.headers.get("Content-Type", "")
            raw = r.read()
        return json.loads(raw) if "json" in ctype else raw

    base = f"https://api.elevenlabs.io/v1/text-to-speech/{voice}"
    try:
        resp = call(f"{base}/with-timestamps?output_format=mp3_44100_128")
        audio = base64.b64decode(resp["audio_base64"])
        align = resp.get("alignment") or {}
        words = chars_to_words(align.get("characters", []),
                               align.get("character_start_times_seconds", []),
                               align.get("character_end_times_seconds", []))
    except urllib.error.HTTPError as e:
        detail = e.read().decode()[:500]
        if e.code in (400, 404, 422):  # model may not support timestamps — plain fallback
            print(f"    (with-timestamps not available: {e.code}; falling back to plain TTS)")
            try:
                audio = call(f"{base}?output_format=mp3_44100_128")
                words = []
            except urllib.error.HTTPError as e2:
                sys.exit(f"ElevenLabs TTS failed ({e2.code}) for: {text!r}\n{e2.read().decode()[:500]}")
        else:
            sys.exit(f"ElevenLabs TTS failed ({e.code}) for: {text!r}\n{detail}")

    # audio tags ([excited], [pause]…) are delivery directions, not spoken words
    words = [w for w in words if not (w["w"].startswith("[") or w["w"].endswith("]"))]
    with open(out_path, "wb") as f:
        f.write(audio)
    with open(out_path + ".words.json", "w", encoding="utf-8") as f:
        json.dump(words, f, ensure_ascii=False)


def detect_silences(path, min_len=0.15, noise_db=-38):
    """[(start, end)] of silences >= min_len in a clip (ffmpeg silencedetect), plus duration."""
    import re
    r = subprocess.run(["ffmpeg", "-v", "info", "-i", path, "-af",
                        f"silencedetect=noise={noise_db}dB:d={min_len}", "-f", "null", "-"],
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    starts = [max(0.0, float(m)) for m in re.findall(r"silence_start: (-?[0-9.]+)", r.stdout)]
    ends = [float(m) for m in re.findall(r"silence_end: ([0-9.]+)", r.stdout)]
    dur = probe_duration(path)
    return [(a, ends[k] if k < len(ends) else dur) for k, a in enumerate(starts)], dur


def tighten(raw, out_wav, max_pause):
    """Shorten pauses (no API, no re-billing): any silence inside the line longer than
    `max_pause` is cut down to `max_pause`; leading silence -> 0.05 s, trailing -> 0.12 s.
    Writes out_wav and returns the cuts [(a, b)] in RAW clip time, for map_t()."""
    sil, dur = detect_silences(raw)
    cuts = []
    for a, b in sil:
        if a <= 0.1:  # leading (a breath/click in the first 0.1 s counts as lead-in)
            c = (0.0, max(0.0, b - 0.05))
        elif b >= dur - 0.1:  # trailing (ignore a stray click in the last 0.1 s)
            c = (min(dur, a + 0.12), dur)
        elif b - a > max_pause:
            c = (a + max_pause / 2, b - max_pause / 2)
        else:
            continue
        if c[1] - c[0] > 0.01:
            cuts.append(c)
    segs, t = [], 0.0
    for a, b in sorted(cuts):
        if a > t:
            segs.append((t, a))
        t = max(t, b)
    if t < dur:
        segs.append((t, dur))
    fc = ";".join(f"[0:a]atrim={a:.4f}:{b:.4f},asetpts=PTS-STARTPTS[s{k}]" for k, (a, b) in enumerate(segs))
    fc += ";" + "".join(f"[s{k}]" for k in range(len(segs))) + f"concat=n={len(segs)}:v=0:a=1[out]"
    run(["ffmpeg", "-y", "-v", "error", "-i", raw, "-filter_complex", fc,
         "-map", "[out]", "-ar", "44100", "-ac", "2", out_wav])
    return sorted(cuts)


def map_t(t, cuts):
    """Raw clip time -> tightened clip time (a time inside a cut snaps to the cut)."""
    shift = 0.0
    for a, b in cuts:
        if t >= b:
            shift += b - a
        elif t > a:
            shift += t - a
    return t - shift


def chars_to_words(chars, starts, ends):
    """Collapse character alignment into [{w, start, end}] (whitespace-delimited)."""
    words, cur, w_start, w_end = [], "", None, None
    for ch, s, e in zip(chars, starts, ends):
        if ch.isspace():
            if cur:
                words.append({"w": cur, "start": round(w_start, 3), "end": round(w_end, 3)})
                cur, w_start = "", None
            continue
        if not cur:
            w_start = s
        cur += ch
        w_end = e
    if cur:
        words.append({"w": cur, "start": round(w_start, 3), "end": round(w_end, 3)})
    return words


def emit_ts(vo, path, engine="elevenlabs"):
    """Write the generated VO (with exact word times) as a TS module the shot imports."""
    lines = ["// AUTO-GENERATED by tools/gen_voice.py — do not edit.",
             ("// Word times are the REAL ElevenLabs alignment; captions sync exactly." if engine == "elevenlabs" else
              "// Word times are forced-aligned (wav2vec2) against the script: Chatterbox voice."),
             "import type { VoLine } from '../../lib/shorts';", "",
             "export const VO: VoLine[] = ["]
    for line in vo:
        esc = line["text"].replace("\\", "\\\\").replace("'", "\\'")
        ws = ", ".join(
            "{ w: '%s', start: %s, end: %s }" % (w["w"].replace("\\", "\\\\").replace("'", "\\'"), w["start"], w["end"])
            for w in line.get("words", []))
        lines.append(f"  {{ text: '{esc}', start: {line['start']}, end: {line['end']}, words: [{ws}] }},")
    lines += ["];", ""]
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--beats", required=True, help="path to the short's beats.json")
    ap.add_argument("--voice", default=DEFAULT_VOICE)
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--mux", help="optional rendered mp4 to mux the voice onto (-voiced.mp4)")
    ap.add_argument("--emit-ts", help="write the VO (with exact word times) as a TS module, e.g. remotion/src/shots/short-2/vo.gen.ts")
    ap.add_argument("--stability", type=float, default=VOICE.get("stability", 0.5),
                    help="v2 voice setting: lower = more expressive/variable (0-1, default 0.5)")
    ap.add_argument("--style", type=float, default=VOICE.get("style", 0.3),
                    help="v2 voice setting: higher = more exaggerated delivery (0-1, default 0.3)")
    ap.add_argument("--max-pause", type=float, default=VOICE.get("max_pause"),
                    help="shorten pauses longer than this (s) inside each line, trim lead/tail silence; local, no API")
    ap.add_argument("--engine", choices=["elevenlabs", "chatterbox"], default="elevenlabs",
                    help="chatterbox = local open-source TTS (no API), run in .venv-chatterbox; "
                         "word times come from forced alignment (tools/align_words.py)")
    ap.add_argument("--cb-exaggeration", type=float, default=0.65, help="chatterbox: emotion intensity (0.5 neutral)")
    ap.add_argument("--cb-cfg", type=float, default=0.5, help="chatterbox: cfg weight (lower = slower, more deliberate)")
    ap.add_argument("--cb-temp", type=float, default=0.8, help="chatterbox: sampling temperature")
    ap.add_argument("--cb-seed", type=int, default=7, help="chatterbox: seed (fixed = reproducible takes)")
    ap.add_argument("--cb-voice-ref", default=None, help="chatterbox: reference wav to clone (ONLY a voice you have consent for)")
    ap.add_argument("--max-spend", type=int, default=None, metavar="CHARS",
                    help="ElevenLabs: the most line-text characters this run may bill. A run whose "
                         "uncached lines need more stops before any API call. Get the owner's OK first; "
                         "the repo's guard hook (.claude/hooks/guard.py) asks them when this flag is used.")
    ap.add_argument("--within-budget", action="store_true",
                    help="ElevenLabs: bill uncached lines from this Short's standing budget (studio.json "
                         "budgets), only if the owner approved the current VO text (studio.py script DAY --approve)")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    beats_path = os.path.abspath(args.beats)
    beats = json.load(open(beats_path, encoding="utf-8"))
    vo = beats["vo"]
    total = float(beats["format"]["durationSec"])
    short_dir = os.path.dirname(beats_path)
    vdir = os.path.join(short_dir, "voice")
    spend_by = None
    os.makedirs(vdir, exist_ok=True)

    cb = args.engine == "chatterbox"
    key = load_env().get("ELEVENLABS_API_KEY")
    if not cb and not key and not args.dry_run:
        sys.exit("ELEVENLABS_API_KEY not found in .env")

    def raw_path(i, line):
        tts_text = line.get("tts", line["text"])
        if cb:
            ident = (f"chatterbox|{args.cb_exaggeration}|{args.cb_cfg}|{args.cb_temp}|{args.cb_seed}|"
                     f"{args.cb_voice_ref}|{tts_text}")
        else:
            # non-default delivery settings get their own cache key (defaults keep the old keys)
            tag = "" if (args.stability, args.style) == (0.5, 0.3) else f"|st{args.stability}|sx{args.style}"
            ident = f"{args.voice}|{args.model}|{tts_text}{tag}"
        h = hashlib.sha1(ident.encode()).hexdigest()[:8]
        return cached_clip(vdir, i, h, args.force), h

    if not cb:
        # Spend preflight. A line is billed when its clip or word map is missing (or --force),
        # by the same test the TTS loop below uses. Count it before any API call.
        billable = []
        for i, line in enumerate(vo):
            raw, _ = raw_path(i, line)
            if args.force or not os.path.exists(raw) or not os.path.exists(raw + ".words.json"):
                billable.append((i, len(line.get("tts", line["text"]))))
        chars = sum(n for _, n in billable)
        if billable:
            rest = "; the rest are cached" if len(billable) < len(vo) else ""
            print(f"ElevenLabs spend: ~{chars} characters of line text, line(s) "
                  f"{', '.join(str(i) for i, _ in billable)}{rest}")
        else:
            print("ElevenLabs spend: none (every line is cached)")
        try:
            spend_by = budget.authorize(short_dir, "voice_chars", chars, max_spend=args.max_spend,
                                        within_budget=args.within_budget, beats=beats)
            if chars and args.dry_run:
                print(f"  a real run would go ahead: {spend_by}")
        except budget.BudgetError as e:
            if not args.dry_run:
                sys.exit(str(e))
            print(f"  a real run would stop: {e}")

    if cb and not args.dry_run:
        # local engine: voice every missing line in ONE model load, then forced-align the words
        py = os.path.join(ROOT, ".venv-chatterbox", "bin", "python")
        if not os.path.exists(py):
            sys.exit("no .venv-chatterbox — set it up first (python3.12 -m venv .venv-chatterbox && "
                     ".venv-chatterbox/bin/pip install chatterbox-tts)")
        import tempfile
        tts_jobs, ali_jobs = [], []
        for i, line in enumerate(vo):
            raw, _ = raw_path(i, line)
            if args.force or not os.path.exists(raw):
                tts_jobs.append({"text": line.get("tts", line["text"]), "out": raw})
            if args.force or not os.path.exists(raw) or not os.path.exists(raw + ".words.json"):
                ali_jobs.append({"audio": raw, "spoken": line.get("tts", line["text"]),
                                 "display": line["text"], "out": raw + ".words.json"})
        for script, payload in (("tts_chatterbox.py", {"exaggeration": args.cb_exaggeration,
                                 "cfg_weight": args.cb_cfg, "temperature": args.cb_temp,
                                 "seed": args.cb_seed, "voice_ref": args.cb_voice_ref, "jobs": tts_jobs}),
                                ("align_words.py", ali_jobs)):
            if (payload["jobs"] if isinstance(payload, dict) else payload):
                with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as jf:
                    json.dump(payload, jf)
                run([py, os.path.join(ROOT, "tools", script), jf.name])
                os.unlink(jf.name)

    fitted = []  # (path, start_sec, fitted_dur)
    print(f"{'line':4s} {'start':>6s} {'window':>6s} {'clip':>6s} {'tempo':>5s}  text")
    for i, line in enumerate(vo):
        start = float(line["start"])
        next_start = float(vo[i + 1]["start"]) if i + 1 < len(vo) else total - 0.3
        window = next_start - start - 0.05
        tts_text = line.get("tts", line["text"])  # optional tagged/phonetic variant for TTS
        raw, h = raw_path(i, line)

        if args.dry_run:
            print(f"{i:4d} {start:6.2f} {window:6.2f}      ?     ?  {tts_text}")
            continue

        if not cb and (args.force or not os.path.exists(raw) or not os.path.exists(raw + ".words.json")):
            prev_text = vo[i - 1].get("tts", vo[i - 1]["text"]) if i > 0 else None
            next_text = vo[i + 1].get("tts", vo[i + 1]["text"]) if i + 1 < len(vo) else None
            tts_line(key, args.voice, args.model, tts_text, prev_text, next_text, raw,
                     stability=args.stability, style=args.style)
            budget.record(short_dir, "voice_chars", len(tts_text), f"line {i}: {tts_text[:48]}",
                          spend_by or "unrecorded approval")

        src, cuts, psuf = raw, [], ""
        if args.max_pause:
            psuf = f"-p{args.max_pause}"
            src = os.path.join(vdir, f"line-{i:02d}-{h}{psuf}.wav")
            cuts = tighten(raw, src, args.max_pause)
        dur = probe_duration(src)
        tempo = 1.0
        if dur > window:
            tempo = min(MAX_ATEMPO, dur / window)
        # the fit file name carries the tempo, so a re-spaced run can never reuse a stale fit
        fit = os.path.join(vdir, f"line-{i:02d}-{h}{psuf}-fit-t{tempo:.3f}.wav")
        # always rebuilt (ffmpeg, ~50 ms): a cached fit can't go stale when timing or tightening changes
        if True:
            run(["ffmpeg", "-y", "-v", "error", "-i", src,
                 "-filter:a", f"atempo={tempo:.4f}", "-ar", "44100", "-ac", "2", fit])
        fdur = probe_duration(fit)
        overflow = " OVERFLOW" if fdur > window + 0.05 else ""
        print(f"{i:4d} {start:6.2f} {window:6.2f} {fdur:6.2f} {tempo:5.2f}  {line['text']}{overflow}")
        line["end"] = round(start + fdur, 2)
        # exact word times: raw alignment, scaled by the tempo fit, offset to global
        raw_words = json.load(open(raw + ".words.json", encoding="utf-8"))
        cdur = dur  # tightened (or raw) clip length, before the tempo fit
        line["words"] = [{"w": w["w"],
                          "start": round(start + map_t(w["start"], cuts) / tempo, 3),
                          "end": round(start + min(cdur, map_t(w["end"], cuts)) / tempo, 3)} for w in raw_words]
        fitted.append((fit, start, fdur))

    if args.dry_run:
        return

    # assemble: delay each line to its start, sum (lines never overlap), pad to length
    voice_wav = os.path.join(vdir, "voice.wav")
    inputs, parts = [], []
    for j, (path, start, _d) in enumerate(fitted):
        inputs += ["-i", path]
        ms = int(round(start * 1000))
        parts.append(f"[{j}:a]adelay={ms}|{ms}[a{j}]")
    chain = "".join(f"[a{j}]" for j in range(len(fitted)))
    fc = ";".join(parts) + f";{chain}amix=inputs={len(fitted)}:normalize=0,apad,atrim=0:{total}," \
         f"loudnorm=I=-16:TP=-1.5:LRA=11[out]"
    run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", fc,
         "-map", "[out]", "-ar", "44100", "-ac", "2", voice_wav])
    print(f"voice track -> {os.path.relpath(voice_wav, ROOT)}")

    beats["voiceStatus"] = f"elevenlabs:{args.voice}"
    json.dump(beats, open(beats_path, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    print(f"actual line timings + word maps written back -> {os.path.relpath(beats_path, ROOT)}")

    if args.emit_ts:
        emit_ts(vo, rp := os.path.abspath(args.emit_ts), args.engine)
        print(f"VO TS module -> {os.path.relpath(rp, ROOT)}")

    if args.mux:
        out = os.path.splitext(args.mux)[0] + "-voiced.mp4"
        run(["ffmpeg", "-y", "-v", "error", "-i", args.mux, "-i", voice_wav,
             "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
             "-t", str(total), out])
        print(f"voiced preview -> {os.path.relpath(out, ROOT)}")


if __name__ == "__main__":
    main()
