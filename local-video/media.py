"""FFmpeg I/O and the pluggable local pose backend."""
from functools import lru_cache
import hashlib
import json
import math
import os
import subprocess
import threading
from pathlib import Path
from urllib.request import urlopen

from local_paths import CREATE_NO_WINDOW

EXTENSIONS = {".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".mpeg", ".mpg", ".mts", ".m2ts", ".wmv"}
MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task"
MODEL_SHA256 = "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1"
FFMPEG = os.environ.get("MOVALYT_FFMPEG", "ffmpeg")
FFPROBE = os.environ.get("MOVALYT_FFPROBE", "ffprobe")
INPUT = ["-protocol_whitelist", "file", "-format_whitelist",
         "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,asf"]
RENDER_LOCK = threading.Lock()


class Paused(Exception):
    pass


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fetch_model(path):
    if path.is_file() and sha256(path) == MODEL_SHA256:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".download")
    try:
        with urlopen(MODEL_URL, timeout=45) as response, temporary.open("wb") as output:
            while data := response.read(1024 * 1024):
                output.write(data)
        if sha256(temporary) != MODEL_SHA256:
            raise ValueError("MediaPipe model checksum mismatch")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def probe(path):
    result = subprocess.run(
        [FFPROBE, "-v", "error", *INPUT, "-show_streams", "-show_format", "-of", "json", str(path)],
        capture_output=True, check=False, timeout=90, creationflags=CREATE_NO_WINDOW,
    )
    if result.returncode:
        raise ValueError("FFprobe could not read a supported video")
    info = json.loads(result.stdout)
    videos = [stream for stream in info.get("streams", [])
              if stream.get("codec_type") == "video" and not stream.get("disposition", {}).get("attached_pic")]
    if not videos:
        raise ValueError("No decodable video stream")
    stream = videos[0]
    duration = next((float(value) for value in (stream.get("duration"), info["format"].get("duration"))
                     if value not in (None, "N/A") and math.isfinite(float(value)) and float(value) > 0), None)
    width, height = stream["width"], stream["height"]
    sar = stream.get("sample_aspect_ratio") or "1:1"
    numerator, denominator = (int(value) for value in sar.split(":")) if ":" in sar else (1, 1)
    if numerator > 0 and denominator > 0:
        width = round(width * numerator / denominator)
    rotation = next((float(side["rotation"]) for side in stream.get("side_data_list", [])
                     if "rotation" in side), float(stream.get("tags", {}).get("rotate", 0)))
    if abs(rotation) % 180 > 45 and abs(rotation) % 180 < 135:
        width, height = height, width
    if not duration or min(width, height) < 2:
        raise ValueError("Invalid video duration or dimensions")
    return {"duration": duration, "width": width, "height": height, "stream": stream["index"]}


def dimensions(info, maximum):
    ratio = min(1, maximum / max(info["width"], info["height"]))
    return tuple(max(2, round(info[key] * ratio / 2) * 2) for key in ("width", "height"))


def ffmpeg(path, start):
    return [FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "2",
            "-filter_threads", "2", "-ss", f"{start:.6f}", *INPUT, "-i", str(path)]


@lru_cache(maxsize=1)
def encoder():
    requested = os.environ.get("MOVALYT_ENCODER", "libx264")
    allowed = {
        "libx264": ["-preset", "veryfast", "-crf", "22"],
        "h264_nvenc": ["-preset", "p4", "-cq", "23"],
        "h264_qsv": ["-global_quality", "23"],
        "h264_amf": ["-quality", "speed", "-qp_i", "22", "-qp_p", "23"],
    }
    if requested not in {*allowed, "auto"}:
        raise ValueError("MOVALYT_ENCODER must be auto, libx264, h264_nvenc, h264_qsv or h264_amf")
    candidates = ("h264_nvenc", "h264_qsv", "h264_amf") if requested == "auto" else (requested,)
    for candidate in candidates:
        if candidate == "libx264":
            break
        try:
            test = subprocess.run([
                FFMPEG, "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=128x128:r=10",
                "-frames:v", "3", "-c:v", candidate, *allowed[candidate], "-f", "null", "-",
            ], capture_output=True, check=False, timeout=10, creationflags=CREATE_NO_WINDOW)
        except subprocess.TimeoutExpired:
            continue
        if not test.returncode:
            return candidate, allowed[candidate]
    return "libx264", allowed["libx264"]


