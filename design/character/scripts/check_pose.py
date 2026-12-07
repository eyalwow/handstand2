"""Check that an AI repaint kept the pose of the 3D reference.

usage: check_pose.py renders_dir pose result.png overlay_out.png
Draws the true 3D joints on the repaint and scores the lit-skin silhouette overlap, both as-is and
after the best whole-image shift/scale (separates "moved in frame" from "pose changed").
"""
import json, os, subprocess, sys
import numpy as np

W, H = 600, 400

def load(path, fmt='rgb24'):
    ch = {'rgb24': 3, 'rgba': 4}[fmt]
    raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', path, '-vf', f'scale={W}:{H}',
                          '-f', 'rawvideo', '-pix_fmt', fmt, '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(H, W, ch).copy()

def luma(img):
    return img[..., :3].astype(float) @ np.array([0.299, 0.587, 0.114])

def warp(mask, s, dx, dy):
    ys, xs = np.mgrid[0:H, 0:W]
    sx = np.rint((xs - W / 2 - dx) / s + W / 2).astype(int)
    sy = np.rint((ys - H / 2 - dy) / s + H / 2).astype(int)
    ok = (sx >= 0) & (sx < W) & (sy >= 0) & (sy < H)
    out = np.zeros_like(mask)
    out[ok] = mask[sy[ok], sx[ok]]
    return out

def iou(a, b):
    return float((a & b).sum()) / max(1, (a | b).sum())

renders, pose, result, out = sys.argv[1:5]
ref = load(os.path.join(renders, f'{pose}_clay_ref.png'), 'rgba')
res = load(result)
ref_mask = (ref[..., 3] > 128) & (luma(ref) > 70)
res_mask = luma(res) > 62

raw = iou(ref_mask, res_mask)
best = (raw, 1.0, 0, 0)
for step_s, step_d in ((0.02, 6), (0.005, 2)):
    _, s0, x0, y0 = best
    for s in s0 + step_s * np.arange(-4, 5):
        for dx in x0 + step_d * np.arange(-4, 5):
            for dy in y0 + step_d * np.arange(-4, 5):
                v = iou(ref_mask, warp(res_mask, s, dx, dy))
                if v > best[0]:
                    best = (v, s, dx, dy)
_, s, dx, dy = best
# share of reference skin that has repaint skin within 6 px after alignment (tolerates added muscle volume)
aligned = warp(res_mask, s, dx, dy)
grown = aligned.copy()
for _ in range(6):
    g = grown.copy()
    g[1:] |= grown[:-1]; g[:-1] |= grown[1:]; g[:, 1:] |= grown[:, :-1]; g[:, :-1] |= grown[:, 1:]
    grown = g
cover = float((ref_mask & grown).sum()) / max(1, ref_mask.sum())
print(f'{pose}: iou_raw={raw:.3f} iou_aligned={best[0]:.3f} cover6px={cover:.3f} scale={s:.3f} shift=({dx},{dy})')

# overlay: green outline = reference silhouette, magenta = true joints
a = ref[..., 3] > 235
edge = a & ~(np.roll(a, 1, 0) & np.roll(a, -1, 0) & np.roll(a, 1, 1) & np.roll(a, -1, 1))
FW, FH = 1200, 800
full = np.frombuffer(subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', result, '-vf', f'scale={FW}:{FH}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout, np.uint8).reshape(FH, FW, 3)
ys, xs = np.mgrid[0:FH, 0:FW]
sx = np.clip(np.rint((xs - FW / 2 - dx * FW / W) / s + FW / 2).astype(int), 0, FW - 1)
sy = np.clip(np.rint((ys - FH / 2 - dy * FH / H) / s + FH / 2).astype(int), 0, FH - 1)
fixed = full[sy, sx]
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{FW}x{FH}', '-i', '-', '-frames:v', '1', out.replace('_check', '_aligned')], input=fixed.tobytes(), check=True)
img = fixed[::2, ::2].copy()
img[edge] = (110, 255, 90)
meta = json.load(open(os.path.join(renders, f'{pose}_joints.json')))
k = W / meta['width']
J = {n: (v[0] * k, v[1] * k) for n, v in meta['joints'].items()}

def dot(p, r=3):
    ys, xs = np.mgrid[0:H, 0:W]
    img[(xs - p[0]) ** 2 + (ys - p[1]) ** 2 <= r * r] = (255, 40, 200)

def line(p, q):
    for t in np.linspace(0, 1, 300):
        x, y = int(p[0] + (q[0] - p[0]) * t), int(p[1] + (q[1] - p[1]) * t)
        if 0 <= x < W and 0 <= y < H:
            img[y, x] = (255, 40, 200)

for side in 'LR':
    chain = [f'shoulder_{side}', f'elbow_{side}', f'wrist_{side}', f'knuckle_{side}']
    legs = [f'shoulder_{side}', f'hip_{side}', f'knee_{side}', f'ankle_{side}', f'toe_{side}']
    for seq in (chain, legs):
        for m, n in zip(seq, seq[1:]):
            line(J[m], J[n])
for p in J.values():
    dot(p)
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}',
                '-i', '-', '-frames:v', '1', out], input=img.tobytes(), check=True)
