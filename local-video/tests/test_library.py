import io
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from collection import Collection, union, variant_choices
from downloads import DownloadFailure, Downloads
from evaluation import matches, review_metrics, run_report
from media import FFMPEG
from processing import Processor
from recognition import Attempt, Observation, Tracker
from server import build_app, development_export
from store import Archive, rows

SPEC = {"scanner": "fixture-regression", "pose_key": "fixture-regression", "fps": 10, "chunk_seconds": 60}


class StoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.media = TemporaryDirectory()
        cls.addClassCleanup(cls.media.cleanup)
        path = Path(cls.media.name) / "fixture.mp4"
        subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=12:d=3",
                        "-c:v", "libx264", "-threads", "1", str(path)], check=True)
        cls.content = path.read_bytes()

    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.archive = Archive(folder.name)
        self.processor = Processor(self.archive, Path(folder.name) / "unused.task", SPEC)
        self.client = build_app(self.archive, self.processor).test_client()
        self.result = self.add_video()

    def add_video(self, extra=b""):
        return self.archive.accept_source(io.BytesIO(self.content + extra), "source.mp4", "test", "generated fixture", SPEC)

    def test_catalog_comes_from_application(self):
        with self.archive.db() as db:
            catalog = {entry["id"]: entry for entry in self.archive.catalog(db)}
        self.assertGreaterEqual(len(catalog), 159)
        self.assertIn("planche-super-advanced-tuck-band", catalog)
        self.assertIn("front-lever-full", catalog)
        self.assertEqual(catalog["handstand"]["app_engine"], "./handstand-engine.js")

    def test_duplicate_content_preserves_provenance(self):
        duplicate = self.archive.accept_source(io.BytesIO(self.content), "folder/copy.mov", "other source", "other rights", SPEC)
        self.assertTrue(duplicate["duplicate"])
        self.assertEqual(duplicate["job"], self.result["job"])
        self.assertEqual(duplicate["video"], self.result["video"])
        with self.archive.db() as db:
            self.assertEqual(len(rows(db, "SELECT * FROM videos")), 1)
            self.assertEqual(len(rows(db, "SELECT * FROM imports")), 2)

    def test_corrections_are_audited_and_separate_from_reference(self):
        payload = {
            "video": self.result["video"], "exercise": "handstand", "start": .1,
            "end": 2, "hold_start": .5, "hold_end": 1.5,
            "status": "approved", "reviewer": "operator", "technique": "bent elbows",
        }
        correction = self.archive.update_review(payload)
        changed = self.archive.update_review({**payload, "revision": 1, "end": 2.2}, review_id=correction["id"])
        self.assertEqual(changed["revision"], 2)
        with self.assertRaises(ValueError):
            self.archive.update_review({**payload, "revision": 1}, review_id=correction["id"])
        with self.archive.db() as db:
            self.assertEqual(len(rows(db, "SELECT * FROM audit WHERE kind='review'")), 2)
            self.assertEqual(rows(db, "SELECT * FROM truth"), [])
        record = self.client.get(f"/api/manual/{correction['id']}")
        self.assertEqual(record.json["window_start"], 0)
        self.assertEqual(record.json["window_end"], 3)

    def test_split_leakage_and_reference_scope(self):
        dev = self.result["video"]
        test = self.add_video(b"extra")["video"]
        self.archive.roster(dev, ["Athlete-01"], "dev")
        with self.assertRaises(ValueError):
            self.archive.roster(test, ["athlete-01"], "test")
        self.archive.roster(test, ["athlete-02"], "test")
        with self.assertRaises(ValueError):
            self.archive.start_coverage({"video": dev, "start": 0, "end": 3, "reviewer": "judge"})
        coverage = self.archive.start_coverage({
            "video": dev, "start": 0, "end": 3, "reviewer": "judge", "independent": True,
        })
        reference = dict(start=.5, end=2.5, exercise="handstand", hold_start=.7, hold_end=2.2,
                         angles={"elbow": 175}, side_view=True)
        self.archive.reference(coverage, reference)
        with self.assertRaises(ValueError):
            self.archive.roster(dev, ["athlete-03"], "dev")
        self.archive.finish_coverage(coverage)
        with self.assertRaises(ValueError):
            self.archive.reference(coverage, reference)
        records = [json.loads(line) for line in development_export(self.archive)]
        self.assertEqual([record["video"]["id"] for record in records], [dev])
        self.assertEqual(len(records[0]["independent_reference"]), 1)
        report = run_report(self.archive, self.processor, [self.mark_done()], "dev", run_app=False)
        self.assertEqual(report["reviewed_windows"], 1)
        self.assertEqual(next(iter(report["versions"].values()))["counts"]["missed"], 1)

    def mark_done(self):
        with self.archive.db(write=True) as db:
            db.execute("UPDATE jobs SET state='done' WHERE id=?", (self.result["job"],))
        return self.result["job"]

    def test_bulk_link_import_default_quality_and_queue_controls(self):
        urls = [f"https://example.org/lesson/{index}.mp4" for index in range(420)]
        urls.extend(["https://youtu.be/ABCDEFG0123", "https://www.youtube.com/shorts/ABCDEFG0123", "invalid"])
        headers = {"X-MOVALYT-Local": "1"}
        response = self.client.post("/api/downloads", json={"allowed": False, "urls": urls, "rights": "QA"}, headers=headers)
        self.assertEqual(response.status_code, 400)
        response = self.client.post("/api/downloads", json={"allowed": True, "urls": urls, "rights": "Authorized QA"}, headers=headers)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(len(response.json["accepted"]), 421)
        self.assertEqual(len(response.json["duplicates"]), 1)
        self.assertEqual(len(response.json["errors"]), 1)
        self.client.post("/api/downloads/queue", json={"action": "pause"}, headers=headers)
        with self.archive.db() as db:
            queued = rows(db, "SELECT DISTINCT quality,state FROM downloads")
        self.assertEqual(queued, [{"quality": 720, "state": "paused"}])
        self.client.post("/api/downloads/queue", json={"action": "resume"}, headers=headers)
        self.assertEqual(self.client.get("/api/downloads").json[0]["state"], "queued")

    def test_temporary_download_failure_requeues_before_user_retry(self):
        downloads = Downloads(self.archive, self.processor)
        [identity] = downloads.enqueue(["https://example.org/source.mp4"], 720, "Authorized QA", True)["accepted"]
        with patch("downloads.direct_download", side_effect=DownloadFailure("temporarily unavailable", retryable=True)):
            downloads.run(once=True)
        [job] = downloads.listing(0)
        self.assertEqual(job["id"], identity)
        self.assertEqual(job["state"], "queued")
        self.assertEqual(job["attempts"], 1)
        self.assertGreater(job["next_run"], 0)

    def test_local_mutation_requires_local_header_and_origin(self):
        route = "/api/job/" + str(self.result["job"])
        self.assertEqual(self.client.post(route, json={"action": "pause"}).status_code, 403)
        self.assertEqual(self.client.post(route, json={"action": "pause"}, headers={
            "X-MOVALYT-Local": "1", "Origin": "https://example.com",
        }).status_code, 403)
        self.assertEqual(self.client.post(route, json={"action": "pause"}, headers={
            "X-MOVALYT-Local": "1", "Origin": "http://localhost",
        }).status_code, 200)
        self.assertEqual(self.client.get("/api/jobs").json[0]["state"], "paused")


