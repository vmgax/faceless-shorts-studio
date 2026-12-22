"""Chatterbox (Resemble AI, MIT) local TTS worker for gen_voice.py --engine chatterbox.

Runs INSIDE the private env (.venv-chatterbox/bin/python), not the stdlib python the rest of
the pipeline uses. Loads the model once, voices every job, writes one mp3 per line.

  .venv-chatterbox/bin/python tools/tts_chatterbox.py jobs.json

jobs.json: {"exaggeration": 0.65, "cfg_weight": 0.5, "temperature": 0.8, "seed": 7,
            "voice_ref": null | "path/to/reference.wav",
            "jobs": [{"text": "...", "out": "path/line-00-xxxx.mp3"}, ...]}

Model files are cached under the repo (.cache/hf) via HF_HOME, never in the user's home.
Output carries Resemble's imperceptible Perth watermark (applied by the library).
"""
import json
import os
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
try:  # python.org builds ship without system CA certs; use the env's certifi bundle (process-local)
    import certifi
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
except ImportError:
    pass
os.environ.setdefault("HF_HOME", os.path.join(ROOT, ".cache", "hf"))
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import torch  # noqa: E402
import torchaudio as ta  # noqa: E402
from chatterbox.tts import ChatterboxTTS  # noqa: E402


def main():
    spec = json.load(open(sys.argv[1], encoding="utf-8"))
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    t0 = time.time()
    model = ChatterboxTTS.from_pretrained(device=device)
    print(f"chatterbox loaded on {device} in {time.time() - t0:.0f}s", flush=True)
    for job in spec["jobs"]:
        torch.manual_seed(int(spec.get("seed", 7)))
        t1 = time.time()
        wav = model.generate(job["text"], audio_prompt_path=spec.get("voice_ref"),
                             exaggeration=float(spec.get("exaggeration", 0.5)),
                             cfg_weight=float(spec.get("cfg_weight", 0.5)),
                             temperature=float(spec.get("temperature", 0.8)))
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            ta.save(tmp.name, wav.cpu(), model.sr)
        os.makedirs(os.path.dirname(job["out"]), exist_ok=True)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", tmp.name, "-ar", "44100",
                        "-c:a", "libmp3lame", "-b:a", "128k", job["out"]], check=True)
        os.unlink(tmp.name)
        dur = wav.shape[-1] / model.sr
        print(f"  {dur:5.2f}s audio in {time.time() - t1:4.0f}s  {job['text'][:60]}", flush=True)


if __name__ == "__main__":
    main()
