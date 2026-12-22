"""Word timings for TTS engines that don't return any (Chatterbox): CTC forced alignment of the
KNOWN script against the audio, with torchaudio's wav2vec2 English model.

Runs INSIDE the private env (.venv-chatterbox/bin/python). Writes, per clip, the same
<clip>.words.json that the ElevenLabs path writes: [{"w": display word, "start": s, "end": s}].

  .venv-chatterbox/bin/python tools/align_words.py jobs.json
  jobs.json: [{"audio": "clip.mp3", "spoken": "what the TTS was asked to say",
               "display": "what the captions show", "out": "clip.mp3.words.json"}, ...]

`spoken` may spell numbers out ("seventeenth, nineteen oh three") while `display` keeps
"17, 1903."; display words are mapped onto the spoken word spans (a display word covering
several spoken words gets the first start and last end). Model cache: <repo>/.cache/torch.
"""
import difflib
import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
try:  # python.org builds ship without system CA certs; use the env's certifi bundle (process-local)
    import certifi
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
except ImportError:
    pass
os.environ.setdefault("TORCH_HOME", os.path.join(ROOT, ".cache", "torch"))

import torch  # noqa: E402
import torchaudio  # noqa: E402
import torchaudio.functional as AF  # noqa: E402


def norm(w):
    return re.sub(r"[^A-Z']", "", w.upper().replace("-", ""))


def spoken_tokens(text):
    # hyphenated words are said as separate words ("sixty-five" -> SIXTY FIVE)
    out = []
    for w in text.split():
        for part in w.split("-"):
            n = norm(part)
            if n:
                out.append(n)
    return out


def align(model, labels, audio, words):
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", audio, "-ac", "1", "-ar", "16000",
                        tmp.name], check=True)
        wav, sr = torchaudio.load(tmp.name)
    os.unlink(tmp.name)
    with torch.inference_mode():
        emission, _ = model(wav)
        emission = torch.log_softmax(emission, dim=-1)
    d = {c: i for i, c in enumerate(labels)}
    tokens = [d[c] for w in words for c in w]
    ali, scores = AF.forced_align(emission, torch.tensor([tokens], dtype=torch.int32), blank=0)
    spans = AF.merge_tokens(ali[0], scores[0].exp())
    sec = wav.size(1) / emission.size(1) / sr
    out, k = [], 0
    for w in words:
        s = spans[k:k + len(w)]
        k += len(w)
        out.append((s[0].start * sec, s[-1].end * sec))
    return out


def main():
    jobs = json.load(open(sys.argv[1], encoding="utf-8"))
    bundle = torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
    model = bundle.get_model()
    labels = bundle.get_labels()
    for job in jobs:
        spoken = spoken_tokens(job["spoken"])
        times = align(model, labels, job["audio"], spoken)
        display = job["display"].split()
        dn = [norm(w) for w in display]
        # map display words onto spoken spans; non-matching runs (numbers) share their span
        sm = difflib.SequenceMatcher(a=dn, b=spoken, autojunk=False)
        res = [None] * len(display)
        for tag, a0, a1, b0, b1 in sm.get_opcodes():
            if tag == "equal":
                for o in range(a1 - a0):
                    res[a0 + o] = times[b0 + o]
            elif a1 > a0 and b1 > b0:
                st, en = times[b0][0], times[b1 - 1][1]
                n = a1 - a0
                for o in range(n):  # split the span evenly across the display words
                    res[a0 + o] = (st + (en - st) * o / n, st + (en - st) * (o + 1) / n)
        for i in range(len(res)):  # a display word with no spoken match: pin to its neighbour
            if res[i] is None:
                prev = res[i - 1][1] if i and res[i - 1] else 0.0
                res[i] = (prev, prev)
        words = [{"w": w, "start": round(s, 3), "end": round(e, 3)} for w, (s, e) in zip(display, res)]
        json.dump(words, open(job["out"], "w", encoding="utf-8"), ensure_ascii=False)
        print(f"  aligned {len(words):2d} words  {job['display'][:60]}", flush=True)


if __name__ == "__main__":
    main()
