"""Persist and resume authorized downloads before importing them to the archive."""
from collections import deque
from email.message import Message
from http.client import HTTPException
import ipaddress
import json
import os
from pathlib import Path
import queue
import re
from shutil import which
import socket
import subprocess
import sys
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

import psutil

from local_paths import CREATE_NO_WINDOW
from secure_net import https_handler
from media import EXTENSIONS, FFMPEG, Paused
from processing import worker_lock
from store import dump, number, one, required, rows

QUALITIES = (360, 480, 720, 1080)
YOUTUBE = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"}
VIMEO = {"vimeo.com", "www.vimeo.com", "player.vimeo.com"}
CONTENT_EXTENSIONS = {
    "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm",
    "video/x-matroska": ".mkv", "video/x-msvideo": ".avi", "video/mpeg": ".mpeg",
    "video/mp2t": ".mts", "video/x-ms-wmv": ".wmv",
}
MAX_ATTEMPTS = 4


class DownloadFailure(Exception):
    def __init__(self, message, *, retryable=False):
        super().__init__(message)
        self.retryable = retryable


def http_address(value):
    parsed = urlsplit(required(value, "URL", 4096))
    if parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username is not None or parsed.password is not None:
        raise ValueError("Use a public HTTP or HTTPS video link")
    host = parsed.hostname.rstrip(".").encode("idna").decode("ascii").lower()
    if parsed.port not in (None, 443 if parsed.scheme == "https" else 80):
        raise ValueError("Use the standard HTTP or HTTPS port")
    hostpart = f"[{host}]" if ":" in host else host
    safe_path = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
    safe_query = quote(parsed.query, safe=":/?%[]@!$&'()*+,;=-._~")
    return host, urlunsplit((parsed.scheme, hostpart, safe_path, safe_query, ""))


def source_address(value):
    host, url = http_address(value)
    parsed = urlsplit(url)
    fragments = parsed.path.strip("/").split("/")
    if host in YOUTUBE:
        if host in ("youtu.be", "www.youtu.be"):
            identifier = fragments[0]
        elif fragments[0] in ("shorts", "live", "embed"):
            identifier = next(iter(fragments[1:]), "")
        else:
            identifier = parse_qs(parsed.query).get("v", [""])[0]
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", identifier):
            raise ValueError("Paste an individual YouTube video, including Shorts")
        return "youtube", "https://www.youtube.com/watch?v=" + identifier
    if host in VIMEO and not Path(parsed.path).suffix.lower() in EXTENSIONS:
        if not any(part.isdigit() for part in fragments):
            raise ValueError("Paste an individual Vimeo video")
        return "vimeo", url
    return "direct", url


def public_url(value):
    host, url = http_address(value)
    port = 443 if url.startswith("https:") else 80
    try:
        addresses = {ipaddress.ip_address(result[4][0]) for result in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)}
    except socket.gaierror as error:
        raise DownloadFailure("Could not resolve the video host", retryable=True) from error
    if not addresses or any(not address.is_global or address.is_multicast for address in addresses):
        raise DownloadFailure("Download addresses must be publicly reachable")
    return url


class PublicRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, public_url(newurl))


def source_extension(original, response):
    details = Message()
    details["Content-Disposition"] = response.headers.get("Content-Disposition", "")
    supplied = details.get_filename() or ""
    content = response.headers.get_content_type()
    for candidate in (CONTENT_EXTENSIONS.get(content),
                      Path(supplied).suffix.lower(),
                      Path(unquote(urlsplit(response.geturl()).path)).suffix.lower(),
                      Path(unquote(urlsplit(original).path)).suffix.lower()):
        if candidate in EXTENSIONS:
            return candidate
    raise DownloadFailure("This is not a direct video link. Use a downloadable media URL or a supported video service.")


