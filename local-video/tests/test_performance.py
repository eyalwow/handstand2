import gzip
import hashlib
import json
from pathlib import Path
import ssl
import subprocess
from tempfile import TemporaryDirectory
import unittest

from media import FFMPEG, Paused, motion_samples, probe, sha256
from parallel import ChunkPool, resolve_workers
from processing import MODES, configuration, windows
from recognition import Scanner, candidate
from secure_net import ssl_context
from store import dump


class ConfigurationTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.model = Path(folder.name) / "model.task"
        self.model.write_bytes(b"not a real model")

    def test_accurate_mode_keeps_the_original_pose_key(self):
        # Archives created before modes existed must keep matching their checkpoints.
        pose = {"backend": "mediapipe-0.10.21-v1", "model_sha256": sha256(self.model), "fps": 10,
                "maximum": 640, "people": 2, "delegate": "cpu", "chunk_seconds": 60}
        original = hashlib.sha256(dump(pose).encode()).hexdigest()[:24]
        self.assertEqual(configuration(self.model)["pose_key"], original)
        self.assertNotIn("mode", configuration(self.model))

    def test_modes_have_distinct_keys_and_validate(self):
        keys = {configuration(self.model, mode=mode)["pose_key"] for mode in MODES}
        self.assertEqual(len(keys), len(MODES))
        with self.assertRaises(ValueError):
            configuration(self.model, mode="turbo")
        for mode in ("fast", "balanced"):
            spec = configuration(self.model, mode=mode)
            self.assertLess(spec["survey_fps"], spec["fps"])

    def test_workers_resolve(self):
        self.assertGreaterEqual(resolve_workers("auto"), 1)
        self.assertEqual(resolve_workers("3"), 3)
        with self.assertRaises(ValueError):
            resolve_workers(0.5)
        with self.assertRaises(ValueError):
            resolve_workers(99)


class CoarseToFineTests(unittest.TestCase):
    def test_windows_pad_merge_and_clip(self):
        self.assertEqual(windows([], 2, 30), [])
        self.assertEqual(windows([1.0], 2, 30), [[0, 3.0]])
        # Gaps up to one padding are bridged so a short pause does not split an attempt.
        self.assertEqual(windows([5.0, 10.0], 2, 30), [[3.0, 12.0]])
        self.assertEqual(windows([5.0, 20.0, 29.5], 2, 30), [[3.0, 7.0], [18.0, 22.0], [27.5, 30]])
        self.assertEqual(windows([20.0, 23.5], 2, 30), [[18.0, 25.5]])

    def test_constant_rate_weights_are_one_and_survey_frames_count_double(self):
        scanner = Scanner({"duration": 10, "width": 640, "height": 360}, 10)
        weights = [scanner.weight(round(index / 10, 6)) for index in range(30)]
        self.assertEqual(set(weights), {1})
        scanner = Scanner({"duration": 10, "width": 640, "height": 360}, 10)
        self.assertEqual([scanner.weight(t) for t in (0, .2, .4, .5, .6, 1.8)], [1, 2, 2, 1, 1, 4])
        legacy = Scanner({"duration": 10, "width": 640, "height": 360})
        self.assertEqual({legacy.weight(t) for t in (0, .2, .9)}, {1})

    def test_candidate_rule(self):
        self.assertFalse(candidate([], 16 / 9))
        point = lambda x, y: [x, y, 0, .99]
        pose = [point(.5, .5) for _ in range(33)]
        # Inverted, extended body: wrists low, hips and ankles high, stacked.
        for index, (x, y) in {11: (.50, .60), 13: (.50, .70), 15: (.50, .80), 23: (.50, .40), 25: (.50, .30),
                              27: (.50, .20), 12: (.51, .60), 14: (.51, .70), 16: (.51, .80), 24: (.51, .40),
                              26: (.51, .30), 28: (.51, .20)}.items():
            pose[index] = point(x, y)
        self.assertTrue(candidate([pose], 16 / 9))
        # Standing upright is the top phase of the squat rule, so it is refined too (safe side).
        unreliable = [[x, y, z, .2] for x, y, z, _ in pose]
        self.assertFalse(candidate([unreliable], 16 / 9))


class PoolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = TemporaryDirectory()
        cls.addClassCleanup(cls.folder.cleanup)
        cls.video = Path(cls.folder.name) / "fixture.mp4"
        subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "testsrc=s=160x120:r=12:d=4",
                        "-c:v", "libx264", "-threads", "1", str(cls.video)], check=True)
        cls.info = probe(cls.video)

    def test_parallel_motion_matches_the_serial_checkpoint(self):
        target = Path(self.folder.name) / "out" / "motion-v2-00000000.json.gz"
        pool = ChunkPool(2)
        finished = []
        try:
            pool.run([{"id": "m", "kind": "motion", "offset": 0, "end": self.info["duration"], "target": str(target),
                       "source": str(self.video), "info": self.info}], lambda: None,
                     lambda task, result: finished.append(result))
        finally:
            pool.close()
        self.assertEqual(len(finished), 1)
        serial = [dump(row) for row in motion_samples(self.video, self.info, 0, self.info["duration"], lambda: None)
                  if 0 <= row[0] < self.info["duration"]]
        with gzip.open(target, "rt", encoding="utf-8") as stream:
            self.assertEqual(stream.read().splitlines(), serial)
        self.assertEqual(finished[0]["frames"], len(serial))

    def test_pause_kills_workers_and_leaves_no_complete_file(self):
        target = Path(self.folder.name) / "paused" / "motion.json.gz"
        pool = ChunkPool(1)
        calls = []

        def check():
            calls.append(1)
            if len(calls) > 2:
                raise Paused()

        tasks = [{"id": str(i), "kind": "motion", "offset": 0, "end": self.info["duration"],
                  "target": str(target.with_name(f"m{i}.json.gz")), "source": str(self.video), "info": self.info}
                 for i in range(4)]
        with self.assertRaises(Paused):
            pool.run(tasks, check, lambda task, result: None)
        self.assertEqual(pool.workers, [])
        self.assertFalse(list(target.parent.glob("*.partial")) if target.parent.exists() else [])

    def test_worker_errors_fail_the_run(self):
        pool = ChunkPool(1)
        with self.assertRaises(ValueError):
            pool.run([{"id": "x", "kind": "motion", "offset": 0, "end": 1, "target": str(Path(self.folder.name) / "x.gz"),
                       "source": str(Path(self.folder.name) / "missing.mp4"), "info": self.info}],
                     lambda: None, lambda task, result: None)
        self.assertEqual(pool.workers, [])


class SecureDownloadTests(unittest.TestCase):
    def test_context_always_verifies(self):
        context = ssl_context()
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(context.check_hostname)


if __name__ == "__main__":
    unittest.main()
