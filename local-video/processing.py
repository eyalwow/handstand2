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

from media import POSE_BACKENDS, MediaPipePose, Paused, cut, encoder, sha256
from parallel import ChunkPool, resolve_workers
from recognition import SCANNER, Scanner, Tracker, candidate, geometry, prioritize
from store import dump, one, rows

CHUNK = 60
# accurate: every frame at the configured rate (the original pipeline).
# balanced/fast: a low-rate survey of the whole source, then the configured rate
# only around frames where a scanner rule or a supported static shape appears.
MODES = {
    "accurate": None,
    "balanced": {"survey_fps": 5, "refine_padding": 2.0},
    "fast": {"survey_fps": 4, "refine_padding": 1.5},
}
CANDIDATES = "candidates-v1"
POSE_FIELDS = ("backend", "model_sha256", "fps", "maximum", "people", "delegate", "chunk_seconds")
# Approximate share of a job's wall time per stage, for the progress bar and ETA.
STAGES = {"pose": (0, .80), "scan": (.80, .84), "actions": (.84, .90), "clips": (.90, 1)}
MOTION_COST = .12  # one motion chunk costs about this fraction of a pose chunk
TAIL = .25  # scan, hints and clip export after the pose stage, relative to pose time (re-measure)


def key(pose):
    return hashlib.sha256(dump(pose).encode()).hexdigest()[:24]


def base_pose(spec, fps=None):
    pose = {field: spec[field] for field in POSE_FIELDS}
    if fps:
        pose["fps"] = fps
    return pose


def configuration(model, fps=10, maximum=640, people=2, delegate="cpu", actions="off", mode="accurate"):
    if not model.is_file():
        raise ValueError("MediaPipe model missing. Run setup first.")
    if fps not in range(8, 31) or maximum not in range(320, 1281) or people not in range(1, 5):
        raise ValueError("Invalid pose configuration")
    if mode not in MODES:
        raise ValueError("Mode must be fast, balanced or accurate")
    pose = {
        "backend": MediaPipePose.id, "model_sha256": sha256(model), "fps": fps,
        "maximum": maximum, "people": people, "delegate": delegate, "chunk_seconds": CHUNK,
    }
    if MODES[mode]:
        if MODES[mode]["survey_fps"] >= fps:
            raise ValueError("The survey rate must be below --fps")
        # Accurate keeps the original key, so existing archives and caches still match.
        pose.update(mode=mode, candidates=CANDIDATES, **MODES[mode])
    return {**pose, "pose_key": key(pose), "scanner": SCANNER,
            "action_device": actions, "action_model": MODEL_ID if actions != "off" else None}


def windows(times, padding, duration):
    spans = []
    for timestamp in sorted(times):
        left, right = max(0, timestamp - padding), min(duration, timestamp + padding)
        if spans and left <= spans[-1][1] + padding:
            spans[-1][1] = max(spans[-1][1], right)
        else:
            spans.append([left, right])
    return spans


