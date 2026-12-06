"""Local MOVALYT library server and batch command line."""
import argparse
from contextlib import closing
import json
import os
import platform
import shutil
from pathlib import Path
import sqlite3
from threading import Thread
from urllib.parse import unquote

import psutil
from flask import Flask, Response, jsonify, request, send_file, send_from_directory
from waitress import serve

from action_model import MODEL_ID, openvino_core, setup as setup_action_model
from downloads import Downloads
from evaluation import configurations, run_report
from local_paths import archive_identity, default_root
from media import EXTENSIONS, FFMPEG, FFPROBE, cut, encoder, fetch_model
from parallel import auto_workers
from processing import Processor, configuration
from secure_net import trust_source
from store import Archive, ROOT, dump, number, one, rows, trimmed


def diagnostics(action_device):
    info = {
        "platform": platform.platform(), "python": platform.python_version(),
        "tools": {command: shutil.which(command) for command in ("node", FFMPEG, FFPROBE)},
        "encoder_requested": os.environ.get("MOVALYT_ENCODER", "libx264"),
        "action_device_requested": action_device,
        "tls_trust": trust_source(), "cpu_logical": psutil.cpu_count(), "cpu_physical": psutil.cpu_count(logical=False),
        "memory_total_mib": psutil.virtual_memory().total // 2**20,
        "memory_available_mib": psutil.virtual_memory().available // 2**20, "workers_auto": auto_workers(),
    }
    if info["tools"][FFMPEG]:
        info["encoder_probe"] = encoder()[0]
    try:
        info["openvino_devices"] = openvino_core().available_devices
    except (ImportError, RuntimeError):
        info["openvino_devices"] = []
    return info


