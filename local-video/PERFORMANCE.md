# Local video archive: performance evidence (2026-12-07)

Machine: Windows 11, Intel Core 5 120U (10 cores / 12 threads), Intel integrated GPU, 16 GB RAM, Python 3.12.10, MediaPipe 0.10.21, FFmpeg 9.1, Node 24.22.1. Authorized local sources from the owner's archive, identified here only by codec and length. Archives and raw results are kept outside Git.

## Profiling (one 60 s window, before changes)

| Stage | Measurement |
| --- | --- |
| FFmpeg decode + scale to 640 px at 10 fps, CPU, 2 threads | 3.5-9.1 s per 60 s (H.264 30/60 fps, AV1, VP9) |
| Same with `-hwaccel d3d11va` | 4.7-14.5 s (slower: frame download), so not used |
| MediaPipe Pose Landmarker Full, CPU | 22 ms/frame without people, 48 ms/frame with an athlete; 0.98 cores busy |
| Input 480 px vs 640 px | no measurable difference |
| Scanner + landmark rounding | under 0.2 s per 60 s |

Conclusion: the single-core landmarker was the bottleneck (about 30 % total CPU). MediaPipe Python has no GPU delegate on Windows. An OpenVINO port of the two pose networks would require reimplementing MediaPipe's detection/tracking pipeline and re-validating accuracy, so it was not attempted.

## Before / after, accurate mode, same 4 sources (1266.6 s of video)

Sources: H.264 720p30 208 s, H.264 720p25 226 s, H.264 720p60 286 s, AV1 720p30 547 s. Encoder: libx264 (benchmark environment, no `MOVALYT_ENCODER`).

| | Before (serial) | After (8 workers) |
| --- | --- | --- |
| Total wall time | 1275 s | 643 s |
| Speed vs. source length | 0.99x | 1.97x |
| Pose+motion stage per source | 68 / 120 / 146 / 662 s | 46 / 99 / 107 / 139 s |
| Average busy cores (tool) | 1.55 | 4.71 |
| System CPU mean | 34 % | 55 % |
| Intel GPU 3D engine mean | 2.5 % (not used by the tool) | 1.4 % |
| Peak RSS of the tool's process tree | 277 MiB | 2050 MiB |
| Attempts / proposals | 102 / 267 | 102 / 267 |

Accuracy check: all 69 pose, motion and tracking checkpoints are byte-identical after decompression, and all 267 clip rows (boundaries, holds, reps, angles, signatures) are identical. Agreement with the previous version is therefore exact; this is not a measurement against human reference marks.

After the run the automatic worker count was capped at 4 to keep memory use modest on a machine that already runs near capacity (expected tree peak around 1.1 GiB; not separately benchmarked). `--workers N` overrides it.

Remaining cost: clip export is serial and took 109 s and 107 s on the two sources with many attempts. The launcher selects a hardware encoder (`MOVALYT_ENCODER=auto`, QSV on this machine), which the benchmark did not use.

## Not yet validated

`balanced` and `fast` modes are implemented and unit-tested, but have not been compared with accurate mode on real sources. Keep `accurate` (the default) until `bench.py compare` shows acceptable recall and boundary error for them.

Reproduce: `bench.py run --code <checkout>/local-video --model <pose_landmarker_full.task> --video <file> ... --label X --out X.json -- [--mode ...]`, then `bench.py compare baseline.json X.json`.
