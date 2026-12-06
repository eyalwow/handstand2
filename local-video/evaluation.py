"""Evaluate frozen independent windows and call the existing MOVALYT engines."""
from collections import Counter, defaultdict
import json
from statistics import mean
import subprocess

from collection import union
from local_paths import CREATE_NO_WINDOW
from store import ROOT, dump, one, rows


def overlap(a, b):
    intersection = max(0, min(a["end"], b["end"]) - max(a["start"], b["start"]))
    return intersection / (max(a["end"], b["end"]) - min(a["start"], b["start"]))


def matches(predictions, references, threshold):
    if not predictions or not references:
        return []
    import numpy as np
    from scipy.optimize import linear_sum_assignment

    # Maximize the number of temporal matches first, and IoU second, ignoring labels.
    scores = np.zeros((len(predictions), len(references)))
    cardinality_weight = min(scores.shape) + 1
    for p, prediction in enumerate(predictions):
        for r, reference in enumerate(references):
            iou = overlap(prediction, reference)
            if iou >= threshold:
                scores[p, r] = cardinality_weight + iou
    left, right = linear_sum_assignment(scores, maximize=True)
    return [(int(p), int(r), round(float(scores[p, r] - cardinality_weight), 4))
            for p, r in zip(left, right) if scores[p, r] > 0]


def ratio(correct, total):
    return round(correct / total, 4) if total else None


def delta(errors):
    return {
        "pairs": len(errors),
        "mae": round(mean(map(abs, errors)), 4) if errors else None,
        "bias": round(mean(errors), 4) if errors else None,
    }


def hold(item):
    return item["hold_end"] - item["hold_start"] if item["hold_start"] is not None else None


def errors_for(test, actual, expected):
    errors = {}
    for key, measured, reference in (("hold_s", hold(actual), hold(expected)),
                                     ("reps", actual["reps"], expected["reps"])):
        if measured is not None and reference is not None:
            errors[key] = round(measured - reference, 4)
    observed = json.loads(actual["angles"])
    for key, degrees in json.loads(expected["angles"]).items():
        if observed.get(key) is not None:
            errors["angle/" + key] = round(observed[key] - degrees, 4)
    for key, value in errors.items():
        test[key].append(value)
    return errors


def covered_seconds(start, end, spans):
    return sum(max(0, min(end, right) - max(start, left)) for left, right in spans)


def review_metrics(windows, predictions):
    candidates = {}
    full = {}
    reviewed_seconds = proposed = complete = 0
    reference_count = proposed_count = complete_count = 0
    for window in windows:
        video = window["video"]
        if video not in candidates:
            items = predictions.get(video, [])
            # Sampling and full-timeline fallback are useful for manual retrieval.
            # Only evidence-bearing proposals count toward automatic capture.
            candidates[video] = union((item["start"], item["end"]) for item in items
                                      if item["family"] or item["kind"] == "activity")
            full[video] = union((item["start"], item["end"]) for item in items)
        start, end = window["start"], window["end"]
        reviewed_seconds += end - start
        proposed += covered_seconds(start, end, candidates[video])
        complete += covered_seconds(start, end, full[video])
        for item in window["truth"]:
            reference_count += 1
            duration = item["end"] - item["start"]
            proposed_count += covered_seconds(item["start"], item["end"], candidates[video]) >= .50 * duration
            complete_count += covered_seconds(item["start"], item["end"], full[video]) >= .50 * duration
    return {
        "reference_capture": ratio(proposed_count, reference_count),
        "reference_capture_with_fallback": ratio(complete_count, reference_count),
        "reference_attempts": reference_count, "captured_attempts": proposed_count,
        "proposal_video_fraction": ratio(proposed, reviewed_seconds),
        "review_video_fraction_with_fallback": ratio(complete, reviewed_seconds),
    }


