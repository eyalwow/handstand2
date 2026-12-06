"""Local archive and independent reference annotations."""
from contextlib import contextmanager
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import subprocess
from tempfile import NamedTemporaryFile
from uuid import uuid4

from media import EXTENSIONS, probe
from local_paths import CREATE_NO_WINDOW

ROOT = Path(__file__).resolve().parent
SCHEMA = """
CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY, extension TEXT NOT NULL, duration REAL NOT NULL,
    width INTEGER NOT NULL, height INTEGER NOT NULL, stream INTEGER NOT NULL,
    bytes INTEGER NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY, video TEXT NOT NULL REFERENCES videos(id), name TEXT NOT NULL,
    origin TEXT NOT NULL, rights TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (video,name,origin,rights)
);
CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS catalog (
    id TEXT PRIMARY KEY, family TEXT NOT NULL, name TEXT NOT NULL, english TEXT NOT NULL,
    category TEXT NOT NULL REFERENCES categories(id), variation TEXT, equipment TEXT, assistance TEXT,
    app_engine TEXT, target INTEGER NOT NULL DEFAULT 3
);
CREATE TABLE IF NOT EXISTS athletes (
    id TEXT PRIMARY KEY, split TEXT NOT NULL CHECK (split IN ('dev','test'))
);
CREATE TABLE IF NOT EXISTS video_athletes (
    video TEXT NOT NULL REFERENCES videos(id), athlete TEXT NOT NULL REFERENCES athletes(id),
    PRIMARY KEY (video,athlete)
);
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY, video TEXT NOT NULL REFERENCES videos(id),
    scanner TEXT NOT NULL, config TEXT NOT NULL, pose_key TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'queued', stage TEXT NOT NULL DEFAULT 'queued',
    progress REAL NOT NULL DEFAULT 0, elapsed REAL NOT NULL DEFAULT 0,
    error TEXT, stats TEXT, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video,scanner,config)
);
CREATE TABLE IF NOT EXISTS clips (
    id INTEGER PRIMARY KEY, job INTEGER NOT NULL REFERENCES jobs(id),
    track INTEGER, start REAL NOT NULL, end REAL NOT NULL,
    family TEXT, exercise TEXT REFERENCES catalog(id), hint TEXT, evidence REAL,
    kind TEXT NOT NULL, hold_start REAL, hold_end REAL, reps INTEGER,
    angles TEXT NOT NULL, reason TEXT NOT NULL, signature TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 1, scout TEXT NOT NULL DEFAULT '{}',
    UNIQUE(job,signature)
);
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY, video TEXT NOT NULL REFERENCES videos(id),
    clip INTEGER UNIQUE REFERENCES clips(id), exercise TEXT REFERENCES catalog(id),
    start REAL NOT NULL, end REAL NOT NULL, hold_start REAL, hold_end REAL, reps INTEGER,
    status TEXT NOT NULL, outcome TEXT NOT NULL, technique TEXT NOT NULL,
    reviewer TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, entity INTEGER NOT NULL, payload TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS coverage (
    id INTEGER PRIMARY KEY, video TEXT NOT NULL REFERENCES videos(id),
    athlete TEXT NOT NULL REFERENCES athletes(id), start REAL NOT NULL, end REAL NOT NULL,
    reviewer TEXT NOT NULL, complete INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS truth (
    id INTEGER PRIMARY KEY, coverage INTEGER NOT NULL REFERENCES coverage(id),
    exercise TEXT NOT NULL REFERENCES catalog(id), start REAL NOT NULL, end REAL NOT NULL,
    hold_start REAL, hold_end REAL, reps INTEGER, angles TEXT NOT NULL,
    outcome TEXT NOT NULL, technique TEXT NOT NULL, side_view INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY, config TEXT NOT NULL, result TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS downloads (
    id INTEGER PRIMARY KEY, url TEXT NOT NULL, canonical TEXT NOT NULL UNIQUE,
    provider TEXT NOT NULL, quality INTEGER NOT NULL, rights TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0, total INTEGER, next_run REAL NOT NULL DEFAULT 0, error TEXT,
    video TEXT REFERENCES videos(id), processing_job INTEGER REFERENCES jobs(id),
    duplicate_content INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS downloads_queue ON downloads(state,next_run,id);
CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state,id);
CREATE INDEX IF NOT EXISTS jobs_video ON jobs(video);
CREATE INDEX IF NOT EXISTS clips_job_time ON clips(job,start);
CREATE INDEX IF NOT EXISTS clips_kind_confidence ON clips(kind,evidence);
CREATE INDEX IF NOT EXISTS reviews_status_exercise ON reviews(status,exercise);
CREATE INDEX IF NOT EXISTS coverage_video ON coverage(video,start,end);
CREATE INDEX IF NOT EXISTS truth_coverage ON truth(coverage);
"""