class TemporalTests(unittest.TestCase):
    def test_review_preserves_unknown_motion_and_unclassified_timeline(self):
        collection = Collection(60.0)
        for timestamp in (30.25, 30.50, 30.75):
            collection.add_image(timestamp, motion=True, cut=False)
        detected = [{"start": 2.0, "end": 8.0, "family": "planche"}]
        clips = list(collection.proposals(detected))
        self.assertTrue(any(item["kind"] == "activity" and item["start"] <= 30.5 < item["end"] for item in clips))
        self.assertTrue(all(item["exercise"] is None for item in clips))
        self.assertEqual(union((item["start"], item["end"]) for item in clips + detected), [(0, 60.0)])
        review = review_metrics([{"video": "v", "start": 0, "end": 60,
                                  "truth": [{"start": 30, "end": 31}, {"start": 47, "end": 50}]}],
                                {"v": clips + detected})
        self.assertEqual(review["reference_capture"], .5)
        self.assertEqual(review["reference_capture_with_fallback"], 1)

    def test_skill_candidates_include_every_assistance_variant(self):
        planche = variant_choices("planche", {"straight-legs": 4, "tuck": 1})
        lever = variant_choices("front-lever", {"advanced-tuck": 9})
        self.assertEqual(planche[:4], ["planche-full", "planche-full-band", "planche-straddle", "planche-straddle-band"])
        self.assertEqual(lever[:2], ["front-lever-advanced-tuck", "front-lever-advanced-tuck-band"])
        self.assertEqual(len(set(planche)), 13)
        self.assertEqual(len(set(lever)), 12)

    def test_matching_maximizes_cardinality_without_using_class(self):
        predicted = [{"start": 0, "end": 4, "exercise": "a"}, {"start": 0, "end": 2, "exercise": "b"}]
        truth = [{"start": 0, "end": 3, "exercise": "a"}, {"start": 2, "end": 4, "exercise": "b"}]
        assigned = matches(predicted, truth, .4)
        self.assertEqual({(left, right) for left, right, _ in assigned}, {(0, 1), (1, 0)})

    def test_rep_count_excludes_partial_ends(self):
        first = Observation("push-up", None, .95, "down", {})
        attempt = Attempt(1, 0, first)
        for index, phase in enumerate(["down", "up", "mid", "down", "mid", "up", "mid", "down", "up", "down"]):
            attempt.append(index / 5, Observation("push-up", None, .95, phase, {}), .5)
        result = attempt.result(2)
        self.assertEqual(result["reps"], 2)
        self.assertEqual(result["start"], .2)
        self.assertEqual(result["end"], 1.6)

    def test_tracker_handles_detector_reordering(self):
        tracker = Tracker(1)
        pose = [[.2, .2, 0, .95] for _ in range(33)]
        other = [[.7, .2, 0, .95] for _ in range(33)]
        first = list(tracker.step(0, [pose, other]))
        second = list(tracker.step(.1, [other, pose]))
        self.assertEqual([item[0].id for item in first], [1, 2])
        self.assertEqual([item[0].id for item in second], [2, 1])


if __name__ == "__main__":
    unittest.main()
