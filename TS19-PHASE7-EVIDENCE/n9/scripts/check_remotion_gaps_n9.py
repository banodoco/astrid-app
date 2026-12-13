"""TS-19 n9: decode a Remotion export and check every gap frame is pure
black (0,0,0) on every pixel (TS-19c black gap ground). Gaps are the
absolute ranges [475,571) and [891,969) of the 1269-frame projection.
Usage: check_remotion_gaps_n9.py <export.mp4> <out.json>
"""
import json, subprocess, sys, time
from collections import Counter
from pathlib import Path
import numpy as np

EXPORT = Path(sys.argv[1])
OUT = Path(sys.argv[2])
W, H = 640, 360
FB = W * H * 3
GAPS = [(475, 571), (891, 969)]

def gap_id(i):
    for n, (s, e) in enumerate(GAPS):
        if s <= i < e:
            return n
    return None

p = subprocess.Popen(
    ["ffmpeg", "-v", "error", "-i", str(EXPORT), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    stdout=subprocess.PIPE,
)
t0 = time.time()
rows = []
non_black = []
colours = {}
i = 0
while True:
    buf = p.stdout.read(FB)
    if len(buf) < FB:
        break
    g = gap_id(i)
    if g is not None:
        img = np.frombuffer(buf, dtype=np.uint8).reshape(H, W, 3)
        exact = bool((img == 0).all())
        if not exact:
            vals, counts = np.unique(img.reshape(-1, 3), axis=0, return_counts=True)
            top = int(np.argmax(counts))
            non_black.append({
                "index": i, "gap": g, "max_channel": int(img.max()),
                "n_unique_colours": int(len(vals)),
                "top_colour": [int(x) for x in vals[top]], "top_count": int(counts[top]),
            })
        if i in (475, 570, 891, 968):
            vals, counts = np.unique(img.reshape(-1, 3), axis=0, return_counts=True)
            colours[str(i)] = [
                {"rgb": [int(x) for x in v], "pixels": int(c)}
                for v, c in sorted(zip(vals.tolist(), counts.tolist()), key=lambda t: -t[1])[:5]
            ]
        rows.append({"index": i, "gap": g, "exact_black": exact})
    i += 1
p.wait()
summary = {
    "export": str(EXPORT),
    "frames_decoded": i,
    "gap_frames": len(rows),
    "gap_exact_black": sum(r["exact_black"] for r in rows),
    "gap_non_black_count": len(non_black),
    "boundary_colours": colours,
    "non_black_examples": non_black[:10],
    "elapsed_s": round(time.time() - t0, 1),
}
print(f"{EXPORT.name}: frames={i} gap_frames={summary['gap_frames']} "
      f"exact_black={summary['gap_exact_black']}/{summary['gap_frames']} "
      f"non_black={summary['gap_non_black_count']}")
for nb in non_black[:5]:
    print("  NON-BLACK:", nb)
for idx, cols in colours.items():
    print(f"  frame {idx} top colours:", cols[:2])
OUT.write_text(json.dumps({"summary": summary, "rows": rows, "non_black": non_black}, indent=1))
print("wrote", OUT)
