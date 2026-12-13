"""TS-19a evidence: every-index pixel comparison of the Output-only preview
screenshots (TS19A-EVIDENCE/shots) against the ffmpeg decode of an export at
the SAME absolute index.
Bound ported from the repo's viewing-parity check: a frame is within bound
when at most 0.1% of its pixels have any channel error > 2/255.
Usage: python3 compare.py <export.mp4> <shots-dir> <out.json>"""
import json, math, subprocess, sys, time
from collections import defaultdict
from pathlib import Path
import numpy as np
from PIL import Image

EXPORT = Path(sys.argv[1]); SHOTS = Path(sys.argv[2]); OUT = Path(sys.argv[3])
W, H = 640, 360
FB = W * H * 3
# Output clip spans in absolute frames (from the fixture timeline: at*24, rounded
# down, to the next clip) and the black gaps between them.
SPANS = [(0,286),(286,348),(348,415),(415,475),(571,648),(648,694),(694,891),
         (969,1017),(1017,1077),(1077,1137),(1137,1197),(1197,1245),(1245,1269)]
CLIPS = ["cut-s01b.take1","cut-s02.take0","cut-s03.take0","cut-s04.take0","cut-s06.take1",
         "cut-s07.take2","cut-s08.take3","cut-s15.take0","cut-s16.take0","cut-s17.take0",
         "cut-s18.take0","cut-s19.take0","cut-s20.take0"]

def kind(i):
    for (s,e),c in zip(SPANS,CLIPS):
        if s <= i < e: return ("segment", c, i-s)
    return ("gap", None, None)

p = subprocess.Popen(["ffmpeg","-v","error","-i",str(EXPORT),"-f","rawvideo","-pix_fmt","rgb24","-"], stdout=subprocess.PIPE)
t0=time.time(); rows=[]
for i in range(1269):
    buf = p.stdout.read(FB)
    assert len(buf)==FB, (i,len(buf))
    exp = np.frombuffer(buf,dtype=np.uint8).reshape(H,W,3).astype(np.int16)
    shot = np.asarray(Image.open(SHOTS/f"frame-{i:04d}.png").convert("RGB")).astype(np.int16)
    assert shot.shape==(H,W,3), (i,shot.shape)
    d = np.abs(shot-exp)
    over = int((d.max(axis=2)>2).sum())
    mse = float((d.astype(np.float64)**2).mean())
    psnr = None if mse==0 else round(10*math.log10(255*255/mse),2)
    k,c,off = kind(i)
    rows.append({"index":i,"kind":k,"clip":c,"offset":off,"max_err":int(d.max()),
                 "mean_signed_err":[round(float(x),4) for x in (shot-exp).reshape(-1,3).mean(axis=0)],
                 "pixels_gt2":over,"frac_gt2":over/(W*H),"within_bound":over/(W*H)<=0.001,"psnr":psnr})
p.wait()
summary={"export":str(EXPORT),"shots":str(SHOTS),"frames":len(rows),"bound":"<=0.1% pixels with any channel error >2/255"}
print(f"{EXPORT.name}: frames={len(rows)} elapsed={time.time()-t0:.1f}s")
for k in ("segment","gap"):
    sub=[r for r in rows if r["kind"]==k]
    wb=sum(r["within_bound"] for r in sub)
    ps=[r["psnr"] for r in sub if r["psnr"] is not None]
    line=f"{k}: n={len(sub)} within_bound={wb}/{len(sub)} exact={sum(r['max_err']==0 for r in sub)} " \
         f"psnr_min={min(ps) if ps else 'inf'} psnr_max={max(ps) if ps else 'inf'} max_err_max={max(r['max_err'] for r in sub)} pixels_gt2_max={max(r['pixels_gt2'] for r in sub)}"
    print(line); summary[k]={"n":len(sub),"within_bound":wb,"exact":sum(r['max_err']==0 for r in sub),
        "psnr_min":min(ps) if ps else "inf","psnr_max":max(ps) if ps else "inf",
        "max_err_max":max(r["max_err"] for r in sub),"pixels_gt2_max":max(r["pixels_gt2"] for r in sub)}
    bad=[r for r in sub if not r["within_bound"]]
    for r in bad[:5]: print("  OUT-OF-BOUND example:", r)
    if k=="segment":
        agg=defaultdict(list)
        for r in sub: agg[r["clip"]].append(r)
        summary["per_clip"]={}
        for c,rs in agg.items():
            info={"within_bound":sum(r["within_bound"] for r in rs),"n":len(rs),"exact":sum(r["max_err"]==0 for r in rs),
                  "psnr_min":min(r["psnr"] for r in rs if r["psnr"] is not None) if any(r["psnr"] is not None for r in rs) else "inf",
                  "max_err_max":max(r["max_err"] for r in rs)}
            summary["per_clip"][c]=info
            print(f"  {c}: {info['within_bound']}/{info['n']} within bound, exact={info['exact']}, psnr_min={info['psnr_min']}, max_err_max={info['max_err_max']}")
OUT.write_text(json.dumps({"summary":summary,"rows":rows}))
print("wrote", OUT)