def cut(path, info, start, end, target, check=lambda: None, on_encode=None):
    if target.is_file():
        return target
    with RENDER_LOCK:
        if target.is_file():
            return target
        width, height = dimensions(info, 960)
        temporary = target.with_suffix(".partial.mp4")
        target.parent.mkdir(parents=True, exist_ok=True)
        prefix = ffmpeg(path, start) + [
            "-t", f"{end - start:.6f}", "-map", f"0:{info['stream']}", "-map", "0:a:0?",
            "-sn", "-dn", "-vf", f"scale={width}:{height},setsar=1",
        ]
        codec, settings = encoder()
        profiles = [(codec, settings)]
        if codec != "libx264":
            profiles.append(("libx264", ["-preset", "veryfast", "-crf", "22"]))
        try:
            for name, settings in profiles:
                command = prefix + [
                    "-c:v", name, *settings, "-pix_fmt", "yuv420p", "-threads", "2",
                    "-c:a", "aac", "-movflags", "+faststart", "-y", str(temporary),
                ]
                with subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=CREATE_NO_WINDOW) as process:
                    while True:
                        try:
                            _, errors = process.communicate(timeout=.25)
                            break
                        except subprocess.TimeoutExpired:
                            try:
                                check()
                            except Paused:
                                process.kill()
                                process.communicate()
                                raise
                    if process.returncode == 0 and temporary.is_file():
                        temporary.replace(target)
                        if on_encode:
                            on_encode(name)
                        return target
            raise ValueError("FFmpeg clip export failed: " + errors.decode(errors="replace")[-350:])
        finally:
            temporary.unlink(missing_ok=True)


class MediaPipePose:
    id = "mediapipe-0.10.21-v1"

    def __init__(self, model, people, delegate):
        self.model, self.people, self.delegate = model, people, delegate

    def extract(self, path, info, start, end, fps, maximum, check):
        import mediapipe as mp
        import numpy as np

        width, height = dimensions(info, maximum)
        delegate = mp.tasks.BaseOptions.Delegate
        options = mp.tasks.vision.PoseLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(self.model),
                                             delegate=delegate.GPU if self.delegate == "gpu" else delegate.CPU),
            running_mode=mp.tasks.vision.RunningMode.VIDEO, num_poses=self.people,
            min_pose_detection_confidence=.55, min_pose_presence_confidence=.55,
        )
        # Each chunk starts a fresh model so resumed chunks have identical inputs.
        command = ffmpeg(path, start) + [
            "-t", f"{end - start:.6f}", "-map", f"0:{info['stream']}", "-an", "-sn", "-dn",
            "-vf", f"fps={fps}:start_time=0:round=near,scale={width}:{height},setsar=1",
            "-pix_fmt", "rgb24", "-f", "rawvideo", "-threads", "1", "pipe:1",
        ]
        with mp.tasks.vision.PoseLandmarker.create_from_options(options) as model:
            with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW) as process:
                try:
                    frame_size = width * height * 3
                    index = 0
                    while raw := process.stdout.read(frame_size):
                        check()
                        if len(raw) != frame_size:
                            raise ValueError("Incomplete FFmpeg frame")
                        pixels = np.frombuffer(raw, dtype=np.uint8).reshape(height, width, 3)
                        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=pixels)
                        result = model.detect_for_video(image, round(index * 1000 / fps))
                        poses = [
                            [[round(point.x, 5), round(point.y, 5), round(point.z, 5),
                              round(min(point.visibility, point.presence), 4)]
                             for point in pose]
                            for pose in result.pose_landmarks
                        ]
                        yield round(start + index / fps, 6), poses
                        index += 1
                    if process.wait():
                        raise ValueError("FFmpeg failed to decode source")
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.wait()


POSE_BACKENDS = {MediaPipePose.id: MediaPipePose}


def sampled_images(path, info, start, end, fps, width, height, check, *, grayscale=False):
    """Read a fixed-rate source window in constant memory."""
    import numpy as np

    pixel_format, channels = ("gray", 1) if grayscale else ("bgr24", 3)
    size = width * height * channels
    filter_chain = (
        f"fps={fps}:start_time=0:round=near,"
        f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1"
    )
    command = ffmpeg(path, start) + [
        "-t", f"{end - start:.6f}", "-map", f"0:{info['stream']}", "-an", "-sn", "-dn",
        "-vf", filter_chain, "-pix_fmt", pixel_format, "-f", "rawvideo", "-threads", "1", "pipe:1",
    ]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW) as process:
        try:
            index = 0
            while raw := process.stdout.read(size):
                check()
                if len(raw) != size:
                    raise ValueError("Incomplete video frame")
                yield start + index / fps, np.frombuffer(raw, dtype=np.uint8).reshape(height, width, channels)
                index += 1
            if process.wait():
                raise ValueError("FFmpeg failed to decode review frames")
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def motion_samples(path, info, start, end, check):
    """Detect local temporal changes even if the pose backend has no landmarks."""
    import numpy as np

    previous = None
    for timestamp, gray in sampled_images(path, info, start, end, 4, 160, 120, check, grayscale=True):
        current = gray.astype(np.int16)
        if previous is not None and timestamp >= start:
            delta = current - previous
            delta -= int(np.median(delta))
            changed = np.count_nonzero(np.abs(delta) >= 16) / delta.size
            # Large scene changes are not localized evidence of an exercise.
            yield round(timestamp, 4), .012 <= changed <= .50, changed > .50
        previous = current
