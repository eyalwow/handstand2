"""Read the video tool's reference and review records without opening its writer."""
from collections import Counter, defaultdict
import json
import math

from archive_hold_validation import ANGLE_KEYS, CAMERAS, FAMILIES, HANDSTAND_SHAPES, HORIZONTAL_SHAPES, read_csv, yes

DETAIL_COLUMNS = ["reference", "camera", "hold_start", "hold_end", "hold_verified", "no_hold",
                  "outcome", "angle_side", "elbow", "shoulder", "hip", "knee", "censored_start", "censored_end"]
GAP_COLUMNS = ["reference", "video", "exercise", "family", "variation", "attempt_start_s", "attempt_end_s",
               "split", "cohort", "case", "status", "missing_or_unverified"]


def unique_input(path, key, required):
    entries = {}
    if path:
        for row in read_csv(path, {key, *required}):
            row = {name: (value or "").strip() for name, value in row.items() if name is not None}
            identity = row[key]
            if not identity or identity in entries:
                raise ValueError(f"Missing or duplicate {key} in {path.name}")
            entries[identity] = row
    return entries


def video_rosters(db, supplemental):
    splits = {r["id"]: r["split"] for r in db.execute("SELECT id,split FROM athletes")}
    rosters = defaultdict(list)
    for r in db.execute("SELECT video,athlete FROM video_athletes"):
        rosters[r["video"]].append(r["athlete"])
    for video, label in supplemental.items():
        athlete, split = label["athlete"], label["split"]
        if not athlete and not split:
            continue
        if not athlete or split not in {"dev", "test"}:
            raise ValueError("The roster file needs a consistent athlete code and dev or test split")
        if rosters[video] and rosters[video] != [athlete]:
            raise ValueError("The roster file conflicts with an athlete assignment in the archive")
        if splits.get(athlete, split) != split:
            raise ValueError("An athlete appears in both development and test")
        rosters[video] = [athlete]
        splits[athlete] = split
    return {video: (ids[0], splits.get(ids[0])) for video, ids in rosters.items() if len(ids) == 1}


def identity(row):
    family = row["family"]
    variation = row["variation"] or ("standard" if row["exercise"] == "handstand" else "")
    base = variation.removesuffix("-band")
    if family == "handstand":
        return family, base if base in HANDSTAND_SHAPES else None, "handstand"
    if family in {"planche", "front-lever"}:
        known = base in HORIZONTAL_SHAPES or (family == "planche" and base == "lean")
        return family, base if known else None, family + "-" + variation if known else None
    return "other", None, None


