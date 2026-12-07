#!/usr/bin/env python3
"""Run repeatable old/new engine validation with the existing local archive labels."""
import argparse
from collections import Counter
from contextlib import closing
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile

from archive_hold_validation import REPO, connect, digest, extract_window, outside_repo_and_archive, write_csv
from archive_reference_reuse import DETAIL_COLUMNS, GAP_COLUMNS, scan_references, inventory_counts

BASELINE = "5fe08bcd05d0b3e7b17860d39cdaa11503a666eb"
PLAYWRIGHT = "1.62.1"
SCOPES = ("dev", "dev-reviews", "test")


def dump(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def execute(command, cwd=REPO, env=None):
    subprocess.run([str(arg) for arg in command], cwd=cwd, env=env, check=True)


def required(name):
    path = shutil.which(name)
    if not path:
        raise ValueError(f"Required program not found on PATH: {name}")
    return path


def commit(root, revision="HEAD"):
    return subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options", revision + "^{commit}"],
                                   cwd=root, text=True, stderr=subprocess.DEVNULL).strip()


def npm_command(node):
    npm = required("npm.cmd" if os.name == "nt" else "npm")
    if os.name == "nt":
        for parent in (Path(npm).parent, Path(node).parent):
            script = parent / "node_modules/npm/bin/npm-cli.js"
            if script.is_file():
                return [node, script]
    return [npm]


def build(root, npm):
    mobile = root / "mobile"
    lock = digest(mobile / "package-lock.json")
    receipt = mobile / "node_modules" / ".movalyt-validation-lock"
    if not receipt.is_file() or receipt.read_text(encoding="utf-8").strip() != lock:
        execute([*npm, "ci", "--ignore-scripts", "--no-fund", "--no-audit"], cwd=mobile)
        receipt.write_text(lock + "\n", encoding="utf-8")
    execute([*npm, "run", "build"], cwd=mobile)
    execute([*npm, "test"], cwd=mobile)
    return mobile / "www"


def setup(args, cache):
    node = required("node")
    ffmpeg = required("ffmpeg")
    env = os.environ.copy()
    installed = env.get("PLAYWRIGHT_MODULE")
    npm = npm_command(node) if not (
        args.baseline_web and args.candidate_web and installed) else None
    if not installed:
        runner = cache / "playwright"
        runner.mkdir(parents=True, exist_ok=True)
        package = runner / "node_modules" / "playwright"
        package_json = package / "package.json"
        if not package_json.is_file() or json.loads(package_json.read_text(encoding="utf-8"))["version"] != PLAYWRIGHT:
            execute([*npm, "install", "--prefix", runner, "--no-audit", "--no-fund", "playwright@" + PLAYWRIGHT])
        env["PLAYWRIGHT_MODULE"] = str(package)
    chromium = args.chromium or default_browser()
    if not chromium and not installed:
        execute([node, package / "cli.js", "install", "chromium"])
    if args.baseline_web:
        baseline = args.baseline_web.resolve()
    else:
        sha = commit(REPO,args.baseline)
        tree = cache / ("baseline-" + sha)
        if not tree.exists():
            execute(["git","worktree","add","--detach",tree,sha])
        if commit(tree) != sha:
            raise ValueError("The cached baseline worktree is on another revision")
        changed = subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"], cwd=tree, text=True)
        if changed.strip():
            raise ValueError("The cached baseline worktree has tracked edits")
        baseline = build(tree,npm)
    candidate = args.candidate_web.resolve() if args.candidate_web else build(REPO,npm)
    return node, ffmpeg, env, chromium, baseline, candidate


def default_browser():
    candidates = [shutil.which("chromium"),shutil.which("google-chrome"),shutil.which("msedge")]
    for key in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        root = os.environ.get(key)
        if root:
            candidates.extend(Path(root) / relative for relative in (
                "Microsoft/Edge/Application/msedge.exe","Google/Chrome/Application/chrome.exe"))
    return next((str(path) for path in candidates if path and Path(path).is_file()),None)


