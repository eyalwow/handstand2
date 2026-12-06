"""Durable queue, pose checkpoints and reproducible scanner runs."""
from contextlib import contextmanager
import gzip
import hashlib
import json
import math
import os
import threading
import time

import psutil

from action_model import MODEL_ID, LocalActions

from media import POSE_BACKENDS, MediaPipePose, Paused, cut, encoder, motion_samples, sha256
from recognition import SCANNER, Scanner, Tracker, geometry, prioritize
from store import dump, one, rows

CHUNK = 60


def configuration(model, fps=10, maximum=640, people=2, delegate="cpu", actions="off"):
    if not model.is_file():
        raise ValueError("MediaPipe model missing. Run setup first.")
    if fps not in range(8, 31) or maximum not in range(320, 1281) or people not in range(1, 5):
        raise ValueError("Invalid pose configuration")
    pose = {
        "backend": MediaPipePose.id, "model_sha256": sha256(model), "fps": fps,
        "maximum": maximum, "people": people, "delegate": delegate, "chunk_seconds": CHUNK,
    }
    return {**pose, "pose_key": hashlib.sha256(dump(pose).encode()).hexdigest()[:24], "scanner": SCANNER,
            "action_device": actions, "action_model": MODEL_ID if actions != "off" else None}


@contextmanager
def worker_lock(path):
    with path.open("a+b") as stream:
        if os.name == "nt":
            import msvcrt
            if path.stat().st_size == 0:
                stream.write(b"1")
                stream.flush()
            stream.seek(0)
            try:
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as error:
                raise RuntimeError("Another worker is using this archive") from error
        else:
            import fcntl
            try:
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as error:
                raise RuntimeError("Another worker is using this archive") from error
        yield


class ResourceMeter:
    def __init__(self):
        self.process = psutil.Process()
        self.peak_rss = 0
        self.cpu_start = self.cpu()
        self.child_peaks = {}
        self.last_sample = 0

    def cpu(self):
        data = self.process.cpu_times()
        return data.user + data.system

    def sample(self, force=False):
        now = time.monotonic()
        if not force and now - self.last_sample < .5:
            return
        self.last_sample = now
        memory = self.process.memory_info().rss
        for child in self.process.children():
            try:
                memory += child.memory_info().rss
                data = child.cpu_times()
                self.child_peaks[child.pid] = data.user + data.system
            except psutil.NoSuchProcess:
                continue
        self.peak_rss = max(memory, self.peak_rss)

    def report(self):
        self.sample(force=True)
        return {
            "peak_sampled_rss_mib": round(self.peak_rss / 1048576, 1),
            "process_cpu_seconds": round(self.cpu() - self.cpu_start, 2),
            "sampled_child_cpu_seconds": round(sum(self.child_peaks.values()), 2),
        }