def direct_download(job, folder, progress, check, opener=None):
    opener = opener or build_opener(ProxyHandler(), https_handler(), PublicRedirect())
    url = public_url(job["canonical"])
    part = folder / "source.part"
    metadata = folder / "response.json"
    existing = part.stat().st_size if part.is_file() else 0
    saved = json.loads(metadata.read_text(encoding="utf-8")) if existing and metadata.is_file() else {}
    recovered_total = saved.get("total")
    if recovered_total and existing == recovered_total and saved.get("extension") in EXTENSIONS:
        return part, saved["extension"]
    validator = saved.get("validator")
    range_start = existing if existing and validator else 0
    headers = {"User-Agent": "MOVALYT Video Library/1", "Accept-Encoding": "identity"}
    if range_start:
        headers.update(Range=f"bytes={range_start}-", **{"If-Range": validator})
    try:
        response = opener.open(Request(url, headers=headers), timeout=20)
    except HTTPError as error:
        if error.code == 416 and range_start:
            part.unlink(missing_ok=True)
            metadata.unlink(missing_ok=True)
            return direct_download(job, folder, progress, check, opener)
        raise DownloadFailure(f"Video server returned HTTP {error.code}",
                              retryable=error.code in (408, 425, 429) or error.code >= 500) from error
    except URLError as error:
        raise DownloadFailure(f"Connection failed: {error.reason}", retryable=True) from error
    with response:
        if response.headers.get_content_type() in ("text/html", "application/json", "text/plain"):
            raise DownloadFailure("The link returned a page. A direct downloadable video is required.")
        extension = source_extension(url, response)
        if response.status == 206:
            parts = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
            if not parts or int(parts[1]) != range_start or int(parts[2]) >= int(parts[3]):
                raise DownloadFailure("The server sent an invalid resume range")
            total = int(parts[3])
        elif response.status == 200:
            range_start = 0
            total = int(response.headers["Content-Length"]) if response.headers.get("Content-Length", "").isdigit() else None
        else:
            raise DownloadFailure(f"Unexpected video response HTTP {response.status}")
        etag = response.headers.get("ETag", "")
        next_validator = etag if etag and not etag.startswith("W/") else response.headers.get("Last-Modified")
        if response.status == 206:
            next_validator = next_validator or validator
        with part.open("ab" if range_start else "wb") as output:
            temporary = metadata.with_suffix(".partial")
            temporary.write_text(dump({"validator": next_validator, "total": total, "extension": extension}),
                                 encoding="utf-8")
            temporary.replace(metadata)
            read = range_start
            progress(read, total)
            try:
                while block := response.read(256 * 1024):
                    check()
                    output.write(block)
                    read += len(block)
                    progress(read, total)
            except (OSError, HTTPException) as error:
                raise DownloadFailure(f"Transfer interrupted: {error}", retryable=True) from error
        if read == 0 or (total is not None and read != total):
            raise DownloadFailure("Video transfer was incomplete", retryable=True)
    return part, extension


