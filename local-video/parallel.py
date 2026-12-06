"""Bounded, memory-aware pool of chunk_worker processes.

Pose chunks are independent by design (each starts a fresh landmarker), so
running them concurrently produces the same checkpoints as the sequential
loop. The pool only adds a worker while the machine keeps a free-memory
reserve, runs workers below normal priority, and kills the whole process tree
(worker and its FFmpeg) on pause.
"""
from collections import deque
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading
import time

import psutil

from local_paths import CREATE_NO_WINDOW

HERE = Path(__file__).resolve().parent
# Measured on Windows 11 / MediaPipe 0.10.21: one worker with its FFmpeg
# decoder peaks around 250 MiB (8 workers: 2050 MiB tree incl. server); keep headroom.
WORKER_MIB = int(os.environ.get("MOVALYT_WORKER_MIB", 400))
RESERVE_MIB = int(os.environ.get("MOVALYT_MEMORY_RESERVE_MIB", 1536))


def auto_workers():
    """One MediaPipe CPU landmarker uses about one core; FFmpeg decoding adds
    roughly a third of a core per worker. Leave a core for the UI and OS."""
    physical = psutil.cpu_count(logical=False) or 2
    logical = psutil.cpu_count(logical=True) or physical
    memory = psutil.virtual_memory().total // 2**20
    by_memory = max(1, (memory - 4096) // WORKER_MIB)
    # Capped at 4: measured 8 workers peaked at ~2 GB tool RSS on a 16 GB laptop that
    # already runs near capacity; reliability over the last increments of speed.
    return int(max(1, min(physical - 1, logical * 2 // 3, by_memory, 4)))


def resolve_workers(value):
    if value in (None, "auto", 0, "0"):
        return auto_workers()
    count = int(value)
    if not 1 <= count <= 16:
        raise ValueError("--workers must be auto or 1..16")
    return count


def kill_tree(process):
    try:
        parent = psutil.Process(process.pid)
        members = parent.children(recursive=True) + [parent]
    except psutil.NoSuchProcess:
        return
    for member in members:
        try:
            member.kill()
        except psutil.NoSuchProcess:
            pass
    psutil.wait_procs(members, timeout=5)


class Worker:
    def __init__(self, results):
        self.process = subprocess.Popen(
            [sys.executable, "-u", str(HERE / "chunk_worker.py")], cwd=HERE,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding="utf-8", creationflags=CREATE_NO_WINDOW,
        )
        self.task = None
        self.reader = threading.Thread(target=self.read, args=(results,), daemon=True)
        self.reader.start()

    def read(self, results):
        for line in self.process.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if isinstance(message, dict) and "id" in message:
                results.put((self, message))
        results.put((self, None))

    def send(self, task):
        self.task = task
        self.process.stdin.write(json.dumps(task) + "\n")
        self.process.stdin.flush()

    def close(self):
        if self.process.poll() is None:
            kill_tree(self.process)


class ChunkPool:
    def __init__(self, workers):
        self.limit = workers
        self.workers = []
        self.results = queue.Queue()
        self.throttled = 0
        self.peak_workers = 0

    def allowed(self, busy):
        if busy == 0:
            return 1
        available = psutil.virtual_memory().available // 2**20
        room = (available - RESERVE_MIB) // WORKER_MIB
        if busy + room < self.limit and busy < self.limit:
            self.throttled += 1
        return max(1, min(self.limit, busy + room))

    def run(self, tasks, check, done, partial=lambda task, timestamp: None):
        """Run tasks (dicts with a unique 'id'); call done(task, result) as each finishes
        and partial(task, source_timestamp) about once a second while it runs.

        check() is called frequently and may raise to pause: every worker is then killed.
        """
        pending = deque(tasks)
        busy = {}
        try:
            while pending or busy:
                check()
                idle = [worker for worker in self.workers if worker.task is None and worker.process.poll() is None]
                while pending and len(busy) < self.allowed(len(busy)):
                    if not idle:
                        if len(self.workers) >= self.limit:
                            break
                        self.workers.append(Worker(self.results))
                        idle = [self.workers[-1]]
                    worker = idle.pop()
                    task = pending.popleft()
                    worker.send(task)
                    busy[task["id"]] = task
                self.peak_workers = max(self.peak_workers, len(busy))
                try:
                    worker, result = self.results.get(timeout=.2)
                except queue.Empty:
                    continue
                if result is not None and "partial" in result:
                    if worker.task is not None:
                        partial(worker.task, result["partial"])
                    continue
                task, worker.task = worker.task, None
                if result is None:
                    self.workers.remove(worker)
                    if task is not None:
                        raise RuntimeError("A processing worker exited unexpectedly")
                    continue
                busy.pop(task["id"], None)
                if not result["ok"]:
                    raise ValueError(result["error"])
                done(task, result)
        except BaseException:
            self.close()
            # Killed workers cannot clean up; their temporaries are never read as checkpoints.
            for task in busy.values():
                target = Path(task["target"])
                for leftover in target.parent.glob(target.name + ".*.partial"):
                    leftover.unlink(missing_ok=True)
            raise

    def close(self):
        for worker in self.workers:
            worker.close()
        self.workers = []
        self.results = queue.Queue()
