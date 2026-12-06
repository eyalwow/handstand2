"""Find review windows independently of exercise recognition."""
from collections import Counter
from dataclasses import dataclass
import math
from statistics import median

BUCKET_SECONDS = 2
COVERAGE_SECONDS = 28
ACTIVITY_SECONDS = 22

PROGRESSIONS = ("tuck", "advanced-tuck", "super-advanced-tuck", "one-leg", "straddle", "full")


def variant_choices(family, votes):
    """Map geometry to catalog choices without assuming equipment or depth."""
    if family not in ("planche", "front-lever"):
        return []
    counts = Counter()
    for hint, count in votes.items():
        if hint == "straight-legs":
            counts.update({"full": count, "straddle": count})
        elif hint == "lean-or-supported" and family == "planche":
            counts["lean"] += count
        elif hint in PROGRESSIONS:
            counts[hint] += count
    ordered = [name for name, _ in counts.most_common()]
    ordered.extend(name for name in PROGRESSIONS if name not in counts)
    if family == "planche" and "lean" not in ordered:
        ordered.append("lean")
    return [f"{family}-{variant}{assisted}" for variant in ordered
            for assisted in (("",) if variant == "lean" else ("", "-band"))]


def union(spans):
    merged = []
    for start, end in sorted(spans):
        if start >= end:
            continue
        if merged and start <= merged[-1][1] + 1e-7:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def uncovered(start, end, occupied):
    cursor = start
    for left, right in occupied:
        if right <= cursor:
            continue
        if left >= end:
            break
        if left > cursor:
            yield cursor, left
        cursor = max(cursor, right)
        if cursor >= end:
            return
    if cursor < end:
        yield cursor, end


@dataclass
class Bucket:
    pose_count: int = 0
    person_count: int = 0
    pose_motion: int = 0
    static_shapes: int = 0
    image_samples: int = 0
    image_motion: int = 0
    cuts: int = 0

    def evidence(self):
        motion = self.pose_motion >= 3
        image = self.image_motion >= 2
        hold = self.static_shapes >= 3
        if not motion and not image and not hold:
            return ()
        return tuple(label for label, supports in (
            ("pose-motion", motion), ("image-motion", image), ("possible-hold", hold),
        ) if supports)


class Collection:
    def __init__(self, duration):
        self.duration = duration
        self.buckets = {}

    def bucket(self, timestamp):
        return self.buckets.setdefault(int(timestamp // BUCKET_SECONDS), Bucket())

    def add_pose(self, timestamp, *, people, motion, shape, weight=1):
        bucket = self.bucket(timestamp)
        bucket.pose_count += weight
        bucket.person_count += weight * bool(people)
        bucket.pose_motion += weight * bool(motion)
        bucket.static_shapes += weight * bool(shape)

    def add_image(self, timestamp, motion, cut):
        bucket = self.bucket(timestamp)
        bucket.image_samples += 1
        bucket.image_motion += motion
        bucket.cuts += cut

    def proposals(self, attempts):
        occupied = union((item["start"], item["end"]) for item in attempts)
        spans = []
        for index, bucket in sorted(self.buckets.items()):
            if not bucket.evidence():
                continue
            start, end = index * BUCKET_SECONDS, min(self.duration, (index + 1) * BUCKET_SECONDS)
            if spans and start - spans[-1][1] <= 1e-6 and not bucket.cuts:
                spans[-1] = (spans[-1][0], end)
            else:
                spans.append((start, end))
        # A broad activity classification can disappear inside another athlete's
        # matched attempt. Keep activity where it extends beyond those attempts.
        relevant = union((start, end) for left, right in spans
                         for start, end in uncovered(left, right, occupied) if end - start >= .30)
        for start, end in relevant:
            yield from self.windows(start, end, ACTIVITY_SECONDS, "activity")
        high_priority = union(occupied + relevant)
        for start, end in uncovered(0, self.duration, high_priority):
            if end - start < .25:
                start = max(0, end - .25)
                end = min(self.duration, max(end, start + .25))
            yield from self.windows(start, end, COVERAGE_SECONDS, "coverage")

    def windows(self, start, end, maximum, kind):
        count = max(1, math.ceil((end - start) / maximum))
        for index in range(count):
            # Equal windows avoid a nearly empty final clip at a partition boundary.
            left = start + (end - start) * index / count
            right = start + (end - start) * (index + 1) / count
            buckets = [self.buckets.get(i, Bucket()) for i in
                       range(int(left // BUCKET_SECONDS), math.ceil(right / BUCKET_SECONDS))]
            signals = sorted({evidence for bucket in buckets for evidence in bucket.evidence()})
            pose_motion = sum(bucket.pose_motion for bucket in buckets) / max(1, sum(bucket.pose_count for bucket in buckets))
            image_motion = sum(bucket.image_motion for bucket in buckets) / max(1, sum(bucket.image_samples for bucket in buckets))
            supported = sum(bucket.static_shapes for bucket in buckets) / max(1, sum(bucket.pose_count for bucket in buckets))
            rank = round(.50 * pose_motion + .30 * image_motion + .20 * supported, 4)
            yield {
                "track": None, "start": left, "end": right, "family": None, "exercise": None,
                "evidence": None, "hint": None, "kind": kind, "hold_start": None, "hold_end": None,
                "reps": None, "angles": {}, "reason": "possible-exercise" if kind == "activity" else "timeline-coverage",
                "priority": 2 if kind == "activity" else 0,
                "scout": {"signals": signals, "review_rank": rank} if kind == "activity" else {},
            }


def hold_variant(legs, points, torso, aspect):
    """Estimate leg shape in projection. The two straight-leg variants stay ambiguous."""
    knee, hip = (median(item[key] for item in legs) for key in ("knee", "hip"))
    if len(legs) == 2 and max(item["knee"] for item in legs) >= 153:
        if min(item["knee"] for item in legs) < 136 and min(item["hip"] for item in legs) < 151:
            return "one-leg"
    if knee >= 152 and hip >= 144:
        if len(legs) == 2:
            ankle_left, ankle_right = points[27], points[28]
            gap = math.hypot((ankle_left[0] - ankle_right[0]) * aspect, ankle_left[1] - ankle_right[1])
            if gap > .9 * torso:
                return "straddle"
        return "straight-legs"
    if knee < 150 and hip < 157:
        if hip < 91:
            return "tuck"
        if hip < 122:
            return "advanced-tuck"
        return "super-advanced-tuck"
    return None