class Processor:
    def __init__(self, archive, model, spec):
        self.archive, self.model, self.spec = archive, model, spec
        self.stop = threading.Event()
        self.wakeup = threading.Event()
        self.failure = None

    def chunk_file(self, job, index):
        return self.archive.root / "poses" / job["video"] / job["pose_key"] / f"{index:07}.json.gz"

    @staticmethod
    def read(path):
        with gzip.open(path, "rt", encoding="utf-8") as stream:
            yield from map(json.loads, stream)

    def frames(self, job, duration, start=0, end=None):
        if end is None:
            end = duration
        chunk = json.loads(job["config"])["chunk_seconds"]
        for index in range(int(start // chunk), int(end // chunk) + 1):
            path = self.chunk_file(job, index)
            if path.is_file():
                for timecode, poses in self.read(path):
                    if start - 1e-6 <= timecode <= end + 1e-6:
                        yield timecode, poses

    def track_file(self, job, index):
        return self.chunk_file(job, index).with_name(f"track-{job['id']}-{index:07}.json.gz")

    def tracked_frames(self, job, info, start, end, track=None, want_angles=True):
        aspect = info["width"] / info["height"]
        chunk = json.loads(job["config"])["chunk_seconds"]
        indices = range(int(start // chunk), min(math.ceil(info["duration"] / chunk), int(end // chunk) + 1))
        if all(self.track_file(job, index).is_file() for index in indices):
            for index in indices:
                saved = self.read(self.track_file(job, index))
                for (timestamp, poses), mapping in zip(self.read(self.chunk_file(job, index)), saved, strict=True):
                    if start <= timestamp <= end:
                        yield self.display_frame(timestamp, poses, mapping, aspect, track, want_angles)
            return
        # Existing archives can still read pose checkpoints from older scans.
        tracker = Tracker(aspect)
        for timestamp, poses in self.frames(job, info["duration"], end=end):
            mapping = [(index, person.id) for person, _, index in tracker.step(timestamp, poses)]
            if timestamp >= start:
                yield self.display_frame(timestamp, poses, mapping, aspect, track, want_angles)

    @staticmethod
    def display_frame(timestamp, poses, mapping, aspect, track, want_angles):
        selected = []
        for index, person in mapping:
            if track is not None and track != person:
                continue
            pose = poses[index]
            shape = geometry(pose, aspect) if want_angles else None
            selected.append({"track": person, "points": pose, "angles": shape.angles if shape else {}})
        return {"t": timestamp, "people": selected}

    def add_motion(self, job, source, info, scanner, check, update):
        duration = info["duration"]
        folder = self.archive.root / "motion" / job["video"]
        folder.mkdir(parents=True, exist_ok=True)
        for offset in range(0, math.ceil(duration), CHUNK):
            check(force=True)
            end = min(duration, offset + CHUNK)
            path = folder / f"motion-v2-{offset:08}.json.gz"
            if not path.is_file():
                temporary = path.with_suffix(".partial")
                try:
                    with gzip.open(temporary, "wt", encoding="utf-8") as stream:
                        start = max(0, offset - .25)
                        for timestamp, motion, cut_frame in motion_samples(source, info, start, end, check):
                            if offset <= timestamp < end:
                                stream.write(dump((timestamp, motion, cut_frame)) + "\n")
                    check(force=True)
                    temporary.replace(path)
                finally:
                    temporary.unlink(missing_ok=True)
            for timestamp, motion, cut_frame in self.read(path):
                scanner.collection.add_image(timestamp, motion, cut_frame)
            update("motion", .67 + .13 * end / duration)

    def annotate_actions(self, job, spec, source, info, items, check, update):
        desired = spec.get("action_device", "off")
        if desired == "off":
            return {}
        result = {"action_model": MODEL_ID, "action_device_requested": desired, "action_windows": 0}
        selected = [item for item in items if item["kind"] in ("activity", "dynamic")
                    and item["end"] - item["start"] >= .8]
        if not selected:
            return result
        folder = self.archive.root / "actions" / job["video"] / MODEL_ID / desired
        folder.mkdir(parents=True, exist_ok=True)
        engine = None
        devices = set()
        try:
            for index, item in enumerate(selected):
                check(force=True)
                center = round((item["start"] + item["end"]) / 2, 3)
                cache = folder / f"{center:.3f}.json"
                if cache.is_file():
                    saved = json.loads(cache.read_text(encoding="utf-8"))
                else:
                    if engine is None:
                        engine = LocalActions(self.archive.root / "models" / MODEL_ID, desired)
                    predictions = engine.classify(source, info, center, check)
                    saved = {"predictions": predictions, "device": engine.device, "warning": engine.warning}
                    temporary = cache.with_suffix(".partial")
                    temporary.write_text(dump(saved), encoding="utf-8")
                    temporary.replace(cache)
                devices.add(saved["device"])
                if saved["warning"]:
                    result["action_warning"] = saved["warning"]
                item["scout"]["action"] = saved["predictions"]
                result["action_windows"] += bool(saved["predictions"])
                update("actions", .86 + .07 * (index + 1) / len(selected))
        except (RuntimeError, ValueError, ImportError, OSError) as error:
            result["action_error"] = str(error)[:300]
        result["action_devices"] = sorted(devices)
        return result

    def run(self, once=False):
        try:
            with worker_lock(self.archive.root / "worker.lock"):
                with self.archive.db(write=True) as db:
                    db.execute("UPDATE jobs SET state='queued' WHERE state='running' AND scanner=?", (SCANNER,))
                    db.execute("""
                        UPDATE jobs SET state='paused',error='Resume to scan this source with the current version'
                        WHERE state IN ('running','queued') AND scanner<>?
                    """, (SCANNER,))
                while not self.stop.is_set():
                    self.wakeup.clear()
                    with self.archive.db(write=True) as db:
                        job = one(db, "SELECT * FROM jobs WHERE state='queued' ORDER BY id LIMIT 1")
                        if job:
                            db.execute("UPDATE jobs SET state='running',error=NULL WHERE id=?", (job["id"],))
                    if job:
                        self.process(job)
                    elif once:
                        break
                    else:
                        self.wakeup.wait(timeout=1)
        except (OSError, RuntimeError) as error:
            self.failure = str(error)
            if once:
                raise

    def process(self, job):
        start_time = time.monotonic()
        meter = ResourceMeter()
        last_check = -1

        def check(force=False):
            nonlocal last_check
            meter.sample()
            now = time.monotonic()
            if self.stop.is_set():
                raise Paused()
            if force or now - last_check > .30:
                last_check = now
                with self.archive.db() as db:
                    state = one(db, "SELECT state FROM jobs WHERE id=?", (job["id"],))["state"]
                    if state != "running":
                        raise Paused()

        def progress(stage, fraction, stats=None):
            with self.archive.db(write=True) as db:
                db.execute("UPDATE jobs SET stage=?,progress=?,stats=coalesce(?,stats) WHERE id=?",
                           (stage, fraction, dump(stats) if stats else None, job["id"]))

        state, error = "done", None
        try:
            info = self.archive.video(job["video"])
            source = self.archive.source(info)
            spec = json.loads(job["config"])
            if spec["scanner"] != SCANNER or spec["backend"] not in POSE_BACKENDS:
                raise ValueError("This queued job targets a scanner/backend version unavailable in this checkout")
            if spec["model_sha256"] != sha256(self.model):
                raise ValueError("This job needs the original model file to resume")
            backend = POSE_BACKENDS[spec["backend"]](self.model, spec["people"], spec["delegate"])
            duration = info["duration"]
            sampled = reused = 0
            timings = {}
            lap = time.monotonic()
            chunk = spec["chunk_seconds"]
            for index, offset in enumerate(range(0, math.ceil(duration), chunk)):
                checkpoint = self.chunk_file(job, index)
                limit = min(duration, offset + chunk)
                check(force=True)
                if checkpoint.is_file():
                    reused += 1
                else:
                    checkpoint.parent.mkdir(parents=True, exist_ok=True)
                    temporary = checkpoint.with_suffix(".partial")
                    try:
                        with gzip.open(temporary, "wt", encoding="utf-8", compresslevel=3) as output:
                            for timestamp, poses in backend.extract(
                                source, info, offset, limit, spec["fps"], spec["maximum"], check
                            ):
                                output.write(dump((timestamp, poses)) + "\n")
                                if sampled % (spec["fps"] * 3) == 0:
                                    progress("pose", min(.66, .66 * timestamp / duration))
                                sampled += 1
                        check(force=True)
                        temporary.replace(checkpoint)
                    finally:
                        temporary.unlink(missing_ok=True)
                progress("pose", .66 * limit / duration)
            timings["pose_seconds"] = round(time.monotonic() - lap, 3)
            lap = time.monotonic()
            scanner = Scanner(info)
            self.add_motion(job, source, info, scanner, check, progress)
            timings["motion_seconds"] = round(time.monotonic() - lap, 3)
            lap = time.monotonic()
            attempts = []
            pose_frames = visible_frames = 0
            progress("scan", .81)
            for index in range(math.ceil(duration / chunk)):
                path = self.track_file(job, index)
                temporary = path.with_suffix(".partial")
                try:
                    with gzip.open(temporary, "wt", encoding="utf-8", compresslevel=3) as tracks:
                        for timestamp, poses in self.read(self.chunk_file(job, index)):
                            check()
                            attempts.extend(scanner.step(timestamp, poses))
                            tracks.write(dump(scanner.track_indices) + "\n")
                            visible_frames += bool(poses)
                            pose_frames += 1
                    check(force=True)
                    temporary.replace(path)
                finally:
                    temporary.unlink(missing_ok=True)
                progress("scan", .81 + .03 * (index + 1) / math.ceil(duration / chunk))
            if not pose_frames:
                raise ValueError("No video frames were decoded")
            attempts.extend(scanner.finish())
            prioritize(attempts)
            samples = list(scanner.collection.proposals(attempts))
            items = attempts + samples
            timings["scan_seconds"] = round(time.monotonic() - lap, 3)
            lap = time.monotonic()
            action_stats = self.annotate_actions(job, spec, source, info, items, check, progress)
            timings["action_seconds"] = round(time.monotonic() - lap, 3)
            lap = time.monotonic()
            rendered = 0
            encode_devices = []
            # Commit each deterministic proposal once; any review remains attached on retry.
            for index, item in enumerate(items):
                check(force=True)
                if item["priority"] >= 3:
                    clip_start, clip_end, path = self.archive.clip_window(info, item["start"] - 2, item["end"] + 2)
                    cut(source, info, clip_start, clip_end, path, check, on_encode=encode_devices.append)
                    rendered += 1
                fingerprint = {key: value for key, value in item.items() if key != "scout"}
                entry = {
                    **item, "job": job["id"], "angles": dump(item["angles"]), "scout": dump(item["scout"]),
                    "signature": hashlib.sha256(dump(fingerprint).encode()).hexdigest(),
                }
                with self.archive.db(write=True) as db:
                    db.execute("""
                        INSERT INTO clips(job,track,start,end,family,exercise,hint,evidence,kind,
                                          hold_start,hold_end,reps,angles,reason,signature,priority,scout)
                        VALUES(:job,:track,:start,:end,:family,:exercise,:hint,:evidence,:kind,
                               :hold_start,:hold_end,:reps,:angles,:reason,:signature,:priority,:scout)
                        ON CONFLICT(job,signature) DO UPDATE SET scout=excluded.scout
                    """, entry)
                progress("clips", .94 + .05 * (index + 1) / len(items))
            timings["clip_seconds"] = round(time.monotonic() - lap, 3)
            total = time.monotonic() - start_time
            stats = {
                **timings, **meter.report(), **action_stats, "source_seconds": duration, "wall_seconds": round(total, 3),
                "source_seconds_per_wall_second": round(duration / max(total, .001), 2),
                "reused_chunks": reused, "new_pose_frames": sampled, "pose_frames": pose_frames,
                "visible_pose_frames": visible_frames, "attempts": len(attempts), "unknown_samples": len(samples),
                "activity_windows": sum(item["kind"] == "activity" for item in samples),
                "coverage_windows": sum(item["kind"] == "coverage" for item in samples),
                "rendered_windows": rendered, "preferred_encoder": encoder()[0],
                "new_encodes": len(encode_devices), "actual_encoders": sorted(set(encode_devices)),
            }
            progress("done", 1, stats)
        except Paused:
            state = "paused"
        except Exception as exc:
            state, error = "error", str(exc)[:600]
        with self.archive.db(write=True) as db:
            db.execute("""
                UPDATE jobs SET state=CASE
                    WHEN ?='paused' AND state='paused' THEN 'paused'
                    WHEN ?='paused' AND (state='queued' OR ?) THEN 'queued'
                    ELSE ? END, error=?,elapsed=elapsed+? WHERE id=?
            """, (state, state, self.stop.is_set(), state, error, time.monotonic() - start_time, job["id"]))

    def pose_job(self, video, run=None):
        with self.archive.db() as db:
            return (one(db, "SELECT * FROM jobs WHERE video=? AND id=?", (video, run)) if run else
                    one(db, "SELECT * FROM jobs WHERE video=? AND state='done' ORDER BY id DESC LIMIT 1", (video,)))

    def jobs(self, page=0):
        with self.archive.db() as db:
            return rows(db, """
                SELECT j.*,v.duration,(SELECT name FROM imports WHERE video=j.video ORDER BY id LIMIT 1) AS name
                FROM jobs j JOIN videos v ON v.id=j.video ORDER BY j.id DESC LIMIT 60 OFFSET ?
            """, (60 * page,))
