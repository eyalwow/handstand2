#!/usr/bin/env python3
"""Select and stage a rights-reviewed MOVALYT benchmark outside the repository."""
import argparse
from collections import Counter, defaultdict, deque
from contextlib import closing
import csv
import hashlib
import json
import math
import os
from pathlib import Path
import random
import re
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

FAMILIES = ("handstand", "planche", "front-lever")
CAMERAS = {"side", "oblique", "front", "unclear"}
HORIZONTAL_SHAPES = {"tuck", "advanced-tuck", "super-advanced-tuck", "one-leg", "straddle", "full"}
ANGLE_KEYS = {"elbow", "shoulder", "hip", "knee"}
HANDSTAND_SHAPES = {"standard", "tuck", "pike", "stag", "split-or-straddle"}
REPO = Path(__file__).resolve().parents[1]


def connect(root):
    database = root / "library.sqlite3"
    if not database.is_file():
        raise ValueError("library.sqlite3 was not found in the specified archive")
    db = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA query_only=ON")
    return db


def outside_repo_and_archive(path, archive):
    path = path.resolve()
    if path.is_relative_to(REPO) or path.is_relative_to(archive):
        raise ValueError("Put benchmark files outside the checkout and archive")
    return path


def write_csv(path, columns, entries):
    with path.open("x", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(file, fieldnames=columns)
        writer.writeheader()
        for entry in entries:
            writer.writerow({key: excel_cell(entry.get(key)) for key in columns})


def excel_cell(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def read_csv(path, required):
    with path.open(newline="", encoding="utf-8-sig") as file:
        reader = csv.DictReader(file)
        if not required.issubset(reader.fieldnames or ()):
            raise ValueError("Missing columns in " + path.name + ": " + ", ".join(sorted(required)))
        return list(reader)


def yes(value):
    return (value or "").strip().lower() == "yes"


def permission_form(db, videos, path):
    entries = []
    for video in dict.fromkeys(videos):
        notes = db.execute("SELECT DISTINCT origin,rights FROM imports WHERE video=? ORDER BY origin,rights", (video,))
        entries.append({"video": video, "rights_notes": " | ".join(f"{row['origin']} — {row['rights']}" for row in notes)})
    write_csv(path, ["video", "rights_notes", "local_ok"], entries)


def sample_plan(db, seed, per_group, controls):
    # Latest completed job per source. Selection hints are absent from the review CSV.
    rows = db.execute("""
        WITH latest AS (SELECT max(id) AS id FROM jobs WHERE state='done' GROUP BY video)
        SELECT c.id,j.video,c.start,c.end,c.family,c.kind,c.exercise,c.hint,c.hold_start,c.hold_end,v.duration
        FROM latest l JOIN jobs j ON j.id=l.id JOIN clips c ON c.job=j.id JOIN videos v ON v.id=j.video
        ORDER BY c.id
    """)
    pools = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if not (0 <= r["start"] < r["end"] <= r["duration"] + .001):
            continue
        family = r["family"]
        if family in FAMILIES:
            span = r["hold_end"] - r["hold_start"] if r["hold_start"] is not None and r["hold_end"] is not None else 0
            if r["kind"] == "static" and span >= 1.5:
                group = family + "/likely-hold"
            elif r["kind"] in {"static", "possible-failure"}:
                group = family + "/short-or-failed"
            else:
                group = "controls"
        else:
            group = "controls"
        category = (r["exercise"] or r["hint"] or "unlabeled") if group != "controls" else "mixed"
        pools[group][category].append(r)

    rng = random.Random(seed)
    quotas = {f + "/" + k: per_group for f in FAMILIES for k in ("likely-hold", "short-or-failed")}
    queues = {}
    for group, categories in pools.items():
        keys = sorted(categories)
        rng.shuffle(keys)
        for key in keys:
            rng.shuffle(categories[key])
        queues[group] = deque(deque(categories[key]) for key in keys)

    used, results, counts = set(), [], Counter()

    def take(group):
        queue = queues.get(group)
        while queue:
            bucket = queue.popleft()
            row = bucket.popleft()
            if bucket:
                queue.append(bucket)
            if row["video"] in used:
                continue
            used.add(row["video"])
            counts[group] += 1
            start = max(0., row["start"] - 2.)
            end = min(row["duration"], row["end"] + 2., start + 120.)
            results.append({"video": row["video"], "start": round(start, 6), "end": round(end, 6)})
            return

    # Fill the named strata round robin. Keep different videos where possible.
    groups = sorted(quotas, key=lambda key: sum(map(len, pools[key].values())))
    for _ in range(per_group):
        for group in groups:
            take(group)
    for _ in range(controls):
        take("controls")
    rng.shuffle(results)
    return results, {key: {"target": goal, "selected": counts[key]} for key, goal in {**quotas, "controls": controls}.items()}


def closed_windows(db, split):
    return db.execute("""
        SELECT c.id,c.video,c.start,c.end,c.athlete,
          (SELECT count(*) FROM truth t WHERE t.coverage=c.id) AS attempts
        FROM coverage c JOIN athletes a ON a.id=c.athlete
        WHERE c.complete=1 AND a.split=? ORDER BY c.id
    """, (split,)).fetchall()


def stage_requests(db, split, windows_path, permissions_path):
    approved = {r["video"].strip() for r in read_csv(permissions_path, {"video", "local_ok"}) if yes(r["local_ok"])}
    fields = {"coverage_id", "include", "camera", "angle_side", "angles_reviewed", "censored_start", "censored_end"}
    windows = {str(r["id"]): r for r in closed_windows(db, split)}
    selected = []
    used = set()
    for row in read_csv(windows_path, fields):
        if not yes(row["include"]):
            continue
        key = row["coverage_id"].strip()
        c = windows.get(key)
        if c is None or key in used:
            raise ValueError("Select each closed window in the requested split once: " + key)
        used.add(key)
        if c["video"] not in approved:
            raise ValueError("Missing local authorization for coverage " + key)
        if db.execute("SELECT 1 FROM imports WHERE video=? AND length(trim(rights))>0", (c["video"],)).fetchone() is None:
            raise ValueError("No source rights record for coverage " + key)
        if c["attempts"] > 1 or not .2 <= c["end"] - c["start"] <= 120:
            raise ValueError("Expected a bounded window with at most one reference attempt: " + key)
        roster = db.execute("SELECT athlete FROM video_athletes WHERE video=?", (c["video"],)).fetchall()
        if [r["athlete"] for r in roster] != [c["athlete"]]:
            raise ValueError("Expected a single declared athlete for coverage " + key)
        camera = row["camera"].strip().lower() or "unclear"
        if camera not in CAMERAS:
            raise ValueError("Use side, oblique, front or unclear for coverage " + key)
        v = db.execute("SELECT * FROM videos WHERE id=?", (c["video"],)).fetchone()
        if not re.fullmatch(r"[0-9a-f]{64}", v["id"]) or not re.fullmatch(r"\.[a-z0-9]+", v["extension"]):
            raise ValueError("Unsupported archive source identity for coverage " + key)
        truth = db.execute("""
            SELECT t.*,e.family,e.variation,e.assistance FROM truth t
            JOIN catalog e ON e.id=t.exercise WHERE t.coverage=?
        """, (key,)).fetchone()
        reference = make_reference(c, truth, row)
        selected.append((c, v, camera, reference))
    if not selected:
        raise ValueError("No included, rights-reviewed closed windows")
    return selected


def make_reference(window, truth, row):
    if truth is None:
        return None
    start, end = window["start"], window["end"]
    offset = lambda t: round(t - start, 6)
    attempt = {"start": offset(truth["start"]), "end": offset(truth["end"])}
    family = truth["family"]
    variation = truth["variation"] or ("standard" if truth["exercise"] == "handstand" else None)
    # Archive catalogs may include locally added IDs. Unmapped exercises remain controls.
    base = variation.removesuffix("-band") if variation else None
    exercise_id = family + "-" + variation if family in {"planche", "front-lever"} and (
        base in HORIZONTAL_SHAPES or (family == "planche" and base == "lean")) else None
    if family == "handstand" and base in HANDSTAND_SHAPES:
        exercise_id = "handstand"
    reference = {"exerciseId": exercise_id, "family": family if exercise_id else "other",
                 "variation": base if exercise_id else None, "outcome": truth["outcome"], "attempt": attempt}
    a, b = truth["hold_start"], truth["hold_end"]
    if a is not None and b is not None:
        if not start <= a < b <= end:
            raise ValueError("Invalid reference hold position for coverage " + str(window["id"]))
        reference["hold"] = {"start": offset(a), "end": offset(b),
                             "censoredStart": yes(row["censored_start"]) or a - start <= .15,
                             "censoredEnd": yes(row["censored_end"]) or end - b <= .15}
    if yes(row["angles_reviewed"]):
        side = row["angle_side"].strip().lower()
        if side not in {"left", "right"} or "hold" not in reference:
            raise ValueError("Reviewed angles require a named side and hold for coverage " + str(window["id"]))
        angles = {key: val for key, val in json.loads(truth["angles"]).items()
                  if key in ANGLE_KEYS and type(val) in {int, float} and math.isfinite(val) and 0 <= val <= 180}
        if not angles:
            raise ValueError("No supported reviewed angle for coverage " + str(window["id"]))
        reference["angles"] = {"side": side, "degrees": angles}
    return reference


def digest(file):
    with file.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def extract_window(source_root, verified, c, video, file, ffmpeg):
    if not re.fullmatch(r"[0-9a-f]{64}", video["id"]) or not re.fullmatch(r"\.[a-z0-9]+", video["extension"]):
        raise ValueError("Unsupported archive source identity for reference " + str(c["id"]))
    source = (source_root / (video["id"] + video["extension"])).resolve()
    if source.parent != source_root or not source.is_file() or source.stat().st_size != video["bytes"]:
        raise ValueError("Archive source unavailable for reference " + str(c["id"]))
    if source not in verified:
        if digest(source) != video["id"]:
            raise ValueError("Archive source hash mismatch for reference " + str(c["id"]))
        verified.add(source)
    width, height = video["width"], video["height"]
    factor = min(1, 960 / max(width, height))
    width, height = max(2, round(width * factor / 2) * 2), max(2, round(height * factor / 2) * 2)
    command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-ss", f"{c['start']:.6f}",
               "-i", str(source), "-t", f"{c['end'] - c['start']:.6f}", "-map", f"0:{video['stream']}",
               "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
               "-vf", f"scale={width}:{height},setsar=1", "-fps_mode", "vfr",
               "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(file)]
    run = subprocess.run(command, capture_output=True, timeout=240)
    if run.returncode or not file.is_file():
        raise ValueError("FFmpeg could not stage reference " + str(c["id"]))


def prepare(archive, output, requests, split, ffmpeg):
    if output.exists():
        raise ValueError("Use a fresh output directory")
    output.parent.mkdir(parents=True, exist_ok=True)
    source_root = (archive / "sources").resolve()
    with TemporaryDirectory(prefix="movalyt-stage-", dir=output.parent) as scratch:
        stage = Path(scratch) / "benchmark"
        media = stage / "media"
        media.mkdir(parents=True)
        clips = []
        verified = set()
        for i, (c, video, camera, reference) in enumerate(requests, 1):
            name = f"case-{i:03d}"
            file = media / (name + ".mp4")
            extract_window(source_root, verified, c, video, file, ffmpeg)
            clips.append({"id": name, "file": file.name, "sha256": digest(file), "camera": camera, "truth": reference})
        manifest = {"protocol": "archive-hold-v1", "split": split, "clips": clips}
        (stage / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        (stage / "local-index.json").write_text(json.dumps(
            {clip["id"]: c["id"] for clip, (c, _, _, _) in zip(clips, requests)}, indent=2) + "\n", encoding="utf-8")
        stage.rename(output)
    print(f"Staged {len(requests)} authorized {split} windows locally")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    local = os.environ.get("LOCALAPPDATA")
    parser.add_argument("--archive", type=Path, default=Path(local) / "MOVALYT" / "VideoLibrary" if local else None)
    commands = parser.add_subparsers(dest="command", required=True)
    plan = commands.add_parser("plan")
    plan.add_argument("--seed", type=int, default=2688)
    plan.add_argument("--per-group", type=int, default=12)
    plan.add_argument("--controls", type=int, default=24)
    closed = commands.add_parser("closed")
    stage = commands.add_parser("prepare")
    for command in (plan, closed, stage):
        command.add_argument("--out", type=Path, required=True)
    for command in (closed, stage):
        command.add_argument("--split", choices=("dev", "test"), required=True)
    stage.add_argument("--windows", type=Path, required=True)
    stage.add_argument("--permissions", type=Path, required=True)
    stage.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()
    if args.archive is None:
        parser.error("provide --archive outside Windows")
    archive = args.archive.resolve()
    output = outside_repo_and_archive(args.out, archive)
    with closing(connect(archive)) as db:
        db.execute("BEGIN")
        if args.command == "prepare":
            requests = stage_requests(db, args.split, args.windows, args.permissions)
        else:
            if output.exists():
                raise ValueError("Use a fresh output directory")
            if args.command == "plan":
                if args.per_group < 1 or args.controls < 0:
                    raise ValueError("Invalid sample quotas")
                review, counts = sample_plan(db, args.seed, args.per_group, args.controls)
                output.mkdir(parents=True)
                write_csv(output / "blind-review.csv", ["video", "start", "end"], review)
                permission_form(db, (row["video"] for row in review), output / "permissions.csv")
                print(json.dumps(counts, indent=2))
            else:
                windows = closed_windows(db, args.split)
                output.mkdir(parents=True)
                write_csv(output / "windows.csv", ["coverage_id", "video", "start", "end", "attempts", "include",
                          "camera", "angle_side", "angles_reviewed", "censored_start", "censored_end"],
                          ({"coverage_id": row["id"], **dict(row)} for row in windows))
                permission_form(db, (row["video"] for row in windows), output / "permissions.csv")
                print(f"{len(windows)} closed {args.split} windows")
    if args.command == "prepare":
        if not shutil.which(args.ffmpeg):
            raise ValueError("FFmpeg is required to stage the video windows")
        prepare(archive, output, requests, args.split, args.ffmpeg)


def cli():
    try:
        main()
    except (ValueError, OSError, csv.Error, sqlite3.Error, subprocess.SubprocessError) as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    cli()
