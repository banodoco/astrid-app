"""TS-19 n9: build Remotion CLI props for one workspace timeline using the
integrated Agent head's own helpers, mirroring the prepared-root shape of
astrid/packs/rendering/rendering/renderers/remotion/root_preparation.py
(_prepared_remotion_root_selected): timeline=_serialize_timeline(...),
theme=_resolved_theme_for_render(...), assets=resolved registry. The
TS-19c gap-ground override (root_preparation.py elif-branch: for a
non-frame-mode, non-alpha render set theme bg to #000000) is applied here
to the per-run props copy, because the full backend verb additionally
requires the trusted-runtime Node pin (20.19.4) that this host cannot
satisfy (node on PATH is v22). Asset files are rewritten to loopback
media-server URLs (the phase-6 scratch method) with resolution 640x360,
which the composition requires.
Usage: make_remotion_props_n9.py <timeline.json> <assets.json> <out.json> [media_base]
"""
import json, sys
from pathlib import Path

AGENT = "/root/r17w/work/ts19-int"
sys.path.insert(0, AGENT)
import astrid
assert str(astrid.__file__).startswith(AGENT), astrid.__file__
print("astrid from:", astrid.__file__)
from astrid.packs.rendering.shared.rendering_backend import (
    _resolved_theme_for_render,
    _serialize_timeline,
)

timeline_path = Path(sys.argv[1])
assets_path = Path(sys.argv[2])
out = Path(sys.argv[3])
media_base = sys.argv[4] if len(sys.argv) > 4 else "http://127.0.0.1:8799/media/"

theme = _resolved_theme_for_render(timeline_path, None)
bg_before = theme.get("visual", {}).get("color", {}).get("bg")
# TS-19c (root_preparation.py, elif not frame_mode branch): force pure
# black gap ground in these per-run props only.
theme.setdefault("visual", {}).setdefault("color", {})["bg"] = "#000000"
print("theme bg before override:", bg_before, "-> after:", theme["visual"]["color"]["bg"])
print("theme id:", theme.get("id"))

timeline = _serialize_timeline(
    timeline_path, default_theme=str(theme.get("id") or "banodoco-default")
)
print("timeline output:", timeline.get("output"), "clips:", len(timeline.get("clips", [])))
scaled = [c for c in timeline["clips"] if c.get("id") == "cut-s02.take0"]
if scaled:
    c = scaled[0]
    print("cut-s02.take0 transform:", {k: c.get(k) for k in ("x", "y", "width", "height", "fit")})

raw = json.loads(assets_path.read_text())
if isinstance(raw.get("assets"), dict):
    raw = raw["assets"]
assets = {}
for stem, entry in raw.items():
    assets[stem] = {
        "type": "video",
        "file": f"{media_base}{stem}.mp4",
        "duration": entry["duration"],
        "resolution": "640x360",
    }
props = {"timeline": timeline, "assets": {"assets": assets}, "theme": theme, "review": None}
out.write_text(json.dumps(props) + "\n")
print("wrote", out, "assets:", len(assets))
