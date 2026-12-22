"""Tests for gen_voice.cached_clip: a line moved to a new position keeps its paid clip.

Run from the repo root:  python3 -m unittest discover -s tests -v
"""
import os
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "tools"))
import gen_voice  # noqa: E402


def touch(*paths):
    for p in paths:
        open(p, "w").close()


class CachedClip(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()

    def p(self, name):
        return os.path.join(self.d, name)

    def test_own_clip_first(self):
        touch(self.p("line-01-abcd1234.mp3"), self.p("line-01-abcd1234.mp3.words.json"),
              self.p("line-03-abcd1234.mp3"), self.p("line-03-abcd1234.mp3.words.json"))
        self.assertEqual(gen_voice.cached_clip(self.d, 1, "abcd1234"), self.p("line-01-abcd1234.mp3"))

    def test_moved_line_reuses_its_clip(self):
        touch(self.p("line-03-abcd1234.mp3"), self.p("line-03-abcd1234.mp3.words.json"))
        self.assertEqual(gen_voice.cached_clip(self.d, 1, "abcd1234"), self.p("line-03-abcd1234.mp3"))

    def test_clip_without_word_map_isnt_reused(self):
        touch(self.p("line-03-abcd1234.mp3"))
        self.assertEqual(gen_voice.cached_clip(self.d, 1, "abcd1234"), self.p("line-01-abcd1234.mp3"))

    def test_other_text_isnt_reused(self):
        touch(self.p("line-01-ffff0000.mp3"), self.p("line-01-ffff0000.mp3.words.json"))
        self.assertEqual(gen_voice.cached_clip(self.d, 1, "abcd1234"), self.p("line-01-abcd1234.mp3"))

    def test_derived_wavs_dont_count(self):
        touch(self.p("line-03-abcd1234-p0.45.wav"), self.p("line-03-abcd1234-p0.45.wav.words.json"))
        self.assertEqual(gen_voice.cached_clip(self.d, 1, "abcd1234"), self.p("line-01-abcd1234.mp3"))

    def test_force_uses_own_path(self):
        touch(self.p("line-03-abcd1234.mp3"), self.p("line-03-abcd1234.mp3.words.json"))
        self.assertEqual(gen_voice.cached_clip(self.d, 1, "abcd1234", force=True), self.p("line-01-abcd1234.mp3"))


if __name__ == "__main__":
    unittest.main()