def number(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def same_time(a, b):
    return a is not None and b is not None and abs(a - b) <= .001


def valid_span(a, b):
    return type(a) in {int, float} and type(b) in {int, float} and math.isfinite(a) and math.isfinite(b) and 0 <= a < b


def reference_data(row, window, detail, assisted):
    family, variation, exercise = identity(row)
    offset = lambda t: round(t - window["start"], 6)
    missing = []
    outcome = detail.get("outcome") or row["outcome"]
    if outcome not in {"failed", "completed", "uncertain"}:
        raise ValueError("Invalid supplemental outcome for " + window["id"])
    if "clip" not in row and row["outcome"] != "uncertain" and outcome != row["outcome"]:
        raise ValueError("Supplemental outcome conflicts with independent reference " + window["id"])
    # The checkbox in the archive confirms camera view, not the anatomical side.
    camera = detail.get("camera") or ("side" if row.get("side_view") else "unclear")
    if camera not in CAMERAS:
        raise ValueError("Invalid supplemental camera for " + window["id"])
    result = {"family": family, "variation": variation, "exerciseId": exercise, "outcome": outcome,
              "attempt": {"start": offset(row["start"]), "end": offset(row["end"])}}
    if family not in FAMILIES:
        return result, camera, missing
    if variation is None:
        missing.append("variation")
    if camera == "unclear":
        missing.append("camera_view")
    if outcome == "uncertain":
        missing.append("attempt_outcome")
    no_hold = yes(detail.get("no_hold")) or (
        "clip" not in row and outcome == "failed" and row["hold_start"] is None and row["hold_end"] is None
    )
    boundaries = {}
    for edge in ("start", "end"):
        key = "hold_" + edge
        saved = row[key]
        override = detail.get(key)
        value = number(override) if override else saved
        if override and "clip" not in row and saved is not None and not same_time(value, saved):
            raise ValueError("Supplemental " + key + " conflicts with independent reference " + window["id"])
        if not override and assisted and not yes(detail.get("hold_verified")) and same_time(saved, row["proposal_" + edge]):
            value = None
            if not no_hold:
                missing.append(key + "_manual_confirmation")
        elif value is None and not no_hold:
            missing.append(key)
        boundaries[edge] = value
    a, b = boundaries.values()
    if no_hold and "clip" not in row and (a is not None or b is not None):
        raise ValueError("Supplemental no_hold conflicts with independent reference " + window["id"])
    if not no_hold and valid_span(a,b) and row["start"] <= a < b <= row["end"]:
        result["hold"] = {"start": offset(a), "end": offset(b),
                          "censoredStart": yes(detail.get("censored_start")) or a - window["start"] <= .15,
                          "censoredEnd": yes(detail.get("censored_end")) or window["end"] - b <= .15}
    elif no_hold:
        result["noHoldConfirmed"] = True
    else:
        result["holdUnknown"] = True
        if a is not None and b is not None:
            missing.append("valid_hold_interval_inside_attempt")
        if outcome == "failed":
            missing.append("confirm_no_hold_or_add_boundaries")
    if not no_hold:
        angles = json.loads(row.get("angles") or "{}")
        side = detail.get("angle_side") or ""
        if side and side not in {"left", "right"}:
            raise ValueError("Use left or right for angle_side in " + window["id"])
        degrees = {}
        for joint in sorted(ANGLE_KEYS):
            field = detail.get(joint)
            # Angle overlays and the clips.angles field are never consulted.
            val = number(field) if field else number(angles.get(joint))
            if val is not None and 0 <= val <= 180:
                degrees[joint] = val
                continue
            if family != "handstand" or joint in {"elbow", "shoulder"} or (
                joint == "knee" and variation not in {None, "standard"}):
                missing.append("reference_angle_" + joint)
        if degrees and not side:
            missing.append("angle_side")
        if "hold" in result and degrees and side and camera == "side":
            result["angles"] = {"side": side, "degrees": degrees}
    return result, camera, missing


def coverage_windows(cover, attempts):
    if len(attempts) <= 1:
        return [(cover["start"], cover["end"])]
    if any(a["end"] > b["start"] for a,b in zip(attempts, attempts[1:])):
        return None
    edges = [cover["start"], *((a["end"] + b["start"]) / 2 for a,b in zip(attempts, attempts[1:])), cover["end"]]
    return list(zip(edges, edges[1:]))


def scan_references(db, details_path=None, roster_path=None, permissions_path=None):
    details = unique_input(details_path, "reference", [])
    roster = video_rosters(db, unique_input(roster_path, "video", ["athlete", "split"]))
    allowed = None if not permissions_path else {video for video, row in unique_input(
        permissions_path, "video", ["local_ok"]).items() if yes(row.get("local_ok"))}
    source_rights = defaultdict(list)
    for row in db.execute("SELECT DISTINCT video, rights FROM imports WHERE length(trim(rights)) > 0 ORDER BY video,rights"):
        source_rights[row["video"]].append(row["rights"])
    videos = {v["id"]: dict(v) for v in db.execute("SELECT * FROM videos")}
    notes, requests, prior = [], defaultdict(list), defaultdict(list)
    truth_columns = {row["name"] for row in db.execute("PRAGMA table_info(truth)")}
    camera_field = "t.side_view" if "side_view" in truth_columns else "0 AS side_view"
    truths = defaultdict(list)
    for row in db.execute(f"""
        SELECT t.id,t.coverage,t.exercise,t.start,t.end,t.hold_start,t.hold_end,t.angles,t.outcome,
               c.family,c.variation,{camera_field}
        FROM truth t LEFT JOIN catalog c ON c.id=t.exercise ORDER BY t.start,t.id
    """):
        truths[row["coverage"]].append(dict(row))

    def record(window, source, split, cohort, row, blockers):
        gaps, camera, truth = [], "unclear", None
        if row:
            family, variation, _ = identity(row)
            if not valid_span(row["start"], row["end"]) or not window["start"] <= row["start"] < row["end"] <= window["end"]:
                blockers.append("invalid_attempt_interval")
            else:
                truth,camera,gaps = reference_data(row,window,details.get(window["id"],{}),cohort == "assisted-review")
        else:
            family, variation = "none", None
            camera = details.get(window["id"],{}).get("camera") or "unclear"
            if camera not in CAMERAS:
                raise ValueError("Invalid supplemental camera for " + window["id"])
            if camera == "unclear":
                gaps.append("camera_view")
        video = videos.get(source)
        if not video or not valid_span(window["start"], window["end"]) or window["end"] > video["duration"] + .001:
            blockers.append("invalid_source_window")
        elif not .2 <= window["end"] - window["start"] <= 120:
            blockers.append("window_outside_0_2_to_120_seconds")
        if not source_rights[source]:
            blockers.append("local_use_rights_record")
        elif allowed is not None and source not in allowed:
            blockers.append("local_use_permission_csv")
        note = {"reference":window["id"],"video":source,"family":family,"variation":variation,
                "exercise":row["exercise"] if row else None, "split":split,"cohort":cohort,
                "attempt_start_s":row["start"] if row else window["start"],
                "attempt_end_s":row["end"] if row else window["end"],
                "status":"excluded" if blockers else "eligible","missing_or_unverified":"; ".join([*blockers,*gaps])}
        notes.append(note)
        if not blockers:
            name = "dev-reviews" if cohort.endswith("-review") else split
            requests[name].append((window,video,camera,truth,note))

    for cover in db.execute("SELECT id,video,athlete,start,end,complete FROM coverage ORDER BY id"):
        source = cover["video"]
        athlete, split = roster.get(source,(None,None))
        rows = truths[cover["id"]]
        spans = coverage_windows(cover,rows)
        blockers = []
        if not cover["complete"]:
            blockers.append("close_independent_window")
        if not split or athlete != cover["athlete"]:
            blockers.append("verified_single_athlete_split")
        if not spans:
            blockers.append("overlapping_reference_attempts")
        for (a,b),row in zip(spans or [(cover["start"],cover["end"])] * len(rows), rows or [None]):
            ref = f"truth:{row['id']}" if row else f"coverage:{cover['id']}"
            if row and b-a > 120:
                a,b = max(a,row["start"]-2),min(b,row["end"]+2)
            record({"id":ref,"start":a,"end":b},source,split,"independent",row,list(blockers))
            if notes[-1]["status"] == "eligible":
                prior[source].append((a,b))

    for row in db.execute("""
        SELECT r.id,r.video,r.clip,r.exercise,r.start,r.end,r.hold_start,r.hold_end,r.outcome,r.status,
               c.family,c.variation,p.hold_start AS proposal_start,p.hold_end AS proposal_end
        FROM reviews r LEFT JOIN catalog c ON c.id=r.exercise LEFT JOIN clips p ON p.id=r.clip
        WHERE r.exercise IS NOT NULL OR r.status='approved' ORDER BY (r.clip IS NOT NULL),r.id DESC
    """):
        row = dict(row)
        source = row["video"]
        _, split = roster.get(source,(None,None))
        blockers = []
        if row["status"] != "approved":
            blockers.append("review_not_approved")
        if not row["exercise"]:
            blockers.append("exercise")
        elif not row["family"]:
            blockers.append("unknown_catalog_exercise")
        if split != "dev":
            blockers.append("closed_independent_reference_required_for_test" if split == "test" else "verified_single_athlete_split")
        if any(max(a,row["start"]) < min(b,row["end"]) for a,b in prior[source]):
            blockers.append("overlaps_an_already_counted_reference")
        video = videos.get(source)
        a,b = max(0,row["start"]-2),min(video["duration"],row["end"]+2) if video else row["end"]
        cohort = "manual-review" if row["clip"] is None else "assisted-review"
        record({"id":f"review:{row['id']}","start":a,"end":b},source,split,cohort,row,blockers)
        if not blockers and notes[-1]["status"] == "eligible":
            prior[source].append((row["start"],row["end"]))

    for group in requests.values():
        group.sort(key=lambda entry: entry[-1]["family"] not in FAMILIES)
    return notes, requests, source_rights


def inventory_counts(notes):
    return dict(Counter((note["cohort"] + "/" + note["status"]) for note in notes))
