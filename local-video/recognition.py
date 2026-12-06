"""Timestamped pose tracking, exercise proposals and temporal segmentation."""
from dataclasses import dataclass
import math
from statistics import median

from collection import Collection, hold_variant, variant_choices

# A tested catalog entry can be emitted as a prediction. Other rules only offer
# review hints. Support, equipment and depth need independent visual evidence.
SCANNER = "collection-v4.1"
EXERCISE_IDS = {"handstand": "handstand", "push-up": "push-up"}
SIDES = ((11, 13, 15, 23, 25, 27), (12, 14, 16, 24, 26, 28))
ANGLES = {
    "elbow": (0, 1, 2), "shoulder": (1, 0, 3), "hip": (0, 3, 4), "knee": (3, 4, 5),
}


def distance(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def angle(a, b, c):
    size = distance(a, b) * distance(c, b)
    if size < 1e-8:
        return None
    dot = (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])
    return math.degrees(math.acos(max(-1, min(1, dot / size))))


def usable(point, minimum=.55):
    return point[3] >= minimum and 0 <= point[0] <= 1 and 0 <= point[1] <= 1


def anchor(pose, aspect):
    points = [pose[index] for index in (11, 12, 23, 24) if usable(pose[index], .35)]
    if len(points) < 2:
        return None
    x = sum(point[0] * aspect for point in points) / len(points)
    y = sum(point[1] for point in points) / len(points)
    torso = [distance((pose[s][0] * aspect, pose[s][1]), (pose[h][0] * aspect, pose[h][1]))
             for s, h in ((11, 23), (12, 24)) if usable(pose[s], .35) and usable(pose[h], .35)]
    scale = max(.07, median(torso)) if torso else .14
    return x, y, scale


@dataclass
class Track:
    id: int
    time: float
    position: tuple
    pose: list
    velocity: tuple = (0, 0)


class Tracker:
    """Assign local IDs by predicted torso center and scale, retiring stale tracks."""
    def __init__(self, aspect):
        self.aspect = aspect
        self.tracks = {}
        self.next_id = 1

    def step(self, time, poses):
        self.tracks = {key: track for key, track in self.tracks.items() if time - track.time <= .45}
        detected = [(source_index, pose, center) for source_index, pose in enumerate(poses)
                    if (center := anchor(pose, self.aspect))]
        choices = []
        for index, (_, _, center) in enumerate(detected):
            for track in self.tracks.values():
                gap = time - track.time
                px, py, scale = track.position
                vx, vy = track.velocity
                predicted = (px + gap * vx, py + gap * vy)
                shift = distance(predicted, center) / max(scale, center[2])
                error = shift + .65 * abs(math.log(center[2] / scale))
                if error < .9 + gap * .5:
                    choices.append((error, index, track.id))
        assignments, used = {}, set()
        for error, index, track_id in sorted(choices):
            if index not in assignments and track_id not in used:
                assignments[index] = track_id
                used.add(track_id)
        for index, (source_index, pose, center) in enumerate(detected):
            previous = self.tracks.get(assignments.get(index))
            speed = None
            if previous:
                gap = time - previous.time
                velocity = tuple((center[axis] - previous.position[axis]) / gap for axis in (0, 1))
                differences = [distance((a[0] * self.aspect, a[1]), (b[0] * self.aspect, b[1]))
                               for a, b in zip(previous.pose[11:29], pose[11:29])
                               if usable(a) and usable(b)]
                if len(differences) >= 4 and gap <= .22:
                    fastest_ankle = max([
                        distance((previous.pose[index][0] * self.aspect, previous.pose[index][1]),
                                 (pose[index][0] * self.aspect, pose[index][1]))
                        for index in (27, 28)
                        if usable(pose[index], .70) and usable(previous.pose[index], .70)
                    ], default=0)
                    # A kicking leg can be moving while the hips and hands are steady.
                    robust = max(sorted(differences)[int(.70 * (len(differences) - 1))], .58 * fastest_ankle)
                    speed = robust / (center[2] * gap)
                track = Track(previous.id, time, center, pose, velocity)
            else:
                track = Track(self.next_id, time, center, pose)
                self.next_id += 1
            self.tracks[track.id] = track
            yield track, speed, source_index


@dataclass
class Shape:
    points: list
    torso: float
    angles: dict
    tilt: float
    visibility: float
    legs: list


