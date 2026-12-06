"""Child process that extracts pose or image-motion checkpoints for one chunk at a time.

Protocol: one JSON task per stdin line, one JSON result per stdout line. Each
task writes its checkpoint to ``<target>.<pid>.partial`` and renames it, so a
killed worker never leaves a file that looks complete. The checkpoint format
is exactly the one the sequential pipeline writes.
"""
import gzip
import json
import os
from pathlib import Path
import sys
import time

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))


def lower_priority():
    try:
        import psutil
        process = psutil.Process()
        process.nice(psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 10)
    except (ImportError, OSError, AttributeError):
        pass


def dump(value):
    # Must match store.dump so checkpoints are byte-identical to sequential runs.
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False)


def never():
    return None


# Protocol channel: a private copy of the original stdout. Native libraries
# (TFLite, absl) may print to fd 1, which main() redirects to stderr.
CHANNEL = None


def send(message):
    CHANNEL.write(json.dumps(message) + "\n")
    CHANNEL.flush()


def report(task, row):
    send({"id": task["id"], "partial": row[0]})


def write(task, rows):
    target = Path(task["target"])
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(f"{target.name}.{os.getpid()}.partial")
    count = visible = 0
    last = time.monotonic()
    try:
        with gzip.open(temporary, "wt", encoding="utf-8", compresslevel=3) as output:
            for row in rows:
                output.write(dump(row) + "\n")
                count += 1
                visible += bool(row[1]) if isinstance(row[1], list) else 0
                if time.monotonic() - last >= 1:
                    last = time.monotonic()
                    report(task, row)
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    return count, visible


def pose(task):
    from media import MediaPipePose

    backend = MediaPipePose(Path(task["model"]), task["people"], task["delegate"])
    rows = backend.extract(Path(task["source"]), task["info"], task["start"], task["end"],
                           task["fps"], task["maximum"], never)
    return write(task, rows)


def motion(task):
    from media import motion_samples

    offset, end = task["offset"], task["end"]
    start = max(0, offset - .25)
    rows = ((timestamp, moving, cut) for timestamp, moving, cut in
            motion_samples(Path(task["source"]), task["info"], start, end, never)
            if offset <= timestamp < end)
    return write(task, rows)


def main():
    global CHANNEL
    CHANNEL = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    lower_priority()
    for line in sys.stdin:
        task = json.loads(line)
        started = time.perf_counter()
        try:
            frames, visible = {"pose": pose, "motion": motion}[task["kind"]](task)
            result = {"ok": True, "frames": frames, "visible": visible}
        except Exception as error:  # reported to the parent, which fails the job
            result = {"ok": False, "error": f"{type(error).__name__}: {error}"[:500]}
        result.update(id=task["id"], seconds=round(time.perf_counter() - started, 3))
        send(result)


if __name__ == "__main__":
    main()
