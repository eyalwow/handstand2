"""Run a real-file installation check without changing the user's archive."""
from contextlib import closing
import json
from pathlib import Path
import platform
from tempfile import TemporaryDirectory

from media import cut, probe
from processing import Processor, configuration
from store import Archive, rows


def verify(path, model, actions, model_folder):
    from server import build_app

    source = Path(path)
    original = probe(source)
    with TemporaryDirectory(prefix="movalyt-verify-") as temporary:
        root = Path(temporary)
        sample = root / "sample.mp4"
        direct = original["duration"] <= 30
        if not direct:
            cut(source, original, 0, 30, sample)
        source = source if direct else sample
        archive = Archive(root / "archive")
        if actions != "off":
            import shutil
            if model_folder.is_dir():
                shutil.copytree(model_folder, archive.root / "models" / model_folder.name)
        spec = configuration(model, 8, 480, 2, "cpu", actions)
        processor = Processor(archive, model, spec)
        for name in (source.name, "copy" + source.suffix):
            with source.open("rb") as stream:
                duplicate = archive.accept_source(stream, name, "Authorized installation smoke test",
                                                  "Local test selected by operator", spec)
        if not duplicate["duplicate"]:
            raise RuntimeError("Duplicate video was queued twice")
        processor.run(once=True)
        with archive.db() as db:
            jobs = rows(db, "SELECT * FROM jobs")
            if len(jobs) != 1 or jobs[0]["state"] != "done":
                raise RuntimeError("Video processing failed: " + str(jobs[0]["error"] if jobs else "job missing"))
            clips = rows(db, "SELECT * FROM clips ORDER BY priority DESC,id")
        if not clips:
            raise RuntimeError("No playable review windows")
        stats = json.loads(jobs[0]["stats"])
        client = build_app(archive, processor).test_client()
        with closing(client.get("/api/clip/" + str(clips[0]["id"]) + "/video", headers={"Range": "bytes=0-127"})) as response:
            if response.status_code != 206 or b"ftyp" not in response.data:
                raise RuntimeError("The clip could not be read over HTTP")
        return {
            "platform": platform.platform(), "source_duration": original["duration"],
            "tested_seconds": stats["source_seconds"], "pose_frames": stats["pose_frames"],
            "review_windows": len(clips), "duration_seconds": stats["wall_seconds"],
            "encoder_preferred": stats["preferred_encoder"], "encoders_used": stats.get("actual_encoders", []),
            "action_devices": stats.get("action_devices", []),
            "action_warning": stats.get("action_warning"), "action_error": stats.get("action_error"),
            "duplicate": True, "http_range": True,
        }