def geometry(pose, aspect):
    choices = []
    for ids in SIDES:
        points = [(pose[index][0] * aspect, *pose[index][1:]) for index in ids]
        if not all(usable(pose[index]) for index in (ids[0], ids[3])):
            continue
        torso = distance(points[0], points[3])
        if torso < .045:
            continue
        observed = {key: angle(*(points[index] for index in selected))
                    for key, selected in ANGLES.items()
                    if all(usable(pose[ids[index]]) for index in selected)}
        observed = {key: value for key, value in observed.items() if value is not None}
        confidence = sum(point[3] for point in points) / len(points)
        shoulder, _, _, hip, _, _ = points
        tilt = math.degrees(math.atan2(abs(hip[1] - shoulder[1]), abs(hip[0] - shoulder[0])))
        choices.append(Shape(points, torso, observed, tilt, confidence, []))
    if not choices:
        return None
    best = max(choices, key=lambda shape: shape.visibility)
    best.legs = [shape.angles for shape in choices]
    return best


@dataclass(frozen=True)
class Observation:
    family: str
    hint: str | None
    quality: float
    phase: str
    angles: dict

    @property
    def dynamic(self):
        return self.phase in ("up", "mid", "down")


def inversion(shape):
    shoulder, _, wrist, hip, knee, ankle = shape.points
    angles = shape.angles
    s = shape.torso
    if (angles.get("elbow", 0) < 141 or angles.get("shoulder", 0) < 135
            or wrist[1] < shoulder[1] + .30 * s or hip[1] > shoulder[1] - .45 * s):
        return None
    wrists_stacked = abs(wrist[0] - shoulder[0]) < .7 * s
    legs_up = ankle[3] >= .55 and ankle[1] < hip[1] - .62 * s
    if not legs_up and (knee[3] < .55 or knee[1] > hip[1] - .08 * s):
        return None
    extended = angles["elbow"] >= 145 and angles["shoulder"] > 150
    established = wrists_stacked and legs_up and extended and shape.tilt >= 58
    return Observation("handstand", "standard" if established else None,
                       shape.visibility, "hold" if established else "approach", angles)


def lever(shape, pose, aspect):
    shoulder, _, wrist, hip, knee, ankle = shape.points
    angles = shape.angles
    scale = shape.torso
    elbow = angles.get("elbow", 0)
    if shape.tilt > 39 or elbow < 116:
        return None
    legs = [leg for leg in shape.legs if {"knee", "hip"} <= leg.keys()]
    hint = hold_variant(legs, pose, scale, aspect) if legs else None
    if wrist[1] < shoulder[1] - .20 * scale:
        established = elbow >= 141 and shape.tilt <= 30 and wrist[1] < shoulder[1] - .32 * scale
        return Observation("front-lever", hint, shape.visibility, "hold" if established else "approach", angles)
    forward = (shoulder[0] - wrist[0]) * (shoulder[0] - hip[0]) > 0
    if wrist[1] > shoulder[1] + .29 * scale and forward and abs(wrist[0] - shoulder[0]) > .18 * scale:
        established = elbow >= 145 and shape.tilt <= 28 and max(knee[3], ankle[3]) >= .55
        if ankle[3] >= .60 and ankle[1] - hip[1] > .54 * scale and angles.get("knee", 0) >= 145:
            hint = "lean-or-supported"
        return Observation("planche", hint, shape.visibility, "hold" if established else "approach", angles)
    return None


def squat(shape):
    shoulder, _, _, hip, knee, ankle = shape.points
    angles = shape.angles
    if "knee" not in angles or shape.tilt < 42 or not shoulder[1] < hip[1] < ankle[1]:
        return None
    if knee[1] > ankle[1] + .10 * shape.torso or abs(knee[0] - ankle[0]) > 1.15 * shape.torso:
        return None
    knee_angle = angles["knee"]
    upright = knee_angle > 155 and shape.tilt >= 60 and knee[1] - hip[1] > .32 * shape.torso
    phase = "up" if upright else "down" if knee_angle < 110 else "mid"
    return Observation("squat", None, shape.visibility, phase, angles)


