"""Tests for tools/motion_check.py: stills, unplanned jumps, stalls and planned shots in a render.

The first class feeds made-up measurements to the detectors. The second makes tiny videos with
ffmpeg (a scrolling test pattern, then a freeze, a repeated frame or a hard cut) and checks the
whole tool finds what was put there. It is skipped when ffmpeg isn't installed.

Run from the repo root:  python3 -m unittest discover -s tests -v
"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "tools"))
import motion_check as mc  # noqa: E402

FPS = 30


def series(values, start_frame=1):
    """[(time, value)] with frame k at k/30 s, the way ffmpeg reports them."""
    return [((start_frame + k) / FPS, float(v)) for k, v in enumerate(values)]


def lag_series(values):
    """Half-second changes start at 0.5 s (frame 15)."""
    return series(values, start_frame=15)


def plan(*shots):
    """A resolved plan: frame 0's shot plus (time, move) pairs."""
    out = [{"_i": 0, "_t": 0.0, "view": "top", "shows": "frame 0"}]
    for i, (t, move) in enumerate(shots, start=1):
        out.append({"_i": i, "_t": t, "move": move, "view": "close", "shows": f"shot {i}"})
    return out


class Detectors(unittest.TestCase):
    def test_reads_values_in_exponent_form(self):
        # ffmpeg writes tiny values as 6.83995e-05; reading that as 6.8 invents a jump
        text = ("frame:627  pts:1884000 pts_time:20.933333\nlavfi.signalstats.YAVG=0.00179549\n"
                "frame:628  pts:1887000 pts_time:20.966667\nlavfi.signalstats.YAVG=6.83995e-05\n")
        got = mc.parse_metadata(text)
        self.assertEqual(len(got), 2)
        self.assertAlmostEqual(got[1][0], 20.966667)
        self.assertLess(got[1][1], 0.001)

    def test_a_held_picture_is_a_still(self):
        lag = lag_series([5.0] * 15 + [0.3] * 45 + [5.0] * 30)   # samples at 1.0-2.47 s are flat
        stills = mc.find_stills(lag, FPS)
        self.assertEqual(len(stills), 1)
        self.assertAlmostEqual(stills[0]["start"], 0.5, places=2)
        self.assertAlmostEqual(stills[0]["seconds"], 1.97, places=2)

    def test_one_flicker_inside_a_hold_doesnt_split_it(self):
        lag = lag_series([5.0] * 15 + [0.3] * 30 + [1.5] + [0.3] * 30 + [5.0] * 15)
        stills = mc.find_stills(lag, FPS)
        self.assertEqual(len(stills), 1, stills)
        self.assertAlmostEqual(stills[0]["seconds"], 2.5, places=2)   # each half alone is ~1.5 s

    def test_a_slow_drift_is_not_a_still(self):
        self.assertEqual(mc.find_stills(lag_series([1.2] * 90), FPS), [])

    def test_a_one_frame_jump_is_found_and_a_glide_is_not(self):
        d1 = series([1.0] * 30 + [40.0] + [1.0] * 30)
        self.assertEqual([j["t"] for j in mc.find_jumps(d1)], [round(31 / FPS, 3)])
        glide = series([1.0] * 30 + [5, 10, 20, 30, 20, 10, 5] + [1.0] * 30)
        self.assertEqual(mc.find_jumps(glide), [])

    def test_a_repeated_frame_mid_move_is_a_stall(self):
        stalls = mc.find_stalls(series([2.0] * 20 + [0.01] + [2.0] * 20))
        self.assertEqual(stalls, [{"t": round(21 / FPS, 3), "frames": 1}])

    def test_holds_easing_and_cuts_are_not_stalls(self):
        long_hold = series([2.0] * 20 + [0.01] * 5 + [2.0] * 20)
        easing = series([3.9, 3.9, 0.68, 3.3, 3.3])          # NORAD B's phone handset, f517
        hold_then_cut = series([0.6] * 20 + [0.01] * 3 + [40.0] + [0.6] * 20)
        for d1 in (long_hold, easing, hold_then_cut):
            self.assertEqual(mc.find_stalls(d1), [])

    def test_jump_on_a_planned_cut_passes(self):
        d1 = series([1.0] * 57 + [50.0] + [1.0] * 30)        # the cut lands 2 frames early, like the renders
        res = mc.analyze(d1, lag_series([3.0] * 70), FPS, plan((2.0, "cut")))
        self.assertEqual(res["verdict"], "PASS", res["problems"])
        self.assertEqual(res["shots"][0]["found"], "cut")

    def test_jump_off_the_plan_and_a_missing_cut_are_problems(self):
        d1 = series([1.0] * 29 + [50.0] + [1.0] * 60)        # a jump at 1.0 s; the plan cuts at 2.5 s
        res = mc.analyze(d1, lag_series([3.0] * 75), FPS, plan((2.5, "cut")))
        self.assertEqual(res["verdict"], "FIX")
        self.assertEqual(len(res["problems"]), 2, res["problems"])
        self.assertIn("no planned shot", res["problems"][0])
        self.assertIn("barely changes", res["problems"][1])

    def test_a_planned_cut_that_glides_is_a_note(self):
        d1 = series([1.0] * 55 + [5, 10, 20, 30, 20, 10, 5] + [1.0] * 30)
        res = mc.analyze(d1, lag_series([3.0] * 77), FPS, plan((2.0, "cut")))
        self.assertEqual(res["verdict"], "PASS", res["problems"])
        self.assertTrue(any("moves smoothly" in n for n in res["notes"]))

    def test_a_planned_glide_with_no_movement_is_a_problem(self):
        res = mc.analyze(series([0.5] * 90), lag_series([1.5] * 75), FPS, plan((2.0, "glide")))
        self.assertEqual(res["verdict"], "FIX")
        self.assertIn("planned to glide in", res["problems"][0])

    def test_without_a_plan_jumps_are_only_noted(self):
        d1 = series([1.0] * 29 + [50.0] + [1.0] * 60)
        res = mc.analyze(d1, lag_series([3.0] * 75), FPS, None)
        self.assertEqual(res["verdict"], "PASS")
        self.assertTrue(any("1.00 s" in n for n in res["notes"]))

    def test_a_long_still_is_a_problem_and_the_limit_is_adjustable(self):
        lag = lag_series([5.0] * 15 + [0.2] * 45 + [5.0] * 30)
        self.assertEqual(mc.analyze(series([1.0] * 90), lag, FPS, None)["verdict"], "FIX")
        self.assertEqual(mc.analyze(series([1.0] * 90), lag, FPS, None, still_min=2.5)["verdict"], "PASS")