def preferences(args, output):
    # If provided, sidecars live outside the checkout and archive and are never modified.
    return [
        outside_repo_and_archive(path, args.archive) if path else (
            output / filename if (output / filename).is_file() else None
        )
        for path, filename in ((args.details,"reference-details.csv"),(args.roster,"roster.csv"),
                               (args.permissions,"permissions.csv"))
    ]


def save_inventory(run, notes, requests, rights):
    write_csv(run / "reference-gaps.csv",GAP_COLUMNS,notes)
    write_csv(run / "reference-details.template.csv",DETAIL_COLUMNS,
              (note for note in notes if note["missing_or_unverified"]))
    write_csv(run / "roster.template.csv",["video","athlete","split"],
              ({"video":video} for video in sorted({n["video"] for n in notes if
                "verified_single_athlete_split" in n["missing_or_unverified"]})))
    videos = sorted({v["id"] for items in requests.values() for _,v,_,_,_ in items})
    write_csv(run / "rights-review.csv",["video","rights_notes","local_ok"],
              ({"video":v,"rights_notes":" | ".join(rights[v])} for v in videos))


def stage(archive, scratch, cohort, requests, ffmpeg):
    label_set = hashlib.sha256()
    clips, index, verified = [], {}, set()
    media = scratch / "media"
    media.mkdir()
    source_root = (archive / "sources").resolve()
    for i,(window,video,camera,truth,note) in enumerate(requests,1):
        name = f"case-{i:03d}"
        file = media / (name + ".mp4")
        try:
            extract_window(source_root,verified,window,video,file,ffmpeg)
        except (OSError,ValueError,subprocess.SubprocessError):
            note["status"] = "video_unavailable"
            note["missing_or_unverified"] = "; ".join(filter(None,[note["missing_or_unverified"],
                "verify_source_file_hash_codec_and_ffmpeg"]))
            file.unlink(missing_ok=True)
            continue
        note["case"], note["status"] = name,"staged"
        index[name] = note["reference"]
        label_set.update(json.dumps([video["id"],window,camera,truth],sort_keys=True).encode())
        clips.append({"id":name,"file":file.name,"sha256":digest(file),"camera":camera,"truth":truth})
    manifest = scratch / "manifest.json"
    dump(manifest, {"protocol":"archive-hold-v1","split":"test" if cohort == "test" else "dev",
          "cohort":cohort,"probeGeometry":True,"labelSet":label_set.hexdigest(),"clips":clips})
    return manifest, media, index


def pct(value):
    return "—" if value is None else f"{value:.1%}"