def pushup(shape):
    shoulder, _, wrist, hip, _, ankle = shape.points
    angles = shape.angles
    if shape.tilt > 32 or angles.get("hip", 0) < 142 or "elbow" not in angles:
        return None
    if wrist[1] <= shoulder[1] or ankle[1] < hip[1] - .2 * shape.torso:
        return None
    elbow = angles["elbow"]
    phase = "up" if elbow > 150 else "down" if elbow < 108 else "mid"
    return Observation("push-up", None, shape.visibility, phase, angles)


RULES = (inversion, pushup, squat)


def observations(shape, pose, aspect):
    if shape:
        primary = next((reading for rule in RULES if (reading := rule(shape))), None)
        if primary:
            yield primary
        if skill := lever(shape, pose, aspect):
            yield skill


class Attempt:
    def __init__(self, track, timestamp, reading):
        self.track, self.family, self.start = track, reading.family, timestamp
        self.dynamic = reading.dynamic
        self.last = timestamp
        self.last_hold = timestamp
        self.hold_start = None
        self.best_hold = None
        self.reps = 0
        self.rep_state = None
        self.first_rep_start = None
        self.last_rep_end = None
        self.active = False
        self.last_motion = timestamp
        self.votes = {}
        self.shape_runs = []
        self.angle_samples = {key: [] for key in ANGLES}
        self.confidence_sum = self.samples = 0

    def append(self, timestamp, observation, speed):
        self.last = timestamp
        self.samples += 1
        self.confidence_sum += observation.quality
        if speed is not None and speed > .32:
            self.active = True
            self.last_motion = timestamp
        if observation.phase in ("down", "mid"):
            self.last_motion = timestamp
        if observation.hint:
            hint = observation.hint
            self.votes[hint] = self.votes.get(hint, 0) + 1
            if observation.phase == "hold" and self.family in ("planche", "front-lever"):
                if self.shape_runs and self.shape_runs[-1][0] == hint and timestamp - self.shape_runs[-1][2] <= .26:
                    self.shape_runs[-1][2] = timestamp
                else:
                    self.shape_runs.append([hint, timestamp, timestamp])
        phase = observation.phase
        if phase in ("hold", "approach"):
            static = phase == "hold" and (speed is not None and speed <= .52)
            if static:
                if self.hold_start is None or timestamp - self.last_hold > .21:
                    self.hold_start = timestamp
                self.last_hold = timestamp
                interval = (self.hold_start, timestamp)
                if self.best_hold is None or interval[1] - interval[0] > self.best_hold[1] - self.best_hold[0]:
                    self.best_hold = interval
            elif self.hold_start is not None and timestamp - self.last_hold > .21:
                self.hold_start = None
        elif phase == "up":
            if self.rep_state == "down":
                self.reps += 1
                self.last_rep_end = timestamp
            self.rep_state = "up"
            self.rep_start = timestamp
        elif phase == "down" and self.rep_state == "up":
            self.rep_state = "down"
            if self.first_rep_start is None:
                self.first_rep_start = self.rep_start
        if phase in ("hold", "down"):
            for key, value in observation.angles.items():
                samples = self.angle_samples[key]
                if len(samples) < 1200:
                    samples.append(value)

    def result(self, duration):
        span = self.last - self.start
        hold = self.best_hold
        hold_seconds = hold[1] - hold[0] if hold else 0
        dynamic = self.dynamic
        if span < .24 or (dynamic and not self.reps):
            return None
        if self.family == "handstand" and not self.active and hold_seconds < .45:
            return None
        skill = self.family in ("planche", "front-lever")
        if skill and span < .55 and not hold:
            return None
        if dynamic:
            start, end = self.first_rep_start, self.last_rep_end
        else:
            start, end = self.start, min(duration, self.last + .1)
        evidence = min(1, self.confidence_sum / self.samples * (.7 + .3 * min(1, max(hold_seconds, self.reps) / 1.2)))
        hint = max(self.votes, key=self.votes.get) if self.votes else None
        known_static = hold_seconds >= 1.2 and evidence >= .7 and hint == "standard"
        known_dynamic = dynamic and self.reps >= 2 and evidence >= .80
        exercise = EXERCISE_IDS.get(self.family) if known_static or known_dynamic else None
        if not dynamic and hold_seconds < .35:
            hold = None
        variant_intervals = [
            {"shape": name, "start": left, "end": right,
             "variants": variant_choices(self.family, {name: 1})[:4]}
            for name, left, right in self.shape_runs if right - left >= .50
        ]
        return {
            "track": self.track, "start": start, "end": end, "family": self.family,
            "exercise": exercise, "hint": hint,
            "kind": "dynamic" if dynamic else "static" if hold else "possible-failure",
            "evidence": round(evidence, 3),
            "hold_start": hold[0] if hold else None, "hold_end": hold[1] if hold else None,
            "reps": self.reps if dynamic else None,
            "angles": {key: round(median(value), 3) for key, value in self.angle_samples.items() if value},
            "reason": "temporal-pose" if exercise else "review-geometry" if dynamic or hold else "no-established-hold",
            "priority": 4 if skill else 3,
            "scout": {"variants": variant_choices(self.family, self.votes),
                      "variant_intervals": variant_intervals} if skill else {},
        }