def build_app(archive, processor, downloads=None):
    app = Flask(__name__, static_folder="static", static_url_path="/static")
    downloads = downloads or Downloads(archive, processor)
    app.config["TRUSTED_HOSTS"] = ["127.0.0.1", "localhost", "::1", "[::1]"]

    @app.before_request
    def local_writes_only():
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            origin = request.headers.get("Origin")
            if request.headers.get("X-MOVALYT-Local") != "1" or (origin and origin != request.host_url.rstrip("/")):
                return jsonify(error="Only the local MOVALYT client can change this archive"), 403

    @app.after_request
    def local_headers(response):
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; media-src 'self'; "
            "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; "
            "base-uri 'none'; form-action 'self'; object-src 'none'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(ValueError)
    @app.errorhandler(LookupError)
    @app.errorhandler(sqlite3.IntegrityError)
    def problem(error):
        status = 404 if isinstance(error, LookupError) else 400
        return jsonify(error=str(error)), status

    @app.errorhandler(RuntimeError)
    def engine_error(error):
        app.logger.error("MOVALYT engine: %s", error)
        return jsonify(error=str(error)), 500

    def data():
        value = request.get_json(silent=True)
        if not isinstance(value, dict):
            raise ValueError("Expected a JSON object")
        return value

    def page():
        return number(request.args.get("page", 0), "page", 0, 1000000, integer=True)

    @app.get("/")
    def index():
        return app.send_static_file("index.html")

    @app.get("/fonts/<name>")
    def fonts(name):
        return send_from_directory(ROOT.parent / "vercel-app" / "assets" / "fonts", name)

    @app.get("/api/health")
    def health():
        return jsonify(service="movalyt-video-library", archive=archive_identity(archive.root),
                       scanner=processor.spec["scanner"], actions=processor.spec.get("action_device", "off"),
                       mode=processor.spec.get("mode", "accurate"), workers=processor.workers)

    @app.get("/api/overview")
    def overview():
        with archive.db() as db:
            return jsonify(
                videos=one(db, "SELECT count(*) AS total FROM videos")["total"],
                jobs={row["state"]: row["total"] for row in rows(db, "SELECT state,count(*) total FROM jobs GROUP BY state")},
                pending=one(db, """
                    SELECT count(*) AS total FROM clips c JOIN jobs j ON j.id=c.job
                    LEFT JOIN reviews r ON r.clip=c.id
                    WHERE j.state='done' AND (r.status='pending' OR r.id IS NULL)
                      AND j.id=(SELECT max(last.id) FROM jobs last WHERE last.video=j.video AND last.state='done')
                """)["total"],
                approved=one(db, "SELECT count(*) AS total FROM reviews WHERE status='approved'")["total"],
                catalog=one(db, "SELECT count(*) AS total FROM catalog")["total"],
                worker_error=processor.failure,
            )

    @app.get("/api/catalog")
    def catalog():
        with archive.db() as db:
            return jsonify(entries=archive.catalog(db), categories=rows(db, "SELECT * FROM categories ORDER BY name"))

    @app.post("/api/category")
    def category():
        archive.add_category(data())
        return jsonify(ok=True), 201

    @app.post("/api/exercise")
    def exercise():
        archive.add_exercise(data())
        return jsonify(ok=True), 201

    @app.patch("/api/exercise/<exercise_id>")
    def target(exercise_id):
        target_count = number(data().get("target"), "target", 0, 100000, integer=True)
        with archive.db(write=True) as db:
            if not db.execute("UPDATE catalog SET target=? WHERE id=?", (target_count, exercise_id)).rowcount:
                raise LookupError("Exercise not found")
        return jsonify(ok=True)

    @app.get("/api/downloads")
    def download_queue():
        return jsonify(downloads.listing(page()))

    @app.post("/api/downloads")
    def add_downloads():
        value = data()
        return jsonify(downloads.enqueue(value.get("urls"), value.get("quality", 720),
                                         value.get("rights"), value.get("allowed"))), 201

    @app.post("/api/downloads/queue")
    def change_download_queue():
        downloads.bulk(data().get("action"))
        return jsonify(ok=True)

    @app.post("/api/downloads/<int:identity>")
    def change_download(identity):
        downloads.change(identity, data().get("action"))
        return jsonify(ok=True)

    @app.get("/api/jobs")
    def jobs():
        return jsonify(processor.jobs(page()))

    @app.post("/api/upload")
    def upload():
        filename = unquote(request.headers.get("X-Filename", ""))
        origin = unquote(request.headers.get("X-Origin", ""))
        rights = unquote(request.headers.get("X-Rights", ""))
        result = archive.accept_source(request.stream, filename, origin, rights, processor.spec)
        processor.wakeup.set()
        return jsonify(result), 200 if result["duplicate"] else 201

    @app.post("/api/job/<int:job_id>")
    def update_job(job_id):
        command = data().get("action")
        if command not in ("pause", "resume"):
            raise ValueError("Choose pause or resume")
        with archive.db(write=True) as db:
            job = one(db, "SELECT * FROM jobs WHERE id=?", (job_id,))
            if job is None:
                raise LookupError("Job not found")
            if command == "pause" and job["state"] in ("queued", "running"):
                db.execute("UPDATE jobs SET state='paused' WHERE id=?", (job_id,))
            if command == "resume" and job["state"] in ("paused", "error"):
                if job["scanner"] != processor.spec["scanner"]:
                    job_id = archive.queue(db, job["video"], processor.spec)
                db.execute("""
                    UPDATE jobs SET state='queued',error=NULL WHERE id=? AND state IN ('paused','error')
                """, (job_id,))
        processor.wakeup.set()
        return jsonify(ok=True, job=job_id)

    @app.post("/api/video/<video_id>/rescan")
    def rescan_video(video_id):
        with archive.db(write=True) as db:
            job = archive.queue(db, video_id, processor.spec)
        processor.wakeup.set()
        return jsonify(job=job)

    @app.get("/api/videos")
    def videos():
        with archive.db() as db:
            term = request.args.get("q", "")[:200]
            return jsonify(rows(db, """
                SELECT v.*,i.name,i.origin,i.rights,(SELECT count(*) FROM imports WHERE video=v.id) AS imports
                FROM videos v JOIN imports i ON i.id=(SELECT min(id) FROM imports WHERE video=v.id)
                WHERE (?='' OR instr(lower(i.name),lower(?))>0) ORDER BY v.created DESC,v.id LIMIT 60 OFFSET ?
            """, (term, term, 60 * page())))

    @app.get("/api/video/<video_id>")
    def details(video_id):
        with archive.db() as db:
            video = archive.video(video_id, db)
            return jsonify(
                **video,
                imports=rows(db, "SELECT * FROM imports WHERE video=? ORDER BY id", (video_id,)),
                athletes=rows(db, """
                    SELECT a.* FROM athletes a JOIN video_athletes va ON va.athlete=a.id WHERE va.video=?
                """, (video_id,)),
                coverage=rows(db, "SELECT * FROM coverage WHERE video=? ORDER BY start", (video_id,)),
            )

    @app.put("/api/video/<video_id>/roster")
    def roster(video_id):
        value = data()
        archive.roster(video_id, value.get("athletes"), value.get("split"))
        return jsonify(ok=True)

    @app.get("/api/video/<video_id>/source")
    def source(video_id):
        video = archive.video(video_id)
        return send_file(archive.source(video), conditional=True)

    @app.get("/api/video/<video_id>/window")
    def window(video_id):
        video = archive.video(video_id)
        start, end = trimmed(request.args, video["duration"])
        if end - start > 120:
            raise ValueError("Choose a source preview window up to 120 seconds")
        start, end, target = archive.clip_window(video, start, end)
        return send_file(cut(archive.source(video), video, start, end, target), conditional=True)

    @app.get("/api/clips")
    def clips():
        family = request.args.get("family", "")
        exercise_id = request.args.get("exercise", "")
        state = request.args.get("state", "")
        evidence = number(request.args.get("evidence", 0), "evidence", 0, 1)
        mode = request.args.get("mode", "all")
        modes = {"all": "", "activity": "AND a.kind='activity'", "coverage": "AND a.kind='coverage'",
                 "skills": "AND a.family IN ('planche','front-lever')",
                 "proposals": "AND a.kind<>'coverage'"}
        if mode not in modes:
            raise ValueError("Unknown review filter")
        sort = "evidence DESC,priority DESC,latest DESC,start ASC" if request.args.get("sort") == "evidence" else "priority DESC,coalesce(json_extract(scout,'$.review_rank'),0) DESC,latest DESC,start ASC"
        with archive.db() as db:
            return jsonify(rows(db, f"""
                WITH archive_clips AS (
                    SELECT c.id AS id,r.id AS review_id,j.video,c.job,c.track,
                           coalesce(r.start,c.start) AS start,coalesce(r.end,c.end) AS end,
                           CASE WHEN r.id IS NOT NULL THEN r.exercise ELSE c.exercise END AS exercise,
                           coalesce(e.family,c.family) AS family,
                           c.kind,c.hint,c.evidence,coalesce(r.status,'pending') AS status,j.id AS latest,c.priority,c.scout
                    FROM clips c JOIN jobs j ON j.id=c.job
                    LEFT JOIN reviews r ON r.clip=c.id
                    LEFT JOIN catalog e ON e.id=r.exercise
                    WHERE j.state='done' AND (
                       j.id=(SELECT max(last.id) FROM jobs last WHERE last.video=j.video AND last.state='done')
                       OR r.id IS NOT NULL)
                    UNION ALL
                    SELECT NULL,r.id,r.video,NULL,NULL,r.start,r.end,r.exercise,e.family,'manual',NULL,NULL,
                           r.status,2147483647,5,'{{}}'
                    FROM reviews r LEFT JOIN catalog e ON e.id=r.exercise WHERE r.clip IS NULL
                )
                SELECT a.*,i.name,v.duration FROM archive_clips a JOIN videos v ON a.video=v.id
                JOIN imports i ON i.id=(SELECT min(id) FROM imports WHERE video=a.video)
                WHERE (?='' OR a.family=?) AND (?='' OR a.exercise=? OR (?='unknown' AND a.exercise IS NULL))
                      AND (?='' OR a.status=?) AND coalesce(a.evidence,0)>=? {modes[mode]}
                ORDER BY {sort} LIMIT 60 OFFSET ?
            """, (family, family, exercise_id, exercise_id, exercise_id, state, state, evidence, 60 * page())))

    def clip_detail(clip_id=None, review_id=None):
        with archive.db() as db:
            clip = None
            if clip_id is not None:
                clip = one(db, """
                    SELECT c.*,j.video FROM clips c JOIN jobs j ON j.id=c.job WHERE c.id=?
                """, (clip_id,))
                review = one(db, "SELECT * FROM reviews WHERE clip=?", (clip_id,))
            else:
                review = one(db, "SELECT * FROM reviews WHERE id=? AND clip IS NULL", (review_id,))
            if clip is None and review is None:
                raise LookupError("Clip not found")
            value = review or clip
            video = archive.video(value["video"], db)
            origins = rows(db, "SELECT name,origin,rights FROM imports WHERE video=? ORDER BY id", (video["id"],))
            origin = origins[0]
            start, end, target = archive.clip_window(video, value["start"] - 2, value["end"] + 2)
            return {"clip": clip, "review": review, "video": video, "origin": origin,
                    "imports": origins, "window_start": start, "window_end": end}, target

    @app.get("/api/clip/<int:clip_id>")
    def clip(clip_id):
        return jsonify(clip_detail(clip_id=clip_id)[0])

    @app.get("/api/manual/<int:review_id>")
    def manual(review_id):
        return jsonify(clip_detail(review_id=review_id)[0])

    @app.get("/api/clip/<int:clip_id>/video")
    @app.get("/api/manual/<int:review_id>/video")
    def clip_video(clip_id=None, review_id=None):
        detail, path = clip_detail(clip_id, review_id)
        video = detail["video"]
        cut(archive.source(video), video, detail["window_start"], detail["window_end"], path)
        return send_file(path, mimetype="video/mp4", conditional=True, download_name=f"movalyt-{clip_id or review_id}.mp4")

    @app.get("/api/clip/<int:clip_id>/variation/<int:index>")
    def variation_clip(clip_id, index):
        detail, _ = clip_detail(clip_id=clip_id)
        video = detail["video"]
        variants = json.loads(detail["clip"]["scout"]).get("variant_intervals", [])
        if index >= len(variants):
            raise LookupError("Variation window not found")
        window = variants[index]
        start, end, path = archive.clip_window(video, window["start"] - 2, window["end"] + 2)
        return send_file(cut(archive.source(video), video, start, end, path), mimetype="video/mp4",
                         conditional=True, download_name=f"movalyt-{clip_id}-variation-{index + 1}.mp4")

    @app.put("/api/clip/<int:clip_id>")
    def edit_clip(clip_id):
        return jsonify(archive.update_review(data(), clip=clip_id))

    @app.post("/api/manual")
    def new_manual():
        return jsonify(archive.update_review(data())), 201

    @app.put("/api/manual/<int:review_id>")
    def edit_manual(review_id):
        return jsonify(archive.update_review(data(), review_id=review_id))

    @app.get("/api/video/<video_id>/poses")
    def pose(video_id):
        video = archive.video(video_id)
        start, end = trimmed(request.args, video["duration"])
        if end - start > 32:
            raise ValueError("Pose requests are limited to 32 seconds")
        run, track = request.args.get("job"), request.args.get("track")
        job = processor.pose_job(video_id, number(run, "job", 1, 2**53, True) if run else None)
        if not job:
            return jsonify([])
        track = number(track, "track", 1, 2**53, True) if track else None
        return jsonify(list(processor.tracked_frames(job, video, start, end, track)))

    @app.post("/api/coverage")
    def new_coverage():
        return jsonify(id=archive.start_coverage(data())), 201

    @app.get("/api/coverage/<int:coverage_id>")
    def coverage(coverage_id):
        with archive.db() as db:
            cover = one(db, "SELECT * FROM coverage WHERE id=?", (coverage_id,))
            if cover is None:
                raise LookupError("Reference window not found")
            return jsonify(**cover, truth=rows(db, "SELECT * FROM truth WHERE coverage=? ORDER BY start,id", (coverage_id,)))

    @app.post("/api/coverage/<int:coverage_id>/truth")
    @app.put("/api/coverage/<int:coverage_id>/truth/<int:reference_id>")
    def save_truth(coverage_id, reference_id=None):
        return jsonify(archive.reference(coverage_id, data(), reference_id))

    @app.post("/api/coverage/<int:coverage_id>/finish")
    def complete_coverage(coverage_id):
        if data().get("complete") is not True:
            raise ValueError("Confirm that the whole window was reviewed")
        archive.finish_coverage(coverage_id)
        return jsonify(ok=True)

    @app.get("/api/configs")
    def configs():
        return jsonify(configurations(archive))

    @app.get("/api/reports")
    def reports():
        with archive.db() as db:
            return jsonify([{"id": row["id"], "created": row["created"], **json.loads(row["config"])}
                            for row in rows(db, "SELECT id,config,created FROM reports ORDER BY id DESC LIMIT 30")])

    @app.get("/api/report/<int:report_id>")
    def report(report_id):
        with archive.db() as db:
            row = one(db, "SELECT result FROM reports WHERE id=?", (report_id,))
            if row is None:
                raise LookupError("Report not found")
            return jsonify(id=report_id, **json.loads(row["result"]))

    @app.post("/api/report")
    def evaluate():
        value = data()
        ids = value.get("configs")
        if not isinstance(ids, list):
            raise ValueError("Select at least one configuration")
        return jsonify(run_report(archive, processor, [number(i, "config", 1, 2**53, True) for i in ids],
                                  value.get("split"), number(value.get("threshold", .3), "IoU", .05, .95),
                                  value.get("app", True) is True))

    @app.get("/api/export/development")
    def export_development():
        return Response(development_export(archive), mimetype="application/x-ndjson",
                        headers={"Content-Disposition": "attachment; filename=movalyt-development.jsonl"})

    return app