def score(windows, predictions, catalog, threshold):
    counts = Counter()
    failures, pairs, confusion = [], [], Counter()
    errors = defaultdict(list)
    by_family = Counter(item["family"] for item in catalog.values() if item["variation"])
    for window in windows:
        truth = window["truth"]
        # Use the core interval's midpoint for membership in a reviewed window.
        proposals = [item for item in predictions.get(window["video"], [])
                     if item["family"] and window["start"] <= (item["start"] + item["end"]) / 2 < window["end"]]
        paired = matches(proposals, truth, threshold)
        counts.update(reference=len(truth), proposals=len(proposals), matched=len(paired),
                      classified=sum(bool(item["exercise"]) for item in proposals))
        used_p, used_r = set(), set()
        for ip, ir, iou in paired:
            prediction, reference = proposals[ip], truth[ir]
            used_p.add(ip)
            used_r.add(ir)
            correct_variant = prediction["exercise"] == reference["exercise"]
            family = catalog[reference["exercise"]]["family"]
            correct_family = prediction["family"] == family
            labeled_family = catalog[prediction["exercise"]]["family"] if prediction["exercise"] else None
            counts["family_hint_correct"] += correct_family
            counts["family_correct"] += labeled_family == family
            counts["exercise_correct"] += correct_variant
            if by_family[family] > 1 and catalog[reference["exercise"]]["variation"]:
                counts["variants_matched"] += 1
                counts["variants_correct"] += correct_variant
            confusion[reference["exercise"], prediction["exercise"] or "unknown"] += 1
            item = {"video": window["video"], "coverage": window["id"], "prediction": prediction,
                    "reference": reference, "iou": iou, "family_correct": correct_family,
                    "variant_correct": correct_variant,
                    "start_error_s": round(prediction["start"] - reference["start"], 4),
                    "end_error_s": round(prediction["end"] - reference["end"], 4)}
            errors["attempt_start_s"].append(item["start_error_s"])
            errors["attempt_end_s"].append(item["end_error_s"])
            if correct_variant:
                item["measurement_error"] = errors_for(errors, prediction, reference)
            else:
                failures.append({**item, "kind": "abstention" if not prediction["exercise"] else "wrong-label"})
            pairs.append(item)
        for index, prediction in enumerate(proposals):
            if index not in used_p:
                failures.append({"kind": "false-positive", "video": window["video"], "prediction": prediction})
                counts["false_positive"] += 1
        for index, reference in enumerate(truth):
            if index not in used_r:
                failures.append({"kind": "missed-attempt", "video": window["video"], "reference": reference})
                counts["missed"] += 1
    return {
        "counts": dict(counts),
        "review": review_metrics(windows, predictions),
        "attempt_precision": ratio(counts["matched"], counts["proposals"]),
        "attempt_recall": ratio(counts["matched"], counts["reference"]),
        "family_hint_accuracy_on_matches": ratio(counts["family_hint_correct"], counts["matched"]),
        "family_precision": ratio(counts["family_correct"], counts["classified"]),
        "family_recall": ratio(counts["family_correct"], counts["reference"]),
        "variant_accuracy_on_matches": ratio(counts["variants_correct"], counts["variants_matched"]),
        "exercise_precision": ratio(counts["exercise_correct"], counts["classified"]),
        "exercise_recall": ratio(counts["exercise_correct"], counts["reference"]),
        "measurements": {key: delta(value) for key, value in sorted(errors.items())},
        "confusion": [{"reference": key[0], "prediction": key[1], "count": value} for key, value in sorted(confusion.items())],
        "failures": failures, "matches": pairs,
    }