def supported_shape(shape):
    shoulder, _, wrist, hip, _, _ = shape.points
    # Quiet support or inversion deserves review. Sitting or kneeling
    # alone shouldn't fill the prioritized queue.
    support = wrist[3] >= .60 and abs(wrist[1] - shoulder[1]) > .36 * shape.torso
    return support and (shape.tilt < 38 or hip[1] < shoulder[1] - .45 * shape.torso)


def candidate(poses, aspect):
    """True when a survey frame could feed an attempt or a hold bucket: any scanner
    rule (including approach phases) or a supported static shape."""
    for pose in poses:
        shape = geometry(pose, aspect)
        if shape and (supported_shape(shape) or next(observations(shape, pose, aspect), None)):
            return True
    return False


class Scanner:
    def __init__(self, info, fps=None):
        self.duration = info["duration"]
        self.aspect = info["width"] / info["height"]
        self.tracker = Tracker(self.aspect)
        self.attempts = {}
        self.collection = Collection(self.duration)
        self.track_indices = []
        # Coarse-to-fine runs mix survey and full-rate frames. A survey frame then
        # stands for the full-rate frames it replaces in the per-bucket counts.
        # At a constant full rate every weight is exactly 1, as before.
        self.fps = fps
        self.previous = None

    def weight(self, timestamp):
        previous, self.previous = self.previous, timestamp
        if not self.fps or previous is None:
            return 1
        return min(4, max(1, round((timestamp - previous) * self.fps)))

    def step(self, timestamp, poses):
        tracked = list(self.tracker.step(timestamp, poses))
        self.track_indices = [[source_index, track.id] for track, _, source_index in tracked]
        static_shape = False
        motion = False
        for track, speed, _ in tracked:
            shape = geometry(track.pose, self.aspect)
            motion |= speed is not None and speed >= .44
            if shape:
                static_shape |= supported_shape(shape)
            for reading in observations(shape, track.pose, self.aspect):
                key = (track.id, reading.family)
                attempt = self.attempts.get(key)
                time_gap = .85 if reading.dynamic else .65
                idle = (attempt and reading.phase == "up" and attempt.reps
                        and timestamp - attempt.last_motion >= 1.6)
                if attempt and (timestamp - attempt.last > time_gap or idle):
                    if item := attempt.result(self.duration):
                        yield item
                    del self.attempts[key]
                    attempt = None
                if attempt is None:
                    attempt = self.attempts[key] = Attempt(track.id, timestamp, reading)
                attempt.append(timestamp, reading, speed)
        self.collection.add_pose(timestamp, people=tracked, motion=motion, shape=static_shape,
                                 weight=self.weight(timestamp))
        for key, attempt in list(self.attempts.items()):
            if timestamp - attempt.last > .85:
                if item := attempt.result(self.duration):
                    yield item
                del self.attempts[key]

    def finish(self):
        for attempt in self.attempts.values():
            if item := attempt.result(self.duration):
                yield item


def prioritize(attempts):
    """Retain ambiguous support near a confirmed repetition without exporting twice."""
    verified_press = [item for item in attempts if item["exercise"] == "push-up"]
    for item in attempts:
        if item["family"] != "planche" or item["hint"] != "lean-or-supported":
            continue
        for press in verified_press:
            # Existing clip context already includes frames before and after the set.
            overlap = min(item["end"], press["end"] + 2) - max(item["start"], press["start"] - 2)
            if item["track"] == press["track"] and overlap >= .80 * (item["end"] - item["start"]):
                item["priority"] = 1
                item["scout"]["context"] = "overlaps-push-up"
                break
    return attempts
