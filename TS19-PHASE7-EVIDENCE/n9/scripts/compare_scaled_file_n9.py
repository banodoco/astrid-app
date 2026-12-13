"""TS-19 n9 scaled clip: compare preview shots vs a raw rgb24 decode file
(full frames 286..347 of the Remotion scaled export, in order). Same bound
(<=0.1% pixels any channel >2/255), PSNR, per-frame bboxes both sides.
Usage: compare_scaled_file_n9.py <frames.raw> <shots-dir> <first> <out.json>
"""
import json, math, sys, time
from pathlib import Path
import numpy as np
from PIL import Image

RAW = Path(sys.argv[1]); SHOTS = Path(sys.argv[2])
FIRST = int(sys.argv[3]); OUT = Path(sys.argv[4])
W, H = 640, 360
raw = np.memmap(RAW, dtype=np.uint8, mode="r").reshape(-1, H, W, 3)
print("decoded frames:", raw.shape[0])

def bbox(img):
    m = img.any(axis=2); ys, xs = np.where(m)
    if len(xs) == 0:
        return None
    return {"x_min": int(xs.min()), "x_max": int(xs.max()), "y_min": int(ys.min()),
            "y_max": int(ys.max()), "nonblack_pixels": int(m.sum())}

rows = []; t0 = time.time()
for k in range(raw.shape[0]):
    i = FIRST + k
    exp = np.asarray(raw[k]).astype(np.int16)
    shot = np.asarray(Image.open(SHOTS / f"frame-{i:04d}.png").convert("RGB")).astype(np.int16)
    d = np.abs(shot - exp)
    over = int((d.max(axis=2) > 2).sum())
    mse = float((d.astype(np.float64) ** 2).mean())
    psnr = None if mse == 0 else round(10 * math.log10(65025 / mse), 2)
    rows.append({"index": i, "max_err": int(d.max()), "pixels_gt2": over,
                 "frac_gt2": over / (W * H), "within_bound": over / (W * H) <= 0.001,
                 "psnr": psnr, "bbox_preview": bbox(shot), "bbox_export": bbox(exp),
                 "mean_signed_err": [round(float(x), 4) for x in (shot - exp).reshape(-1, 3).mean(axis=0)]})
wb = sum(r["within_bound"] for r in rows)
ps = [r["psnr"] for r in rows if r["psnr"] is not None]
summary = {"raw": str(RAW), "shots": str(SHOTS), "first_index": FIRST, "frames": len(rows),
           "within_bound": wb, "exact": sum(r["max_err"] == 0 for r in rows),
           "psnr_min": min(ps) if ps else "inf", "psnr_max": max(ps) if ps else "inf",
           "max_err_max": max(r["max_err"] for r in rows),
           "pixels_gt2_min": min(r["pixels_gt2"] for r in rows),
           "pixels_gt2_max": max(r["pixels_gt2"] for r in rows),
           "bbox_preview_first": rows[0]["bbox_preview"], "bbox_export_first": rows[0]["bbox_export"],
           "bbox_preview_last": rows[-1]["bbox_preview"], "bbox_export_last": rows[-1]["bbox_export"],
           "all_boxes_equal": all(r["bbox_preview"] == r["bbox_export"] for r in rows),
           "elapsed_s": round(time.time() - t0, 1)}
print(f"scaled: within_bound={wb}/{len(rows)} exact={summary['exact']} "
      f"psnr={summary['psnr_min']}..{summary['psnr_max']} max_err={summary['max_err_max']} "
      f"pixels_gt2={summary['pixels_gt2_min']}..{summary['pixels_gt2_max']} boxes_equal={summary['all_boxes_equal']}")
print("bbox preview[first]:", summary["bbox_preview_first"])
print("bbox export [first]:", summary["bbox_export_first"])
for r in rows[:3]:
    print("example:", r["index"], "psnr", r["psnr"], "px>2", r["pixels_gt2"], "max", r["max_err"], "mean_signed", r["mean_signed_err"])
OUT.write_text(json.dumps({"summary": summary, "rows": rows}))
print("wrote", OUT)
