"""Paths shared with the Windows launcher, before dependencies are installed."""
import hashlib
import os
from pathlib import Path
import subprocess

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def default_root():
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "MOVALYT" / "VideoLibrary"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "movalyt-video"


def archive_identity(root):
    canonical = os.path.normcase(str(Path(root).expanduser().resolve()))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]
