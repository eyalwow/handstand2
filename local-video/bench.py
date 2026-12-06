"""Black-box benchmark for the local archive pipeline.

Runs ``server.py import --run`` from any checkout (baseline or candidate) on
authorized local videos inside a throw-away archive, and samples the process
tree: wall time, peak RSS of the tool itself, CPU time, system CPU and Intel
GPU engine utilisation (Windows performance counters). Writes the job stats
and every detected attempt so runs can be compared with ``bench.py compare``.

Results contain timings and attempt boundaries only: no frames, landmarks or
file names. Keep result files outside Git anyway if sources are private.
"""
import argparse
import csv
import io
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time

import psutil

HERE = Path(__file__).resolve().parent


class GpuSampler:
    """Sum of '\\GPU Engine(*)\\Utilization Percentage' per engine type, via typeperf."""

    def __init__(self, interval=1):
        self.samples = []
        self.process = None
        if os.name != "nt" or not shutil.which("typeperf"):
            return
        self.process = subprocess.Popen(
            ["typeperf", r"\GPU Engine(*)\Utilization Percentage", "-si", str(interval)],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, errors="replace",
        )
        self.thread = threading.Thread(target=self.read, daemon=True)
        self.thread.start()

    def read(self):
        header = None
        for line in self.process.stdout:
            if not line.startswith('"'):
                continue
            row = next(csv.reader(io.StringIO(line)))
            if header is None:
                header = row
                continue
            totals = {}
            for name, value in zip(header[1:], row[1:]):
                kind = name.rsplit("engtype_", 1)[-1].split(")")[0] if "engtype_" in name else "other"
                try:
                    totals[kind] = totals.get(kind, 0) + float(value)
                except ValueError:
                    pass
            self.samples.append(totals)

    def stop(self):
        if not self.process:
            return {}
        self.process.terminate()
        self.process.wait(5)
        kinds = {kind for sample in self.samples for kind in sample}
        return {kind: {"mean": round(sum(s.get(kind, 0) for s in self.samples) / max(1, len(self.samples)), 1),
                       "max": round(max((s.get(kind, 0) for s in self.samples), default=0), 1)}
                for kind in sorted(kinds)}


def tree(process):
    try:
        return [process, *process.children(recursive=True)]
    except psutil.NoSuchProcess:
        return []


