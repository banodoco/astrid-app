"""TS-19 phase 7 x3: what the integrated Agent does with ONE scaled/offset clip.
Projection of the tv fixture (same as agent-render-x3) with cut-s02.take0 given
x/y/width/height = 32,18,512,288 (scale 0.8 of 640x360 plus an offset), fit contain.
Runs the real `support` verb, the routing rule, and the Remotion runtime status."""
import json, sys
from pathlib import Path
AGENT = "/root/r17w/work/ts19-int"; sys.path.insert(0, AGENT)
import astrid; assert astrid.__file__.startswith(AGENT)
from astrid.core.timeline.banodoco_composer import Timeline
from astrid.core.rendering.contracts import SCHEMA_VERSION, RenderRequest
from astrid.core.rendering.routing import choose_renderer, remotion_routing_reasons
from astrid.packs.rendering.rendering.renderers.ffmpeg import run as ffmpeg_run
WS = Path("/root/r17w/work/ts19-app-int/TS19-PHASE7-EVIDENCE/n9/scaled")
doc = json.loads(Path("/root/r17w/work/ts19-app-int/TS19-PHASE7-EVIDENCE/n9/agent-render/timeline.json").read_text())
assets = json.loads(Path("/root/r17w/work/ts19-app-int/TS19-PHASE7-EVIDENCE/n9/agent-render/assets.json").read_text())
hit = [c for c in doc["clips"] if c["id"] == "cut-s02.take0"]
assert len(hit) == 1
hit[0].update({"x": 32, "y": 18, "width": 512, "height": 288, "fit": "contain"})
(WS / "timeline.json").write_text(json.dumps(doc, indent=1) + "\n")
(WS / "assets.json").write_text(json.dumps(assets, indent=1) + "\n")
rendered = Timeline.load(WS / "timeline.json").for_render().to_json_data()
kept = [c for c in rendered["clips"] if c["id"] == "cut-s02.take0"][0]
print("projection keeps x/y/width/height:", {k: kept.get(k) for k in ("x", "y", "width", "height", "fit")})
req = RenderRequest(schema_version=SCHEMA_VERSION, timeline_path=str(WS / "timeline.json"),
                    assets_registry_path=str(WS / "assets.json"), output_name="out.mp4",
                    backend_config={"rendering.ffmpeg": {}})
(WS / "request.json").write_text(json.dumps(req.to_dict(), indent=1) + "\n")
rc = ffmpeg_run.main(["support", "--request", str(WS / "request.json"), "--result", str(WS / "support-result.json")])
s = json.loads((WS / "support-result.json").read_text())
print("support rc:", rc, "supported:", s.get("supported"))
print("reasons:", json.dumps(s.get("reasons"), indent=1))
print("features:", {k: v for k, v in (s.get("features") or {}).items() if k != "input_probes_json"})
print("remotion_routing_reasons:", remotion_routing_reasons(doc))
print("choose_renderer(remotion_ok=True):", choose_renderer(doc, remotion_ok=True))
print("choose_renderer(remotion_ok=False):", choose_renderer(doc, remotion_ok=False))
try:
    from astrid.packs.rendering.rendering.renderers.remotion.run import remotion_runtime_status
    print("remotion_runtime_status:", remotion_runtime_status())
except Exception as exc:
    print("remotion_runtime_status raised:", type(exc).__name__, str(exc)[:300])