def one(db, sql, parameters=()):
    row = db.execute(sql, parameters).fetchone()
    return dict(row) if row is not None else None


def rows(db, sql, parameters=()):
    return [dict(row) for row in db.execute(sql, parameters)]


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False)


def required(value, field, size=300):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > size:
        raise ValueError(f"{field}: enter 1–{size} characters")
    return value.strip()


def number(value, field, minimum, maximum, integer=False):
    if isinstance(value, bool):
        raise ValueError(f"{field}: invalid number")
    try:
        result = float(value)
    except (ValueError, TypeError):
        raise ValueError(f"{field}: invalid number") from None
    if not math.isfinite(result) or not minimum <= result <= maximum or (integer and not result.is_integer()):
        raise ValueError(f"{field}: out of range")
    return int(result) if integer else result


def stable_id(value, field):
    value = required(value, field, 120).lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,119}", value):
        raise ValueError(f"{field}: use ASCII letters, numbers, underscore or hyphen")
    return value


def trimmed(data, duration, outer_start=0):
    start = number(data.get("start"), "start", outer_start, duration)
    end = number(data.get("end"), "end", start, duration)
    if end - start < .04:
        raise ValueError("End must be at least 0.04 seconds after start")
    return start, end


def label(data, maximum, minimum=0):
    start, end = trimmed(data, maximum, minimum)
    hold_start, hold_end = data.get("hold_start"), data.get("hold_end")
    if hold_start is not None or hold_end is not None:
        hold_start = number(hold_start, "hold start", start, end)
        hold_end = number(hold_end, "hold end", hold_start, end)
        if hold_start == hold_end:
            raise ValueError("Hold start and end must differ")
    reps = data.get("reps")
    if reps is not None:
        reps = number(reps, "reps", 0, 100000, integer=True)
    outcome = data.get("outcome", "uncertain")
    if outcome not in {"completed", "failed", "uncertain"}:
        raise ValueError("Invalid outcome")
    technique = data.get("technique", "")
    if not isinstance(technique, str) or len(technique) > 4000:
        raise ValueError("Technique notes exceed 4,000 characters")
    return start, end, hold_start, hold_end, reps, outcome, technique.strip()