def platform_download(job, folder, progress, check):
    quality = job["quality"]
    extractor = "Youtube" if job["provider"] == "youtube" else "Vimeo"
    fmt = (f"bv[height<={quality}][ext=mp4]+ba[ext=m4a]/"
           f"b[height<={quality}][ext=mp4]/bv[height<={quality}]+ba/b[height<={quality}]")
    command = [
        sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-plugin-dirs", "--no-playlist",
        "--use-extractors", extractor, "--no-cookies", "--no-cookies-from-browser",
        "--no-remote-components", "--no-js-runtimes", "--js-runtimes", "node",
        "--no-mtime", "--continue", "--no-overwrites", "--no-warnings",
        "--socket-timeout", "20", "--retries", "1", "--fragment-retries", "1",
        "--match-filter", "!is_live", "--newline", "--progress", "--no-simulate",
        "--progress-template", "download:progress:%(progress.downloaded_bytes)s:%(progress.total_bytes,progress.total_bytes_estimate)s",
        "--print", "after_move:ready:%(filepath)s", "--ffmpeg-location", which(FFMPEG) or FFMPEG,
        "--merge-output-format", "mp4/mkv", "-f", fmt,
        "-o", str(folder / "source.%(ext)s"), "--", job["canonical"],
    ]
    lines = queue.SimpleQueue()
    recent = deque(maxlen=8)
    finished = None
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, encoding="utf-8", errors="replace", creationflags=CREATE_NO_WINDOW) as process:
        def consume():
            for line in process.stdout:
                lines.put(line.rstrip())
            lines.put(None)

        reader = threading.Thread(target=consume, daemon=True)
        reader.start()
        try:
            while True:
                check()
                try:
                    line = lines.get(timeout=.25)
                except queue.Empty:
                    continue
                if line is None:
                    break
                if line.startswith("ready:"):
                    finished = Path(line[6:]).resolve()
                elif line.startswith("progress:"):
                    current, _, total = line[9:].partition(":")
                    progress(int(current) if current.isdigit() else 0, int(total) if total.isdigit() else None)
                elif line:
                    recent.append(line)
            result = process.wait(timeout=30)
        finally:
            if process.poll() is None:
                try:
                    children = psutil.Process(process.pid).children(recursive=True)
                except psutil.NoSuchProcess:
                    children = []
                for child in reversed(children):
                    try:
                        child.kill()
                    except psutil.NoSuchProcess:
                        pass
                process.kill()
                process.wait()
            reader.join(2)
    if result or not finished or finished.parent != folder.resolve() or finished.suffix.lower() not in EXTENSIONS:
        message = next((line for line in reversed(recent) if "ERROR:" in line), "The service did not provide a downloadable video")
        transient = any(term in message.lower() for term in ("timed out", "http error 429", "http error 5", "connection reset"))
        raise DownloadFailure(message, retryable=transient)
    return finished, finished.suffix.lower()


