"""TS-19 n9 scaled clip: compare App preview screenshots (absolute-index
names frame-0286..0347) against a full-timeline Remotion export decoded at
the same absolute indices 286..347 (the scaled cut-s02.take0 span). Same
bound (<=0.1% pixels with any channel error >2/255), plus PSNR and the
non-black bounding box per frame on both sides.
Usage: compare_scaled_n9.py <export.mp4> <shots-dir> <first> <nframes> <out.json>
"""
import json, math, subprocess, sys, time
from pathlib import Path
import numpy as np
from PIL import Image

EXPORT = Path(sys.argv[1]); SHOTS = Path(sys.argv[2])
FIRST = int(sys.argv[3]); N = int(sys.argv[4]); OUT = Path(sys.argv[5])
W, H = 640, 360
FB = W * H * 3

def bbox_nonblack(img):
    mask = img.any(axis=2)
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return None
    return {"x_min": int(xs.min()), "x_max": int(xs.max()), "y_min": int(ys.min()),
            "y_max": int(ys.max()), "nonblack_pixels": int(mask.sum())}

p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(EXPORT), "-f", "rawvideo",
                      "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
t0 = time.time(); rows = []
for i in range(FIRST + N):
    buf = p.stdout.read(FB)
    assert len(buf) == FB, (i, len(buf))
    if i < FIRST:
        continue
    exp = np.frombuffer(buf, dtype=np.uint8).reshape(H, W, 3).astype(np.int16)
    shot = np.asarray(Image.open(SHOTS / f"frame-{i:04d}.png").convert("RGB")).astype(np.int16)
    assert shot.shape == (H, W, 3), (i, shot.shape)
    d = np.abs(shot - exp)
    over = int((d.max(axis=2) > 2).sum())
    mse = float((d.astype(np.float64) ** 2).mean())
    psnr = None if mse == 0 else round(10 * math.log10(255 * 255 / mse), 2)
    rows.append({"index": i, "max_err": int(d.max()), "pixels_gt2": over,
                 "frac_gt2": over / (W * H), "within_bound": over / (W * H) <= 0.001,
                 "psnr": psnr, "bbox_preview": bbox_nonblack(shot),
                 "bbox_export": bbox_nonblack(exp),
                 "mean_signed_err": [round(float(x), 4) for x in (shot - exp).reshape(-1, 3).mean(axis=0)]})
p.wait()
wb = sum(r["within_bound"] for r in rows)
ps = [r["psnr"] for r in rows if r["psnr"] is not None]
boxes_equal = all(r["bbox_preview"] == r["bbox_export"] for r in rows)
summary = {"export": str(EXPORT), "shots": str(SHOTS), "first_index": FIRST,
           "frames": len(rows), "within_bound": wb,
           "exact": sum(r["max_err"] == 0 for r in rows),
           "psnr_min": min(ps) if ps else "inf", "psnr_max": max(ps) if ps else "inf",
           "max_err_max": max(r["max_err"] for r in rows),
           "pixels_gt2_min": min(r["pixels_gt2"] for r in rows),
           "pixels_gt2_max": max(r["pixels_gt2"] for r in rows),
           "bbox_preview_first": rows[0]["bbox_preview"], "bbox_export_first": rows[0]["bbox_export"],
           "bbox_preview_last": rows[-1]["bbox_preview"], "bbox_export_last": rows[-1]["bbox_export"],
           "all_boxes_equal": boxes_equal}
print(f"scaled: n={len(rows)} within_bound={wb}/{len(rows)} exact={summary['exact']} "
      f"psnr={summary['psnr_min']}..{summary['psnr_max']} max_err={summary['max_err_max']} "
      f"pixels_gt2={summary['pixels_gt2_min']}..{summary['pixels_gt2_max']} "
      f"boxes_equal={boxes_equal} elapsed={time.time()-t0:.1f}s")
print("bbox preview[286]:", summary["bbox_preview_first"])
print("bbox export [286]:", summary["bbox_export_first"])
for r in [r for r in rows if not r["within_bound"]][:3]:
    print("  OUT-OF-BOUND example:", r)
OUT.write_text(json.dumps({"summary": summary, "rows": rows}))
print("wrote", OUT)