class Archive:
    def __init__(self, root):
        self.root = Path(root).expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        for name in ("sources", "poses", "clips", "incoming", "motion", "actions"):
            (self.root / name).mkdir(exist_ok=True)
        self.database = self.root / "library.sqlite3"
        with self.db() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)
        with self.db(write=True) as db:
            clip_columns = {row["name"] for row in db.execute("PRAGMA table_info(clips)")}
            if "priority" not in clip_columns:
                db.execute("ALTER TABLE clips ADD COLUMN priority INTEGER NOT NULL DEFAULT 1")
            if "scout" not in clip_columns:
                db.execute("ALTER TABLE clips ADD COLUMN scout TEXT NOT NULL DEFAULT '{}'")
            if "side_view" not in {row["name"] for row in db.execute("PRAGMA table_info(truth)")}:
                db.execute("ALTER TABLE truth ADD COLUMN side_view INTEGER NOT NULL DEFAULT 0")
        self.sync_catalog()

    @contextmanager
    def db(self, write=False):
        db = sqlite3.connect(self.database, timeout=25)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def sync_catalog(self):
        result = subprocess.check_output(["node", str(ROOT / "app-engines.mjs"), "catalog"], timeout=30, creationflags=CREATE_NO_WINDOW)
        with self.db(write=True) as db:
            for item in json.loads(result):
                db.execute("INSERT OR IGNORE INTO categories VALUES(?,?)", (item["category"], item["category"]))
                db.execute("""
                    INSERT INTO catalog(id,family,name,english,category,variation,equipment,assistance,app_engine)
                    VALUES(:id,:family,:name,:english,:category,:variation,:equipment,:assistance,:appEngine)
                    ON CONFLICT(id) DO UPDATE SET family=excluded.family,name=excluded.name,english=excluded.english,
                    category=excluded.category,variation=excluded.variation,equipment=excluded.equipment,
                    assistance=excluded.assistance,app_engine=excluded.app_engine
                """, item)

    def video(self, video_id, db=None):
        if db is not None:
            match = one(db, "SELECT * FROM videos WHERE id=?", (video_id,))
            if match is None:
                raise LookupError("Video not found")
            return match
        with self.db() as connection:
            return self.video(video_id, connection)

    def source(self, video):
        return self.root / "sources" / (video["id"] + video["extension"])

    def accept_source(self, stream, name, origin, rights, spec):
        name = required(name, "file name", 1024).replace("\\", "/")
        origin = required(origin, "source", 4096)
        rights = required(rights, "permission", 1200)
        extension = Path(name).suffix.lower()
        if extension not in EXTENSIONS:
            raise ValueError(f"Unsupported video extension: {extension}")
        digest = hashlib.sha256()
        size = 0
        temporary = None
        try:
            with NamedTemporaryFile(dir=self.root / "incoming", suffix=extension, delete=False) as output:
                temporary = Path(output.name)
                while data := stream.read(1024 * 1024):
                    digest.update(data)
                    output.write(data)
                    size += len(data)
            video_id = digest.hexdigest()
            with self.db() as db:
                exists = one(db, "SELECT * FROM videos WHERE id=?", (video_id,))
            info = exists or probe(temporary)
            with self.db(write=True) as db:
                exists = one(db, "SELECT * FROM videos WHERE id=?", (video_id,))
                if not exists:
                    video = {"id": video_id, "extension": extension, "bytes": size, **info}
                    temporary.replace(self.source(video))
                    db.execute("""
                        INSERT INTO videos(id,extension,duration,width,height,stream,bytes)
                        VALUES(:id,:extension,:duration,:width,:height,:stream,:bytes)
                    """, video)
                db.execute("INSERT OR IGNORE INTO imports(video,name,origin,rights) VALUES(?,?,?,?)",
                           (video_id, name, origin, rights))
                job = self.queue(db, video_id, spec)
                return {"video": video_id, "job": job, "duplicate": bool(exists)}
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)

    def queue(self, db, video, spec):
        self.video(video, db)
        config = dump(spec)
        db.execute("INSERT OR IGNORE INTO jobs(video,scanner,config,pose_key) VALUES(?,?,?,?)",
                   (video, spec["scanner"], config, spec["pose_key"]))
        return one(db, "SELECT id FROM jobs WHERE video=? AND scanner=? AND config=?",
                   (video, spec["scanner"], config))["id"]

    def catalog(self, db):
        return rows(db, """
            SELECT c.*,coalesce(t.total,0) AS verified_clips,coalesce(t.sources,0) AS approved_videos,
                   max(c.target-coalesce(t.sources,0),0) AS missing
            FROM catalog c
            LEFT JOIN (
                SELECT exercise,count(*) total,count(DISTINCT video) sources
                FROM reviews WHERE status='approved' GROUP BY exercise
            ) t ON t.exercise=c.id
            ORDER BY c.name
        """)

    def add_category(self, data):
        category = stable_id(data.get("id"), "category ID")
        name = required(data.get("name"), "category name", 150)
        with self.db(write=True) as db:
            db.execute("INSERT INTO categories VALUES(?,?)", (category, name))

    def add_exercise(self, data):
        exercise = stable_id(data.get("id"), "exercise ID")
        name = required(data.get("name"), "exercise name", 150)
        category = stable_id(data.get("category"), "category")
        family = stable_id(data.get("family") or exercise, "family")
        variation = data.get("variation") or None
        if variation:
            variation = stable_id(variation, "variation")
        with self.db(write=True) as db:
            db.execute("""
                INSERT INTO catalog(id,family,name,english,category,variation)
                VALUES(?,?,?,'',?,?)
            """, (exercise, family, name, category, variation))

    def roster(self, video, people, split):
        if split not in ("dev", "test") or not isinstance(people, list) or not people:
            raise ValueError("Provide all athlete codes and a development or test split")
        people = sorted({stable_id(person, "athlete code") for person in people})
        with self.db(write=True) as db:
            self.video(video, db)
            previous = rows(db, "SELECT athlete FROM video_athletes WHERE video=? ORDER BY athlete", (video,))
            if [row["athlete"] for row in previous] != people and one(
                db, "SELECT id FROM coverage WHERE video=?", (video,)
            ):
                raise ValueError("Roster is locked once independent review starts")
            for person in people:
                previous_split = one(db, "SELECT split FROM athletes WHERE id=?", (person,))
                if previous_split and previous_split["split"] != split:
                    raise ValueError(f"Athlete {person} already belongs to {previous_split['split']}")
                db.execute("INSERT OR IGNORE INTO athletes VALUES(?,?)", (person, split))
            db.execute("DELETE FROM video_athletes WHERE video=?", (video,))
            db.executemany("INSERT INTO video_athletes VALUES(?,?)", [(video, person) for person in people])

    def update_review(self, data, clip=None, review_id=None):
        with self.db(write=True) as db:
            existing = None
            if clip is not None:
                detail = one(db, "SELECT j.video FROM clips c JOIN jobs j ON j.id=c.job WHERE c.id=?", (clip,))
                if detail is None:
                    raise LookupError("Clip not found")
                video_id = detail["video"]
                existing = one(db, "SELECT * FROM reviews WHERE clip=?", (clip,))
            elif review_id is not None:
                existing = one(db, "SELECT * FROM reviews WHERE id=? AND clip IS NULL", (review_id,))
                if existing is None:
                    raise LookupError("Manual clip not found")
                video_id = existing["video"]
            else:
                video_id = data.get("video")
            video = self.video(video_id, db)
            value = label(data, video["duration"])
            status = data.get("status")
            exercise = data.get("exercise") or None
            if status not in ("pending", "approved", "rejected") or (status == "approved" and not exercise):
                raise ValueError("Approved clips need an exercise")
            reviewer = required(data.get("reviewer"), "reviewer", 120)
            parameters = (exercise, *value[:5], status, *value[5:], reviewer)
            if existing:
                if data.get("revision") != existing["revision"]:
                    raise ValueError("This review changed. Reload it and save again.")
                db.execute("""
                    UPDATE reviews SET exercise=?,start=?,end=?,hold_start=?,hold_end=?,reps=?,
                    status=?,outcome=?,technique=?,reviewer=?,revision=revision+1 WHERE id=?
                """, (*parameters, existing["id"]))
                review_id = existing["id"]
            else:
                review_id = db.execute("""
                    INSERT INTO reviews(video,clip,exercise,start,end,hold_start,hold_end,reps,status,outcome,technique,reviewer)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                """, (video_id, clip, *parameters)).lastrowid
            result = one(db, "SELECT * FROM reviews WHERE id=?", (review_id,))
            self.log(db, "review", review_id, result)
            return result

    def start_coverage(self, data):
        video_id = data.get("video")
        reviewer = required(data.get("reviewer"), "independent reviewer", 120)
        if data.get("independent") is not True:
            raise ValueError("Confirm that this annotation is independent and every attempt will be marked")
        with self.db(write=True) as db:
            video = self.video(video_id, db)
            start, end = trimmed(data, video["duration"])
            athletes = rows(db, "SELECT athlete FROM video_athletes WHERE video=?", (video_id,))
            if len(athletes) != 1:
                raise ValueError("Reference assessment needs a declared single-athlete source")
            if one(db, "SELECT id FROM coverage WHERE video=? AND start<? AND end>?", (video_id, end, start)):
                raise ValueError("Reference windows cannot overlap for the same video")
            coverage = db.execute(
                "INSERT INTO coverage(video,athlete,start,end,reviewer) VALUES(?,?,?,?,?)",
                (video_id, athletes[0]["athlete"], start, end, reviewer),
            ).lastrowid
            self.log(db, "coverage", coverage, one(db, "SELECT * FROM coverage WHERE id=?", (coverage,)))
            return coverage

    def reference(self, coverage_id, data, reference_id=None):
        with self.db(write=True) as db:
            coverage = one(db, "SELECT * FROM coverage WHERE id=?", (coverage_id,))
            if coverage is None:
                raise LookupError("Reference window not found")
            if coverage["complete"]:
                raise ValueError("Completed reference windows are frozen")
            values = label(data, coverage["end"], coverage["start"])
            exercise = required(data.get("exercise"), "exercise")
            angles = data.get("angles", {})
            if not isinstance(angles, dict) or len(angles) > 25:
                raise ValueError("Invalid angle reference")
            angles = {stable_id(key, "angle key"): number(value, key, 0, 180) for key, value in angles.items()}
            parameters = (exercise, *values[:5], dump(angles), *values[5:], int(data.get("side_view") is True))
            if reference_id is None:
                reference_id = db.execute("""
                    INSERT INTO truth(coverage,exercise,start,end,hold_start,hold_end,reps,angles,outcome,technique,side_view)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?)
                """, (coverage_id, *parameters)).lastrowid
            else:
                cursor = db.execute("""
                    UPDATE truth SET exercise=?,start=?,end=?,hold_start=?,hold_end=?,reps=?,angles=?,outcome=?,technique=?,side_view=?
                    WHERE id=? AND coverage=?
                """, (*parameters, reference_id, coverage_id))
                if not cursor.rowcount:
                    raise LookupError("Reference attempt not found")
            result = one(db, "SELECT * FROM truth WHERE id=?", (reference_id,))
            self.log(db, "truth", reference_id, result)
            return result

    def finish_coverage(self, coverage_id):
        with self.db(write=True) as db:
            if not db.execute("UPDATE coverage SET complete=1 WHERE id=? AND complete=0", (coverage_id,)).rowcount:
                raise ValueError("Reference window missing or already closed")
            self.log(db, "coverage", coverage_id, one(db, "SELECT * FROM coverage WHERE id=?", (coverage_id,)))

    @staticmethod
    def log(db, kind, entity, payload):
        db.execute("INSERT INTO audit(kind,entity,payload) VALUES(?,?,?)", (kind, entity, dump(payload)))

    def clip_window(self, video, start, end):
        start, end = max(0, start), min(video["duration"], end)
        signature = hashlib.sha256(f"{start:.6f}:{end:.6f}".encode()).hexdigest()[:24]
        return start, end, self.root / "clips" / video["id"] / (signature + ".mp4")