class Live:
    """Throughput and ETA in source seconds, written into the running job's stats."""

    def __init__(self, duration, workers):
        self.duration, self.workers = duration, workers
        self.started = time.monotonic()
        self.units = self.total = 0
        self.running = {}
        self.stage_started = self.started
        self.stage_units = 0

    def start(self, total, done=0):
        self.total, self.units, self.running = total, done, {}
        self.stage_started, self.stage_units = time.monotonic(), done

    def advance(self, units, key=None):
        self.running.pop(key, None)
        self.units += units

    def partial(self, key, units):
        self.running[key] = units

    def fraction(self):
        return min(1, (self.units + sum(self.running.values())) / max(self.total, 1e-9))

    def snapshot(self, stage, overall, busy):
        now = time.monotonic()
        elapsed = now - self.started
        eta = None
        if stage == "pose":
            running = sum(self.running.values())
            done = self.units + running - self.stage_units
            stage_elapsed = now - self.stage_started
            if stage_elapsed > 3 and done > 0:
                stage_eta = (self.total - self.units - running) * stage_elapsed / done
                eta = stage_eta + TAIL * (stage_elapsed + stage_eta)
        elif overall > .02:
            eta = elapsed / overall * (1 - overall)
        return {"live": {
            "stage": stage, "elapsed_s": round(elapsed, 1), "source_s": round(self.duration, 1),
            "speed_x": round(self.duration * overall / elapsed, 2) if elapsed > 3 and overall > .02 else None,
            "eta_s": round(eta) if eta is not None else None,
            "workers": busy, "max_workers": self.workers,
        }}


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
        for child in self.process.children(recursive=True):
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
    def __init__(self, archive, model, spec, workers=None):
        self.archive, self.model, self.spec = archive, model, spec
        self.workers = resolve_workers(workers)
        self.chunk_pool = None
        self.live = None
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

    def motion_file(self, video, offset):
        return self.archive.root / "motion" / video / f"motion-v2-{offset:08}.json.gz"

    def add_motion(self, job, info, scanner):
        for offset in range(0, math.ceil(info["duration"]), CHUNK):
            for timestamp, motion, cut_frame in self.read(self.motion_file(job["video"], offset)):
                scanner.collection.add_image(timestamp, motion, cut_frame)

    def pool(self):
        if self.chunk_pool is None:
            self.chunk_pool = ChunkPool(self.workers)
        return self.chunk_pool

    def close_pool(self):
        if self.chunk_pool is not None:
            self.chunk_pool.close()
            self.chunk_pool = None

    def extract(self, job, spec, source, info, check, publish):
        """Write every pose chunk of the job and every motion chunk of the video.

        Returns counters for the job stats. Each chunk is independent, so the
        pool may finish them in any order with the same files as a serial run.
        """
        duration = info["duration"]
        chunk = spec["chunk_seconds"]
        plan = [(index, offset, min(duration, offset + chunk))
                for index, offset in enumerate(range(0, math.ceil(duration), chunk))]
        pending = [item for item in plan if not self.chunk_file(job, item[0]).is_file()]
        common = {"source": str(source), "info": info, "model": str(self.model), "people": spec["people"],
                  "delegate": spec["delegate"], "maximum": spec["maximum"]}
        motion = [{"id": f"motion-{offset}", "kind": "motion", "offset": offset, "end": end,
                   "target": str(self.motion_file(job["video"], offset)), "cost": MOTION_COST * (end - offset),
                   "source": str(source), "info": info}
                  for _, offset, end in plan if not self.motion_file(job["video"], offset).is_file()]
        counters = {"reused_chunks": len(plan) - len(pending), "new_pose_frames": 0}
        live = self.live
        two_pass = bool(spec.get("survey_fps"))
        refine_fps = spec["fps"]
        if two_pass:
            # Survey and refinement each cost about frames x detector time.
            survey_fps = spec["survey_fps"]
            survey_key = key(base_pose(spec, survey_fps))
            survey_file = lambda index: (self.archive.root / "poses" / job["video"] / survey_key / f"{index:07}.json.gz")
            tasks = [{**common, "id": f"survey-{index}", "kind": "pose", "start": offset, "end": end,
                      "fps": survey_fps, "target": str(survey_file(index)), "cost": (end - offset) * survey_fps / refine_fps}
                     for index, offset, end in pending if not survey_file(index).is_file()]
        else:
            tasks = [{**common, "id": f"pose-{index}", "kind": "pose", "start": offset, "end": end, "fps": refine_fps,
                      "target": str(self.chunk_file(job, index)), "cost": end - offset}
                     for index, offset, end in pending]
        # Total work estimate, so the bar and ETA move evenly across both passes.
        total = sum(task["cost"] for task in tasks + motion)
        if two_pass:
            total += .35 * sum(end - offset for _, offset, end in pending)  # refined share, corrected below
        live.start(total)

        def done(task, result):
            live.advance(task["cost"], task["id"])
            if task["kind"] == "pose":
                counters["new_pose_frames"] += result["frames"]
            publish()

        def partial(task, timestamp):
            start = task.get("start", task.get("offset"))
            live.partial(task["id"], task["cost"] * min(1, max(0, (timestamp - start) / max(task["end"] - start, 1e-6))))
            publish()

        pool = self.pool()
        pool.run(tasks + motion, check, done, partial)
        if not two_pass:
            return counters
        # Refine: the configured rate around every survey frame a scanner rule could use.
        aspect = info["width"] / info["height"]
        times = [timestamp for index, _, _ in plan if survey_file(index).is_file()
                 for timestamp, poses in self.read(survey_file(index)) if candidate(poses, aspect)]
        spans = windows(times, spec["refine_padding"], duration)
        full_key = key(base_pose(spec))
        segments = {}
        refine = []
        for index, offset, end in pending:
            for left, right in spans:
                left, right = max(left, offset), min(right, end)
                if right - left <= 1e-6:
                    continue
                # Snap to the full-rate grid of the chunk so timestamps match an accurate run.
                left = offset + math.ceil((left - offset) * refine_fps - 1e-6) / refine_fps
                if right - left < 1 / refine_fps:
                    continue
                target = (self.archive.root / "poses" / job["video"] / full_key /
                          f"seg-{index:07}-{round(left * 1000):09}-{round(right * 1000):09}.json.gz")
                segments.setdefault(index, []).append((left, right, target))
                if not target.is_file():
                    refine.append({**common, "id": f"refine-{index}-{left}", "kind": "pose", "start": left,
                                   "end": right, "fps": refine_fps, "target": str(target), "cost": right - left})
        refined = sum(right - left for parts in segments.values() for left, right, _ in parts)
        live.total = live.units + sum(task["cost"] for task in refine)
        pool.run(refine, check, done, partial)
        for index, offset, end in pending:
            check()
            parts = segments.get(index, [])
            rows = [row for row in self.read(survey_file(index))
                    if not any(left - 1e-6 <= row[0] < right - 1e-6 for left, right, _ in parts)]
            for _, _, target in parts:
                rows.extend(self.read(target))
            rows.sort(key=lambda row: row[0])
            target = self.chunk_file(job, index)
            temporary = target.with_suffix(".partial")
            try:
                with gzip.open(temporary, "wt", encoding="utf-8", compresslevel=3) as output:
                    for row in rows:
                        output.write(dump(row) + "\n")
                temporary.replace(target)
            finally:
                temporary.unlink(missing_ok=True)
        counters.update(survey_fps=survey_fps, candidate_windows=len(spans),
                        refined_seconds=round(refined, 2), refined_fraction=round(refined / max(duration, 1e-6), 3))
        return counters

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
                low, high = STAGES["actions"]
                fraction = low + (high - low) * (index + 1) / len(selected)
                update("actions", fraction, self.live.snapshot("actions", fraction, 0) if self.live else None)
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
                        # Idle: release the worker processes and their memory.
                        self.close_pool()
                        self.wakeup.wait(timeout=1)
        except (OSError, RuntimeError) as error:
            self.failure = str(error)
            if once:
                raise
        finally:
            self.close_pool()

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
            duration = info["duration"]
            timings = {}
            lap = time.monotonic()
            chunk = spec["chunk_seconds"]
            self.live = Live(duration, self.workers)
            last_publish = 0

            def publish():
                nonlocal last_publish
                if time.monotonic() - last_publish < 1:
                    return
                last_publish = time.monotonic()
                low, high = STAGES["pose"]
                overall = low + (high - low) * self.live.fraction()
                busy = sum(worker.task is not None for worker in self.chunk_pool.workers) if self.chunk_pool else 0
                progress("pose", overall, self.live.snapshot("pose", overall, busy))

            counters = self.extract(job, spec, source, info, check, publish)
            pool_stats = {"workers_max": self.workers, "workers_peak": self.chunk_pool.peak_workers,
                          "memory_throttle_events": self.chunk_pool.throttled}
            timings["pose_seconds"] = round(time.monotonic() - lap, 3)
            lap = time.monotonic()
            scanner = Scanner(info, spec["fps"])
            self.add_motion(job, info, scanner)
            timings["motion_seconds"] = round(time.monotonic() - lap, 3)
            lap = time.monotonic()
            attempts = []
            pose_frames = visible_frames = 0
            progress("scan", STAGES["scan"][0], self.live.snapshot("scan", STAGES["scan"][0], 0))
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
                low, high = STAGES["scan"]
                fraction = low + (high - low) * (index + 1) / math.ceil(duration / chunk)
                progress("scan", fraction, self.live.snapshot("scan", fraction, 0))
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
                low, high = STAGES["clips"]
                fraction = low + (high - low) * .99 * (index + 1) / len(items)
                if time.monotonic() - last_publish >= 1 or index + 1 == len(items):
                    last_publish = time.monotonic()
                    progress("clips", fraction, self.live.snapshot("clips", fraction, 0))
            timings["clip_seconds"] = round(time.monotonic() - lap, 3)
            total = time.monotonic() - start_time
            stats = {
                **timings, **meter.report(), **action_stats, "source_seconds": duration, "wall_seconds": round(total, 3),
                "source_seconds_per_wall_second": round(duration / max(total, .001), 2),
                **counters, **pool_stats, "mode": spec.get("mode", "accurate"), "pose_frames": pose_frames,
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
