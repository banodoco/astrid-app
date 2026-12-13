"""TS-19 phase 7: every-index comparison of two exports' ffmpeg rgb24 decodes
(A = candidate export, B = source = builder stream-copy export of the
projection). Bound: at most 0.1% of pixels with any channel error > 2/255.
Usage: python3 compare_exports.py <A.mp4> <B.mp4> <out.json> [color_margin_note]"""
import json, math, subprocess, sys, time
from collections import defaultdict
from pathlib import Path
import numpy as np

A = Path(sys.argv[1]); B = Path(sys.argv[2]); OUT = Path(sys.argv[3])
W, H = 640, 360
FB = W * H * 3
SPANS = [(0,286),(286,348),(348,415),(415,475),(571,648),(648,694),(694,891),
         (969,1017),(1017,1077),(1077,1137),(1137,1197),(1197,1245),(1245,1269)]
CLIPS = ["cut-s01b.take1","cut-s02.take0","cut-s03.take0","cut-s04.take0","cut-s06.take1",
         "cut-s07.take2","cut-s08.take3","cut-s15.take0","cut-s16.take0","cut-s17.take0",
         "cut-s18.take0","cut-s19.take0","cut-s20.take0"]

def kind(i):
    for (s,e),c in zip(SPANS,CLIPS):
        if s <= i < e: return ("segment", c, i-s)
    return ("gap", None, None)

def pipe(p):
    return subprocess.Popen(["ffmpeg","-v","error","-i",str(p),"-f","rawvideo","-pix_fmt","rgb24","-"], stdout=subprocess.PIPE)

pa, pb = pipe(A), pipe(B)
t0=time.time(); rows=[]
for i in range(1269):
    ba, bb = pa.stdout.read(FB), pb.stdout.read(FB)
    assert len(ba)==FB and len(bb)==FB, (i,len(ba),len(bb))
    a = np.frombuffer(ba,dtype=np.uint8).reshape(H,W,3).astype(np.int16)
    b = np.frombuffer(bb,dtype=np.uint8).reshape(H,W,3).astype(np.int16)
    d = np.abs(a-b)
    over = int((d.max(axis=2)>2).sum())
    mse = float((d.astype(np.float64)**2).mean())
    psnr = None if mse==0 else round(10*math.log10(255*255/mse),2)
    k,c,off = kind(i)
    rows.append({"index":i,"kind":k,"clip":c,"offset":off,"max_err":int(d.max()),
                 "pixels_gt2":over,"frac_gt2":over/(W*H),"within_bound":over/(W*H)<=0.001,"psnr":psnr})
pa.wait(); pb.wait()
summary={"A":str(A),"B":str(B),"frames":len(rows),"bound":"<=0.1% pixels with any channel error >2/255"}
print(f"{A.name} vs {B.name}: frames={len(rows)} elapsed={time.time()-t0:.1f}s")
finite=[r for r in rows if r["psnr"] is not None]
if finite:
    low=min(finite,key=lambda r:r["psnr"])
    summary["psnr_min_overall"]={"psnr":low["psnr"],"index":low["index"],"kind":low["kind"],"clip":low["clip"]}
    summary["indices_psnr_lt_46"]=[r["index"] for r in rows if r["psnr"] is not None and r["psnr"]<46]
    print(f"psnr_min overall: {low['psnr']} dB at index {low['index']} ({low['kind']}/{low['clip']}); indices <46dB: {len(summary['indices_psnr_lt_46'])}")
else:
    summary["psnr_min_overall"]=None; summary["indices_psnr_lt_46"]=[]
    print("all frames exact (infinite PSNR)")
for k in ("segment","gap"):
    sub=[r for r in rows if r["kind"]==k]
    wb=sum(r["within_bound"] for r in sub)
    ps=[r["psnr"] for r in sub if r["psnr"] is not None]
    info={"n":len(sub),"within_bound":wb,"exact":sum(r['max_err']==0 for r in sub),
          "psnr_min":min(ps) if ps else "inf","psnr_max":max(ps) if ps else "inf",
          "max_err_max":max(r["max_err"] for r in sub),
          "pixels_gt2_min":min(r["pixels_gt2"] for r in sub),"pixels_gt2_max":max(r["pixels_gt2"] for r in sub)}
    summary[k]=info
    print(f"{k}: n={info['n']} within_bound={wb}/{info['n']} exact={info['exact']} psnr={info['psnr_min']}..{info['psnr_max']} max_err={info['max_err_max']} pixels_gt2={info['pixels_gt2_min']}..{info['pixels_gt2_max']}")
    bad=[r for r in sub if not r["within_bound"]]
    for r in bad[:3]: print("  OUT-OF-BOUND example:", r)
    if k=="segment":
        agg=defaultdict(list)
        for r in sub: agg[r["clip"]].append(r)
        summary["per_clip"]={}
        for c,rs in agg.items():
            cps=[r["psnr"] for r in rs if r["psnr"] is not None]
            ci={"within_bound":sum(r["within_bound"] for r in rs),"n":len(rs),"exact":sum(r["max_err"]==0 for r in rs),
                "psnr_min":min(cps) if cps else "inf","psnr_max":max(cps) if cps else "inf",
                "max_err_max":max(r["max_err"] for r in rs),
                "pixels_gt2_min":min(r["pixels_gt2"] for r in rs),"pixels_gt2_max":max(r["pixels_gt2"] for r in rs)}
            summary["per_clip"][c]=ci
            print(f"  {c}: {ci['within_bound']}/{ci['n']} within bound, exact={ci['exact']}, psnr_min={ci['psnr_min']}, pixels_gt2={ci['pixels_gt2_min']}..{ci['pixels_gt2_max']}")
OUT.write_text(json.dumps({"summary":summary,"rows":rows}))
print("wrote", OUT)