HAVE_FFMPEG = bool(shutil.which("ffmpeg") and shutil.which("ffprobe"))
SOURCE = "testsrc2=s=270x480:r=30:d=3"                    # 9:16, so the picture area scales like 1080x1920
MOVE = "scroll=h=0.005"                                   # a steady sideways move: 3-9 per frame


@unittest.skipUnless(HAVE_FFMPEG, "needs ffmpeg and ffprobe")
class Videos(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="motion_check_test-")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def make(self, name, graph):
        path = os.path.join(self.tmp, name)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", SOURCE, "-filter_complex",
                        graph + ",format=yuv420p[v]", "-map", "[v]", "-c:v", "libx264", "-crf", "18",
                        "-preset", "ultrafast", path], check=True)
        return path

    def folder(self, name, shots):
        d = os.path.join(self.tmp, name)
        os.makedirs(d, exist_ok=True)
        beats = {"format": {"durationSec": 3}, "vo": [{"text": "one two three", "start": 0.0, "end": 3.0}],
                 "shots": [{"line": 0, "view": "top", "shows": "the pattern"}] + shots}
        with open(os.path.join(d, "beats.json"), "w") as f:
            json.dump(beats, f)
        return d

    def run_tool(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = mc.main(list(argv) + ["--json"])
        return code, json.loads(out.getvalue())

    def test_steady_motion_passes(self):
        code, res = self.run_tool(self.make("steady.mp4", f"[0:v]{MOVE}"))
        self.assertEqual(code, 0, res["problems"])
        self.assertEqual((res["stills"], res["stalls"], res["jumps"]), ([], [], []))

    def test_a_two_second_freeze_is_found(self):
        mp4 = self.make("freeze.mp4", f"[0:v]{MOVE},split[a][b];[a][b]freezeframes=first=20:last=79:replace=20")
        code, res = self.run_tool(mp4)
        self.assertEqual(code, 1)
        self.assertAlmostEqual(res["stills"][0]["seconds"], 2.0, delta=0.15)
        self.assertAlmostEqual(res["stills"][0]["start"], 20 / FPS, delta=0.1)

    def test_one_repeated_frame_is_a_stall(self):
        mp4 = self.make("stall.mp4", f"[0:v]{MOVE},split[a][b];[a][b]freezeframes=first=45:last=45:replace=44")
        code, res = self.run_tool(mp4)
        self.assertEqual(code, 1)
        self.assertEqual(res["stalls"], [{"t": 1.5, "frames": 1}])

    def test_a_hard_cut_needs_a_planned_shot(self):
        mp4 = self.make("cut.mp4", f"[0:v]{MOVE},split[x][y];[x]trim=0:1.5,setpts=PTS-STARTPTS[a];"
                                   "[y]trim=1.5:3,setpts=PTS-STARTPTS,negate[b];[a][b]concat=n=2:v=1")
        code, res = self.run_tool(mp4, "--short", self.folder("unplanned", []))
        self.assertEqual(code, 1)
        self.assertEqual([j["t"] for j in res["jumps"]], [1.5])
        self.assertIn("no planned shot", res["problems"][0])

        code, res = self.run_tool(mp4, "--short", self.folder("planned", [{"at": 1.5, "view": "close", "shows": "negative"}]))
        self.assertEqual(code, 0, res["problems"])
        self.assertEqual(res["shots"][0]["found"], "cut")

    def test_a_file_without_video_cant_be_checked(self):
        bad = os.path.join(self.tmp, "not-a-video.mp4")
        with open(bad, "w") as f:
            f.write("nope")
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(mc.main([bad]), 2)
        self.assertIn("couldn't run", err.getvalue())


if __name__ == "__main__":
    unittest.main()
