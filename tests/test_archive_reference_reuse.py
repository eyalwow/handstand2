import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from archive_reference_reuse import scan_references, video_rosters


SCHEMA = """
CREATE TABLE athletes(id, split);
CREATE TABLE video_athletes(video, athlete);
CREATE TABLE videos(id, duration);
CREATE TABLE imports(video, rights);
CREATE TABLE catalog(id, family, variation);
CREATE TABLE coverage(id, video, athlete, start, end, complete);
CREATE TABLE truth(id, coverage, exercise, start, end, hold_start, hold_end, angles, outcome, side_view);
CREATE TABLE clips(id, hold_start, hold_end);
CREATE TABLE reviews(id, video, clip, exercise, start, end, hold_start, hold_end, outcome, status);
INSERT INTO athletes VALUES ('dev-person','dev'), ('test-person','test');
INSERT INTO video_athletes VALUES ('assisted','dev-person'), ('held-out','test-person'), ('manual','dev-person');
INSERT INTO videos VALUES ('assisted',15),('held-out',15),('manual',15),('unassigned',15);
INSERT INTO imports VALUES ('assisted','local analysis allowed'),('held-out','local analysis allowed'),
  ('manual','local analysis allowed'),('unassigned','local analysis allowed');
INSERT INTO catalog VALUES ('planche-tuck','planche','tuck'), ('front-lever-full','front-lever','full');
INSERT INTO coverage VALUES (1,'held-out','test-person',0,12,1);
INSERT INTO truth VALUES (12,1,'planche-tuck',1,4,2,3.6,'{"elbow":170}','completed',1),
  (13,1,'front-lever-full',6,9,7,9,'{}','completed',1);
INSERT INTO clips VALUES (21,4,7);
INSERT INTO reviews VALUES (31,'assisted',21,'planche-tuck',2,10,4,7,'uncertain','approved'),
  (32,'held-out',NULL,'planche-tuck',1,4,2,3.6,'completed','approved'),
  (33,'manual',NULL,'front-lever-full',2,10,4,7,'completed','approved'),
  (34,'unassigned',NULL,'planche-tuck',2,10,4,7,'completed','approved');
"""


def indexed(notes):
    return {n["reference"]:n for n in notes}


class ReuseTests(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(":memory:")
        self.db.row_factory=sqlite3.Row
        self.db.executescript(SCHEMA)
        self.db.execute("PRAGMA query_only=ON")

    def tearDown(self):
        self.db.close()

    def test_existing_reviews_are_reused_without_inheriting_automatic_numbers_or_test_leakage(self):
        notes, requests, _ = scan_references(self.db)
        notes = indexed(notes)
        self.assertEqual([x[0]["id"] for x in requests["test"]],["truth:12","truth:13"])
        self.assertEqual((requests["test"][0][0]["end"],requests["test"][1][0]["start"]),(5,5))
        self.assertIn("closed_independent_reference_required_for_test", notes["review:32"]["missing_or_unverified"])
        self.assertIn("verified_single_athlete_split", notes["review:34"]["missing_or_unverified"])
        self.assertIn("angle_side", notes["truth:12"]["missing_or_unverified"])
        by_id = {r[0]["id"]:r[3] for r in requests["dev-reviews"]}
        self.assertTrue(by_id["review:31"]["holdUnknown"])
        self.assertNotIn("hold",by_id["review:31"])
        self.assertIn("hold_start_manual_confirmation", notes["review:31"]["missing_or_unverified"])
        self.assertIn("hold_end_manual_confirmation", notes["review:31"]["missing_or_unverified"])
        self.assertEqual(by_id["review:33"]["hold"]["start"], 4)

    def test_only_missing_details_need_to_be_filled(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/"details.csv"
            path.write_text("reference,camera,angle_side,hold_verified\ntruth:12,side,left,\nreview:31,side,,yes\n")
            _,requests,_=scan_references(self.db,details_path=path)
            self.assertEqual(requests["test"][0][3]["angles"]["degrees"],{"elbow":170})
            assisted=next(r[3] for r in requests["dev-reviews"] if r[0]["id"]=="review:31")
            self.assertEqual(assisted["hold"]["end"],7)

    def test_roster_cannot_move_existing_athletes_between_splits(self):
        with self.assertRaisesRegex(ValueError,"both development and test"):
            video_rosters(self.db,{"unassigned":{"athlete":"test-person","split":"dev"}})


if __name__ == "__main__":
    unittest.main()