def development_export(archive):
    with archive.db() as db:
        db.execute("BEGIN")
        for video in rows(db, """
            SELECT v.* FROM videos v WHERE
            EXISTS(SELECT 1 FROM video_athletes va WHERE va.video=v.id)
            AND NOT EXISTS(
                SELECT 1 FROM video_athletes va JOIN athletes a ON a.id=va.athlete
                WHERE va.video=v.id AND a.split<>'dev'
            )
        """):
            identity = video["id"]
            audits = rows(db, """
                SELECT a.* FROM audit a JOIN reviews r ON r.id=a.entity WHERE a.kind='review' AND r.video=?
                ORDER BY a.id
            """, (identity,))
            references = rows(db, """
                SELECT t.*,c.athlete,c.reviewer FROM truth t JOIN coverage c ON c.id=t.coverage
                WHERE c.video=? AND c.complete=1
            """, (identity,))
            imports = rows(db, "SELECT name,origin,rights FROM imports WHERE video=?", (identity,))
            pose_sets = rows(db, "SELECT DISTINCT pose_key,config FROM jobs WHERE video=? AND state='done'", (identity,))
            yield dump({"schema": 1, "video": video, "imports": imports, "pose_sets": pose_sets,
                        "reviews": rows(db, "SELECT * FROM reviews WHERE video=?", (identity,)),
                        "review_audit": audits, "independent_reference": references}) + "\n"