def run(args):
    code = Path(args.code).resolve()
    python = Path(args.python or sys.executable)
    root = Path(tempfile.mkdtemp(prefix="movalyt-bench-", dir=args.scratch))
    models = root / "models"
    models.mkdir(parents=True)
    shutil.copy2(args.model, models / "pose_landmarker_full.task")
    command = [str(python), str(code / "server.py"), "--data", str(root), *args.extra,
               "import", *map(str, args.video), "--origin", "benchmark", "--rights", "authorized local benchmark", "--run"]
    environment = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    psutil.cpu_percent(None)
    gpu = GpuSampler()
    started = time.perf_counter()
    process = psutil.Popen(command, cwd=code, env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    stderr = []
    threading.Thread(target=lambda: stderr.extend(process.stderr), daemon=True).start()
    peak_rss = peak_procs = 0
    cpu_by_pid = {}
    system_cpu = []
    while process.poll() is None:
        members = tree(process)
        rss = 0
        for member in members:
            try:
                rss += member.memory_info().rss
                times = member.cpu_times()
                cpu_by_pid[member.pid] = times.user + times.system
            except psutil.NoSuchProcess:
                continue
        peak_rss = max(peak_rss, rss)
        peak_procs = max(peak_procs, len(members))
        system_cpu.append(psutil.cpu_percent(None))
        time.sleep(.5)
    wall = time.perf_counter() - started
    gpu_usage = gpu.stop()
    database = sqlite3.connect(root / "library.sqlite3")
    database.row_factory = sqlite3.Row
    jobs = [dict(row) for row in database.execute("SELECT j.id,j.state,j.error,j.stats,v.duration FROM jobs j JOIN videos v ON v.id=j.video ORDER BY j.id")]
    clips = [dict(row) for row in database.execute("""
        SELECT c.job,c.track,c.start,c.end,c.family,c.exercise,c.hint,c.kind,c.hold_start,c.hold_end,c.reps,
               c.priority,c.evidence FROM clips c ORDER BY c.job,c.start""")]
    database.close()
    source_seconds = sum(job["duration"] for job in jobs)
    result = {
        "label": args.label, "code": str(code), "extra": args.extra, "returncode": process.returncode,
        "wall_seconds": round(wall, 2), "source_seconds": round(source_seconds, 2),
        "x_realtime": round(source_seconds / wall, 2),
        "peak_tool_rss_mib": round(peak_rss / 2**20), "peak_processes": peak_procs,
        "cpu_seconds_sampled": round(sum(cpu_by_pid.values()), 1),
        "avg_cores_busy": round(sum(cpu_by_pid.values()) / wall, 2),
        "system_cpu_percent_mean": round(sum(system_cpu) / max(1, len(system_cpu)), 1),
        "gpu_engine_percent": gpu_usage,
        "jobs": [{**{k: job[k] for k in ("id", "state", "error", "duration")},
                  "stats": json.loads(job["stats"]) if job["stats"] else None} for job in jobs],
        "attempts": [clip for clip in clips if clip["kind"] in ("static", "dynamic", "possible-failure")],
        "proposals": len(clips),
        "stderr_tail": b"".join(stderr)[-600:].decode(errors="replace") if process.returncode else "",
    }
    if not args.keep:
        shutil.rmtree(root, ignore_errors=True)
    else:
        result["archive"] = str(root)
    Path(args.out).write_text(json.dumps(result, indent=1), encoding="utf-8")
    print(json.dumps({key: result[key] for key in ("label", "returncode", "wall_seconds", "source_seconds", "x_realtime",
                                                   "peak_tool_rss_mib", "avg_cores_busy", "system_cpu_percent_mean",
                                                   "gpu_engine_percent", "proposals")}))
    print("attempts:", len(result["attempts"]), "errors:", [job["error"] for job in result["jobs"] if job["error"]])


def overlap(a, b):
    inter = min(a["end"], b["end"]) - max(a["start"], b["start"])
    union = max(a["end"], b["end"]) - min(a["start"], b["start"])
    return max(0, inter) / union if union > 0 else 0


def compare(args):
    """Agreement of a candidate run with a reference run (normally the baseline, not human truth)."""
    reference = json.loads(Path(args.reference).read_text(encoding="utf-8"))
    candidate = json.loads(Path(args.candidate).read_text(encoding="utf-8"))
    by_duration = lambda run: {round(job["duration"], 2): job["id"] for job in run["jobs"]}
    ref_jobs, cand_jobs = by_duration(reference), by_duration(candidate)
    matched, missed, boundary, hold = [], [], [], []
    used = set()
    for duration, ref_job in ref_jobs.items():
        cand_job = cand_jobs.get(duration)
        ref_items = [a for a in reference["attempts"] if a["job"] == ref_job]
        cand_items = [(i, a) for i, a in enumerate(candidate["attempts"]) if a["job"] == cand_job]
        for item in ref_items:
            best = max(((overlap(item, c), i, c) for i, c in cand_items
                        if i not in used and c["family"] == item["family"]), default=(0, None, None))
            if best[0] >= args.iou:
                used.add(best[1])
                matched.append(item)
                boundary.append(max(abs(item["start"] - best[2]["start"]), abs(item["end"] - best[2]["end"])))
                if item["hold_start"] is not None and best[2]["hold_start"] is not None:
                    hold.append(abs((item["hold_end"] - item["hold_start"]) - (best[2]["hold_end"] - best[2]["hold_start"])))
            else:
                missed.append({k: item[k] for k in ("start", "end", "family", "kind")} | {"duration": duration})
    extra = [a for i, a in enumerate(candidate["attempts"]) if i not in used]
    def stats(values):
        values = sorted(values)
        if not values:
            return None
        return {"median": round(values[len(values) // 2], 3), "p90": round(values[int(.9 * (len(values) - 1))], 3),
                "max": round(values[-1], 3)}
    report = {
        "reference": reference["label"], "candidate": candidate["label"], "iou": args.iou,
        "reference_attempts": len(reference["attempts"]), "candidate_attempts": len(candidate["attempts"]),
        "matched": len(matched), "missed": len(missed), "extra": len(extra),
        "recall_vs_reference": round(len(matched) / max(1, len(reference["attempts"])), 3),
        "precision_vs_reference": round(len(matched) / max(1, len(candidate["attempts"])), 3),
        "boundary_error_s": stats(boundary), "hold_duration_error_s": stats(hold),
        "missed_by_family": {}, "speedup": round(reference["wall_seconds"] / candidate["wall_seconds"], 2),
        "missed_examples": missed[:12],
    }
    for item in missed:
        report["missed_by_family"][item["family"]] = report["missed_by_family"].get(item["family"], 0) + 1
    print(json.dumps(report, indent=1))


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    runner = commands.add_parser("run")
    runner.add_argument("--code", default=str(HERE))
    runner.add_argument("--python")
    runner.add_argument("--model", required=True, type=Path)
    runner.add_argument("--video", type=Path, action="append", required=True)
    runner.add_argument("--label", required=True)
    runner.add_argument("--out", required=True)
    runner.add_argument("--scratch")
    runner.add_argument("--keep", action="store_true")
    runner.add_argument("extra", nargs="*", help="global server.py options, after --")
    comparison = commands.add_parser("compare")
    comparison.add_argument("reference")
    comparison.add_argument("candidate")
    comparison.add_argument("--iou", type=float, default=.3)
    args = parser.parse_args()
    run(args) if args.command == "run" else compare(args)


if __name__ == "__main__":
    main()