class Downloads:
    def __init__(self, archive, processor):
        self.archive, self.processor = archive, processor
        self.root = archive.root / "downloads"
        self.root.mkdir(exist_ok=True)
        self.stop = threading.Event()
        self.wakeup = threading.Event()

    def enqueue(self, urls, quality, rights, allowed):
        if allowed is not True:
            raise ValueError("Confirm you are authorized to download and process these videos")
        rights = required(rights, "permission", 1200)
        quality = number(quality, "quality", min(QUALITIES), max(QUALITIES), integer=True)
        if quality not in QUALITIES:
            raise ValueError("Choose a supported maximum download height")
        if isinstance(urls, str):
            urls = urls.split()
        if not isinstance(urls, list) or not 1 <= len(urls) <= 1000:
            raise ValueError("Provide between 1 and 1,000 video links")
        accepted, duplicates, errors = [], [], []
        with self.archive.db(write=True) as db:
            for index, value in enumerate(urls, start=1):
                try:
                    provider, canonical = source_address(value)
                except (ValueError, UnicodeError):
                    errors.append({"line": index, "error": "Invalid or unsupported video URL"})
                    continue
                cursor = db.execute("""
                    INSERT INTO downloads(url,canonical,provider,quality,rights)
                    VALUES(?,?,?,?,?) ON CONFLICT(canonical) DO NOTHING
                """, (value.strip(), canonical, provider, quality, rights))
                if cursor.rowcount:
                    accepted.append(cursor.lastrowid)
                else:
                    duplicates.append(one(db, "SELECT id FROM downloads WHERE canonical=?", (canonical,))["id"])
        self.wakeup.set()
        return {"accepted": accepted, "duplicates": duplicates, "errors": errors}

    def listing(self, page):
        with self.archive.db() as db:
            return rows(db, "SELECT * FROM downloads ORDER BY id DESC LIMIT 60 OFFSET ?", (page * 60,))

    def change(self, identity, action):
        with self.archive.db(write=True) as db:
            job = one(db, "SELECT * FROM downloads WHERE id=?", (identity,))
            if not job:
                raise LookupError("Download not found")
            if action == "pause" and job["state"] in ("queued", "running"):
                db.execute("UPDATE downloads SET state='paused' WHERE id=?", (identity,))
            elif action in ("resume", "retry") and job["state"] in ("paused", "error"):
                db.execute("""
                    UPDATE downloads SET state='queued',next_run=0,error=NULL,
                        attempts=CASE WHEN state='error' THEN 0 ELSE attempts END WHERE id=?
                """, (identity,))
            elif action not in ("pause", "resume", "retry"):
                raise ValueError("Choose pause, resume or retry")
        self.wakeup.set()

    def bulk(self, action):
        with self.archive.db(write=True) as db:
            if action == "pause":
                db.execute("UPDATE downloads SET state='paused' WHERE state IN ('queued','running')")
            elif action == "resume":
                db.execute("UPDATE downloads SET state='queued',next_run=0,error=NULL WHERE state='paused'")
            else:
                raise ValueError("Choose pause or resume")
        self.wakeup.set()

    def run(self, once=False):
        with worker_lock(self.root / "worker.lock"):
            with self.archive.db(write=True) as db:
                db.execute("UPDATE downloads SET state='queued' WHERE state='running'")
            while not self.stop.is_set():
                self.wakeup.clear()
                with self.archive.db(write=True) as db:
                    job = one(db, "SELECT * FROM downloads WHERE state='queued' AND next_run<=? ORDER BY id LIMIT 1",
                              (time.time(),))
                    if job:
                        db.execute("UPDATE downloads SET state='running',error=NULL WHERE id=?", (job["id"],))
                if job is None:
                    if once:
                        return
                    self.wakeup.wait(timeout=1)
                else:
                    self.process(job)

    def process(self, job):
        identity = job["id"]
        folder = self.root / str(identity)
        folder.mkdir(exist_ok=True)
        last_checked = last_progress = 0.0

        def check(force=False):
            nonlocal last_checked
            if self.stop.is_set():
                raise Paused()
            current = time.monotonic()
            if force or current - last_checked >= .2:
                last_checked = current
                with self.archive.db() as db:
                    if one(db, "SELECT state FROM downloads WHERE id=?", (identity,))["state"] != "running":
                        raise Paused()

        def progress(current, total, force=False):
            nonlocal last_progress
            now = time.monotonic()
            if force or now - last_progress >= .4:
                last_progress = now
                with self.archive.db(write=True) as db:
                    db.execute("UPDATE downloads SET bytes=?,total=? WHERE id=?", (current, total, identity))

        try:
            grab = direct_download if job["provider"] == "direct" else platform_download
            path, extension = grab(job, folder, progress, check)
            check(force=True)
            progress(path.stat().st_size, path.stat().st_size, force=True)
            label = Path(unquote(urlsplit(job["canonical"]).path)).stem
            if job["provider"] != "direct":
                label = job["provider"] + "-" + str(identity)
            name = re.sub(r"[^\w. -]", "_", label)[:180].strip(". ") or "download-" + str(identity)
            with path.open("rb") as stream:
                imported = self.archive.accept_source(stream, name + extension, job["url"],
                                                      job["rights"], self.processor.spec)
            with self.archive.db(write=True) as db:
                db.execute("""
                    UPDATE downloads SET state='done',video=?,processing_job=?,error=NULL,duplicate_content=?
                    WHERE id=?
                """, (imported["video"], imported["job"], imported["duplicate"], identity))
            for item in folder.iterdir():
                if item.is_file():
                    item.unlink(missing_ok=True)
            self.processor.wakeup.set()
        except Paused:
            with self.archive.db(write=True) as db:
                db.execute("UPDATE downloads SET state='queued' WHERE id=? AND state='running'", (identity,))
        except (ValueError, OSError, DownloadFailure, subprocess.SubprocessError) as error:
            attempt = job["attempts"] + 1
            retry = isinstance(error, DownloadFailure) and error.retryable and attempt < MAX_ATTEMPTS
            with self.archive.db(write=True) as db:
                db.execute("""
                    UPDATE downloads SET state=?,attempts=?,error=?,next_run=? WHERE id=? AND state='running'
                """, ("queued" if retry else "error", attempt, str(error)[:360],
                       time.time() + 2 ** attempt if retry else 0, identity))
