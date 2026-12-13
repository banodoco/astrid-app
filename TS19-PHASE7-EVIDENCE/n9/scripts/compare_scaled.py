"""TS-19 phase 7 scaled clip: compare App preview screenshots vs an export's
ffmpeg rgb24 decode at every index of the single scaled clip (60 frames),
same bound (<=0.1% pixels with any channel error >2/255), plus PSNR and the
non-black content bounding box on each side (proves the 0.8 scale + offset
was applied identically).
Usage: python3 compare_scaled.py <export.mp4> <shots-dir> <nframes> <out.json>"""
import json, math, subprocess, sys, time
from pathlib import Path
import numpy as np
from PIL import Image

EXPORT = Path(sys.argv[1]); SHOTS = Path(sys.argv[2]); N = int(sys.argv[3]); OUT = Path(sys.argv[4])
W, H = 640, 360
FB = W * H * 3

def bbox_nonblack(img):
    mask = img.any(axis=2)
    ys, xs = np.where(mask)
    if len(xs)==0: return None
    return {"x_min":int(xs.min()),"x_max":int(xs.max()),"y_min":int(ys.min()),"y_max":int(ys.max()),"nonblack_pixels":int(mask.sum())}

p = subprocess.Popen(["ffmpeg","-v","error","-i",str(EXPORT),"-f","rawvideo","-pix_fmt","rgb24","-"], stdout=subprocess.PIPE)
t0=time.time(); rows=[]
for i in range(N):
    buf = p.stdout.read(FB)
    assert len(buf)==FB, (i,len(buf))
    exp = np.frombuffer(buf,dtype=np.uint8).reshape(H,W,3).astype(np.int16)
    shot = np.asarray(Image.open(SHOTS/f"frame-{i:04d}.png").convert("RGB")).astype(np.int16)
    assert shot.shape==(H,W,3), (i,shot.shape)
    d = np.abs(shot-exp)
    over = int((d.max(axis=2)>2).sum())
    mse = float((d.astype(np.float64)**2).mean())
    psnr = None if mse==0 else round(10*math.log10(255*255/mse),2)
    rows.append({"index":i,"max_err":int(d.max()),"pixels_gt2":over,"frac_gt2":over/(W*H),
                 "within_bound":over/(W*H)<=0.001,"psnr":psnr,
                 "bbox_preview":bbox_nonblack(shot),"bbox_export":bbox_nonblack(exp)})
p.wait()
wb=sum(r["within_bound"] for r in rows)
ps=[r["psnr"] for r in rows if r["psnr"] is not None]
summary={"export":str(EXPORT),"shots":str(SHOTS),"frames":len(rows),
         "within_bound":wb,"exact":sum(r["max_err"]==0 for r in rows),
         "psnr_min":min(ps) if ps else "inf","psnr_max":max(ps) if ps else "inf",
         "max_err_max":max(r["max_err"] for r in rows),
         "pixels_gt2_min":min(r["pixels_gt2"] for r in rows),"pixels_gt2_max":max(r["pixels_gt2"] for r in rows),
         "bbox_preview_first":rows[0]["bbox_preview"],"bbox_export_first":rows[0]["bbox_export"],
         "bbox_preview_last":rows[-1]["bbox_preview"],"bbox_export_last":rows[-1]["bbox_export"]}
print(f"scaled: n={len(rows)} within_bound={wb}/{len(rows)} exact={summary['exact']} psnr={summary['psnr_min']}..{summary['psnr_max']} max_err={summary['max_err_max']} pixels_gt2={summary['pixels_gt2_min']}..{summary['pixels_gt2_max']} elapsed={time.time()-t0:.1f}s")
print("bbox preview[0]:", summary["bbox_preview_first"])
print("bbox export [0]:", summary["bbox_export_first"])
for r in [r for r in rows if not r["within_bound"]][:5]: print("  OUT-OF-BOUND example:", r)
OUT.write_text(json.dumps({"summary":summary,"rows":rows}))
print("wrote", OUT)