def app_measurements(processor, windows, jobs):
    version = subprocess.check_output(["node", str(ROOT / "app-engines.mjs"), "version"],
                                      text=True, timeout=25, creationflags=CREATE_NO_WINDOW).strip()
    errors = defaultdict(list)
    details = []
    with subprocess.Popen(["node", str(ROOT / "app-engines.mjs")], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True, encoding="utf-8", creationflags=CREATE_NO_WINDOW) as adapter:
        try:
            for window in windows:
                video = processor.archive.video(window["video"])
                job = jobs[window["video"]]
                for reference in window["truth"]:
                    start, end = reference["start"], reference["end"]
                    item = {"video": window["video"], "reference": reference, "pose_job": job["id"]}
                    if end - start > 120:
                        details.append({**item, "reason": "outside-app-two-minute-envelope"})
                        continue
                    samples = list(processor.tracked_frames(job, video, start, end, want_angles=False))
                    tracks = Counter(person["track"] for sample in samples for person in sample["people"])
                    dominant = tracks.most_common(1)[0][0] if tracks else None
                    request = {
                        "frames": [next((person["points"] for person in sample["people"]
                                         if person["track"] == dominant), None) for sample in samples],
                        "timestamps": [sample["t"] - start for sample in samples],
                        "width": video["width"], "height": video["height"],
                        "exerciseId": reference["exercise"], "sideViewConfirmed": bool(reference["side_view"]),
                    }
                    adapter.stdin.write(dump(request) + "\n")
                    adapter.stdin.flush()
                    line = adapter.stdout.readline()
                    if not line:
                        raise RuntimeError("MOVALYT engine adapter exited during evaluation")
                    result = json.loads(line)
                    measured = {}
                    reference_hold = hold(reference)
                    if reference_hold is not None and result.get("hold") is not None:
                        measured["hold_s"] = round(result["hold"] - reference_hold, 4)
                    for key, degrees in json.loads(reference["angles"]).items():
                        value = result.get("angles", {}).get(key)
                        if value is not None:
                            measured["angle/" + key] = round(value - degrees, 4)
                    for key, value in measured.items():
                        errors[key].append(value)
                    details.append({**item, "output": result, "measurement_error": measured})
        finally:
            adapter.stdin.close()
            adapter.wait(timeout=20)
    return {
        "adapter": version, "reference_attempts": len(details),
        "measured_holds": sum(item.get("output", {}).get("hold") is not None for item in details),
        "measurements": {key: delta(value) for key, value in sorted(errors.items())}, "details": details,
    }


def configurations(archive):
    with archive.db() as db:
        records = rows(db, """
            SELECT config,min(id) AS id,count(*) AS videos
            FROM jobs WHERE state='done' GROUP BY config ORDER BY id
        """)
    return [{**record, "config": json.loads(record["config"])} for record in records]


def run_report(archive, processor, selected, split, threshold=.30, run_app=True):
    if split not in ("dev", "test"):
        raise ValueError("Choose a development or final test split")
    selected = list(dict.fromkeys(selected))
    if not selected or len(selected) > 6 or not .05 <= threshold <= .95:
        raise ValueError("Choose 1–6 completed configurations and an IoU threshold between .05 and .95")
    with archive.db() as db:
        db.execute("BEGIN")
        windows = rows(db, """
            SELECT c.* FROM coverage c
            JOIN athletes a ON a.id=c.athlete WHERE c.complete=1 AND a.split=?
            ORDER BY c.video,c.start
        """, (split,))
        catalog = {item["id"]: item for item in archive.catalog(db)}
        runs = {}
        for job_id in selected:
            row = one(db, "SELECT config FROM jobs WHERE id=? AND state='done'", (job_id,))
            if row is None:
                raise ValueError(f"Configuration {job_id} is missing")
            jobs = {job["video"]: job for job in rows(
                db, "SELECT * FROM jobs WHERE config=? AND state='done'", (row["config"],)
            )}
            runs[job_id] = (json.loads(row["config"]), jobs)
        included = [window for window in windows if all(window["video"] in jobs for _, jobs in runs.values())]
        for window in included:
            window["truth"] = rows(db, "SELECT * FROM truth WHERE coverage=? ORDER BY start,id", (window["id"],))
        versions = {}
        for job_id, (profile, jobs) in runs.items():
            predictions = {video: rows(db, "SELECT * FROM clips WHERE job=? ORDER BY start,id", (jobs[video]["id"],))
                           for video in {window["video"] for window in included}}
            versions[job_id] = {"configuration": profile,
                                "jobs": {video: jobs[video]["id"] for video in predictions},
                                **score(included, predictions, catalog, threshold)}
    for job_id, version in versions.items():
        if run_app and included:
            version["app_engines"] = app_measurements(processor, included, runs[job_id][1])
    result = {
        "split": split, "iou_threshold": threshold, "run_app": run_app,
        "eligible_windows": len(windows), "reviewed_windows": len(included),
        "excluded_windows": [window["id"] for window in windows if window not in included],
        "athletes": len({window["athlete"] for window in included}),
        "coverage_seconds": round(sum(window["end"] - window["start"] for window in included), 3),
        "versions": versions,
    }
    with archive.db(write=True) as db:
        report_id = db.execute("INSERT INTO reports(config,result) VALUES(?,?)",
                               (dump({"configs": selected, "split": split, "iou_threshold": threshold}), dump(result))).lastrowid
    return {"id": report_id, **result}