def comparison(run, notes, reports, state, revisions):
    lines = ["# MOVALYT local engine comparison", "", f"Run status **{state}**.", "",
             f"Baseline `{revisions[0]}` and candidate `{revisions[1]}`.", "",
             "Independent development, approved development reviews, and independent final test are reported separately.",
             "Geometry probes test family hypotheses without the reference label, including non-side views. "
             "Selected-exercise measurements use the app's camera gate. Label-only agreement does not enter hold precision, recall, or timing.",
             "", "## Reference inventory", ""]
    for key,count in sorted(inventory_counts(notes).items()):
        lines.append(f"- {key} · {count}")
    gaps=Counter(gap for row in notes for gap in row["missing_or_unverified"].split("; ") if gap)
    lines.extend(["", "See `reference-gaps.csv` for the field and reference ID of each missing item.", ""])
    for key,count in sorted(gaps.items()):
        lines.append(f"- `{key}` · {count}")
    for cohort in SCOPES:
        lines.extend(["",f"## {cohort}",""])
        if cohort not in reports:
            lines.append("No completed comparison for this cohort.")
            continue
        report = reports[cohort]
        b,c = (report["total"][k] for k in ("baseline","candidate"))
        lines.extend([f"Reference set `{report['labelSet']}`.", "",
                      "| Metric | Baseline | Candidate |","| --- | ---: | ---: |"])
        for name,key in [("Expected verified holds","expectedHolds"),("Matched family holds","matchedFamilyHolds"),
                         ("Confirmed false holds in controls","falseHoldOnNegative"),("Variant matches","correctVariants"),
                         ("Variant predictions on matched family","predictedVariantsOnMatchedFamily"),
                         ("Camera-gated matches","matchedConditionedHolds"),("Selected exercise unavailable","conditionedUnavailable"),
                         ("Video decode/inference errors among scored windows","unavailableVideo")]:
            lines.append(f"| {name} | {b[key]} | {c[key]} |")
        for name,key in [("Hold family precision","precision"),("Hold family recall","recall"),
                         ("Variant accuracy on predictions","variantAccuracyOnLabeledMatches")]:
            lines.append(f"| {name} | {pct(b[key])} | {pct(c[key])} |")
        for name,key in [("Label-only windows","windows"),("Label-only family agreement","familyAgreements"),
                         ("Label-only variant agreement","variantAgreements")]:
            lines.append(f"| {name} | {b['labelOnly'][key]} | {c['labelOnly'][key]} |")
        lines.extend(["","| Reference family | Expected holds | Baseline matched | Candidate matched |",
                      "| --- | ---: | ---: | ---: |"])
        for family,pair in report["byReferenceFamily"].items():
            old,new = pair["baseline"],pair["candidate"]
            if new["windows"]:
                lines.append(f"| {family} | {new['expectedHolds']} | {old['matchedFamilyHolds']} | {new['matchedFamilyHolds']} |")
        lines.extend(["","| Reference variation | Eligible | Baseline correct / predicted | Candidate correct / predicted |",
                      "| --- | ---: | ---: | ---: |"])
        for label,pair in report["byReferenceVariant"].items():
            old,new = pair["baseline"],pair["candidate"]
            def variant_cell(side):
                return f"{side['correctVariants']} / {side['predictedVariantsOnMatchedFamily']}"
            lines.append(f"| {label} | {new['eligibleVariants']} | {variant_cell(old)} | {variant_cell(new)} |")
        lines.extend(["","| Camera view | Expected holds | Baseline matched | Candidate matched |",
                      "| --- | ---: | ---: | ---: |"])
        for camera,pair in report["byCamera"].items():
            old,new = pair["baseline"],pair["candidate"]
            if new["windows"]:
                lines.append(f"| {camera} | {new['expectedHolds']} | {old['matchedFamilyHolds']} | {new['matchedFamilyHolds']} |")
        lines.extend(["","| Absolute error (MAE) | Baseline | Candidate | Shared pairs (baseline / candidate) |",
                      "| --- | ---: | ---: | ---: |"])
        for metric in ("duration_s","observed_span_s","start_s","end_s","angle_elbow","angle_shoulder","angle_hip","angle_knee"):
            def fmt(stats):
                return f"{stats['mae']:.3f} ({stats['pairs']})" if stats.get("pairs") else "—"
            pair=report["total"]["pairedErrors"].get(metric,{})
            shared=(fmt(pair["baseline"])+" / "+fmt(pair["candidate"])) if pair else "—"
            lines.append(f"| {metric} | {fmt(b['errors'].get(metric,{}))} | {fmt(c['errors'].get(metric,{}))} | {shared} |")
    (run / "comparison.md").write_text("\n".join(lines)+"\n",encoding="utf-8")
    dump(run / "aggregate.json",{"state":state,"baseline":revisions[0],"candidate":revisions[1],
          "inventory":inventory_counts(notes),"gaps":dict(gaps),"comparisons":reports})


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    local=os.environ.get("LOCALAPPDATA")
    home=Path(local)/"MOVALYT" if local else None
    parser.add_argument("action",choices=("run","audit"),default="run",nargs="?")
    parser.add_argument("--archive",type=Path,default=home/"VideoLibrary" if home else None)
    parser.add_argument("--out-root",type=Path,default=home/"Validation" if home else None)
    parser.add_argument("--split",choices=("dev","test","both"),default="both")
    parser.add_argument("--confirm-local-rights",action="store_true")
    parser.add_argument("--baseline",default=BASELINE)
    for arg in ("baseline-web","candidate-web","details","roster","permissions"):
        parser.add_argument("--"+arg,type=Path)
    parser.add_argument("--chromium")
    args=parser.parse_args()
    if not args.archive or not args.out_root:
        parser.error("Provide --archive and --out-root outside Windows")
    args.archive=args.archive.resolve()
    output=outside_repo_and_archive(args.out_root,args.archive)
    details,roster,permissions=preferences(args,output)
    with closing(connect(args.archive)) as db:
        db.execute("BEGIN")
        notes,requests,rights=scan_references(db,details,roster,permissions)
    if args.split != "both":
        # A development run should not export the held-out reference sheet.
        notes=[note for note in notes if note["split"] == args.split or (
            note["split"] is None and args.action == "audit")]
        requests={scope:items for scope,items in requests.items() if
                  ("test" if scope == "test" else "dev") == args.split}
    output.mkdir(parents=True,exist_ok=True)
    run=Path(tempfile.mkdtemp(prefix=datetime.now().strftime("%Y%m%d-%H%M%S")+"-",dir=output))
    print(f"Local reports: {run}",flush=True)
    save_inventory(run,notes,requests,rights)
    revisions=(args.baseline,commit(REPO))
    reports={}
    chosen=[scope for scope in SCOPES if requests.get(scope)]
    if args.action=="audit" or not chosen:
        comparison(run,notes,reports,"inventory only" if args.action=="audit" else "no eligible references",revisions)
        return 0 if args.action == "audit" else 4
    if not args.confirm_local_rights:
        print("Review rights-review.csv in the local report folder. Process only sources authorized for local validation.",flush=True)
        try:
            approved=input("Confirm local processing for the selected sources by typing YES: ").strip()=="YES"
        except EOFError:
            approved=False
        if not approved:
            comparison(run,notes,reports,"waiting for local permission",revisions)
            return 2
    state="incomplete"
    try:
        node=required("node")
        execute([node,"--test","tests/*.test.*"])
        execute([sys.executable,"-m","unittest","discover","-s","tests","-p","test_archive_reference_reuse.py"])
        node,ffmpeg,env,chromium,baseline,candidate=setup(args,output/"tool-cache")
        revisions=(("provided web build" if args.baseline_web else commit(REPO,args.baseline)),revisions[1])
        for scope in chosen:
            with tempfile.TemporaryDirectory(prefix="media-",dir=run) as folder:
                manifest,media,index=stage(args.archive,Path(folder),scope,requests[scope],ffmpeg)
                if not index:
                    continue
                dump(run/(scope+"-local-index.json"),index)
                aggregate=run/(scope+"-aggregate.json")
                command=[node,REPO/"scripts/compare-hold-engines.mjs","--baseline",baseline,"--candidate",candidate,
                         "--manifest",manifest,"--media-dir",media,"--output",run/(scope+"-detail.json"),
                         "--aggregate",aggregate]
                if chromium:
                    command.extend(["--chromium",chromium])
                execute(command,env=env)
                reports[scope]=json.loads(aggregate.read_text(encoding="utf-8"))
        state="completed" if len(reports)==len(chosen) else "some cohorts had no decodable source"
        if any(report["total"]["candidate"]["unavailableVideo"] for report in reports.values()):
            state="completed with video errors"
    finally:
        (run/"reference-gaps.csv").unlink(missing_ok=True)
        write_csv(run/"reference-gaps.csv",GAP_COLUMNS,notes)
        comparison(run,notes,reports,state,revisions)
    if args.split in {"both","test"} and "test" not in reports:
        print("No final test report. See reference-gaps.csv and comparison.md.",flush=True)
        return 4
    return 0 if state=="completed" else 3


if __name__=="__main__":
    try:
        raise SystemExit(main())
    except (ValueError,OSError,sqlite3.Error,subprocess.SubprocessError) as error:
        raise SystemExit(str(error)) from None