def cli():
    parser = argparse.ArgumentParser(description="MOVALYT local video archive")
    parser.add_argument("--data", type=Path, default=default_root())
    parser.add_argument("--model", type=Path)
    parser.add_argument("--fps", type=int, default=10)
    parser.add_argument("--maximum", type=int, default=640)
    parser.add_argument("--people", type=int, default=2)
    parser.add_argument("--delegate", choices=("cpu", "gpu"), default="cpu")
    parser.add_argument("--actions", choices=("off", "auto", "cpu", "gpu"), default="off")
    parser.add_argument("--mode", choices=("fast", "balanced", "accurate"),
                        default=os.environ.get("MOVALYT_MODE", "accurate"),
                        help="accurate: every frame at --fps; balanced/fast: low-rate survey, --fps only around candidates")
    parser.add_argument("--workers", default=os.environ.get("MOVALYT_WORKERS", "auto"),
                        help="parallel pose/motion processes: auto or 1..16")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("setup")
    commands.add_parser("setup-actions")
    commands.add_parser("doctor")
    verification = commands.add_parser("verify-media")
    verification.add_argument("video", type=Path)
    web = commands.add_parser("serve")
    web.add_argument("--port", type=int, default=8765)
    load = commands.add_parser("import")
    load.add_argument("paths", type=Path, nargs="+")
    load.add_argument("--origin", required=True)
    load.add_argument("--rights", required=True)
    load.add_argument("--run", action="store_true")
    queue = commands.add_parser("worker")
    queue.add_argument("--once", action="store_true")
    rescan = commands.add_parser("rescan")
    rescan.add_argument("videos", nargs="*")
    commands.add_parser("status")
    evaluate = commands.add_parser("evaluate")
    evaluate.add_argument("--config", type=int, action="append", required=True)
    evaluate.add_argument("--split", choices=("dev", "test"), required=True)
    evaluate.add_argument("--iou", type=float, default=.30)
    evaluate.add_argument("--scanner-only", action="store_true")
    export = commands.add_parser("export-dev")
    export.add_argument("path", type=Path)
    args = parser.parse_args()

    if args.command == "doctor":
        print(dump(diagnostics(args.actions)))
        return
    data_root = args.data.expanduser().resolve()
    model = (args.model or data_root / "models" / "pose_landmarker_full.task").expanduser().resolve()
    if args.command == "verify-media":
        from verify_media import verify
        print(dump(verify(args.video, model, args.actions, data_root / "models" / MODEL_ID)))
        return
    archive = Archive(data_root)
    if args.command == "setup":
        fetch_model(model)
        print(model)
        return
    if args.command == "setup-actions":
        destination = archive.root / "models" / MODEL_ID
        setup_action_model(destination)
        print(destination)
        return
    spec = configuration(model, args.fps, args.maximum, args.people, args.delegate, args.actions, args.mode)
    processor = Processor(archive, model, spec, args.workers)
    if args.command == "serve":
        downloads = Downloads(archive, processor)
        worker = Thread(target=processor.run, daemon=True)
        link_worker = Thread(target=downloads.run, daemon=True)
        worker.start()
        link_worker.start()
        print(f"MOVALYT  http://127.0.0.1:{args.port}", flush=True)
        try:
            serve(build_app(archive, processor, downloads), host="127.0.0.1", port=args.port, threads=6,
                  max_request_body_size=65 * 1024**3, channel_timeout=300)
        finally:
            processor.stop.set()
            downloads.stop.set()
            processor.wakeup.set()
            downloads.wakeup.set()
            worker.join(12)
            link_worker.join(12)
    elif args.command == "worker":
        try:
            processor.run(once=args.once)
        except KeyboardInterrupt:
            pass
    elif args.command == "import":
        failures = 0
        for path in args.paths:
            files = (item for item in path.rglob("*") if item.is_file() and item.suffix.lower() in EXTENSIONS) if path.is_dir() else [path]
            for file in files:
                try:
                    with file.open("rb") as stream:
                        result = archive.accept_source(stream, file.name, args.origin + " | " + str(file.resolve()), args.rights, spec)
                    print(dump({"file": str(file), **result}), flush=True)
                except (OSError, ValueError) as error:
                    failures += 1
                    print(dump({"file": str(file), "error": str(error)}), flush=True)
        if args.run:
            processor.run(once=True)
        if failures:
            raise SystemExit(1)
    elif args.command == "rescan":
        with archive.db(write=True) as db:
            videos = args.videos or [row["id"] for row in rows(db, "SELECT id FROM videos")]
            for video in videos:
                print(dump({"video": video, "job": archive.queue(db, video, spec)}))
    elif args.command == "status":
        print(dump({"jobs": processor.jobs(), "configurations": configurations(archive)}))
    elif args.command == "evaluate":
        print(dump(run_report(archive, processor, args.config, args.split, args.iou, not args.scanner_only)))
    elif args.command == "export-dev":
        with args.path.open("x", encoding="utf-8") as stream, closing(development_export(archive)) as records:
            stream.writelines(records)


if __name__ == "__main__":
    cli()
