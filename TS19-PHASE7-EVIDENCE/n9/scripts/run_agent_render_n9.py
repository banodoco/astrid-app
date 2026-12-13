"""TS-19 phase 7: run the REAL rendering.ffmpeg protocol (integrated Agent
worktree ts19-int, with TS-19b) on the tv fixture projection at 640x360@24,
then re-encode with the renderer's own command at crf 0 (acceptance a).
Workspace mirrors a project: timeline.json (for_render projection + explicit
output canvas 640x360@24), assets.json (local media/ entries), media symlink.
"""
import json, subprocess, sys, time
from pathlib import Path

AGENT = Path("/root/r17w/work/ts19-int")
sys.path.insert(0, str(AGENT))
import astrid
assert str(astrid.__file__).startswith(str(AGENT)), astrid.__file__
print("astrid from:", astrid.__file__)
from astrid.core.timeline.banodoco_composer import Timeline
from astrid.core.rendering.contracts import SCHEMA_VERSION, RenderRequest
from astrid.packs.rendering.rendering.renderers.ffmpeg import run as ffmpeg_run
from astrid.packs.rendering.rendering.renderers.ffmpeg import command

EVID = Path("/root/r17w/work/ts19-app-int/TS19-PHASE7-EVIDENCE/n9")
FIX = EVID / "fixture-a"
WS = EVID / "agent-render"
if WS.exists():
    raise SystemExit(f"refusing to overwrite {WS}")
WS.mkdir(parents=True)
(WS / "media").symlink_to(FIX / "media", target_is_directory=True)
(WS / "outputs").mkdir(parents=True)

rendered = Timeline.load(FIX / "timeline.json").for_render().to_json_data()
rendered["output"] = {"resolution": "640x360", "fps": 24, "file": "export.mp4"}
(WS / "timeline.json").write_text(json.dumps(rendered, indent=1) + "\n")

assets = {}
for stem, entry in rendered["registry"]["assets"].items():
    assets[stem] = {"type": entry["type"], "file": f"media/{stem}.mp4", "duration": entry["duration"]}
(WS / "assets.json").write_text(json.dumps({"assets": assets}, indent=1) + "\n")

request = RenderRequest(
    schema_version=SCHEMA_VERSION,
    timeline_path=str(WS / "timeline.json"),
    assets_registry_path=str(WS / "assets.json"),
    output_name="out.mp4",
    backend_config={"rendering.ffmpeg": {}},
)
(WS / "request.json").write_text(json.dumps(request.to_dict(), indent=1) + "\n")
print("workspace:", WS)

t0 = time.time()
rc = ffmpeg_run.main(["support", "--request", str(WS / "request.json"), "--result", str(WS / "support-result.json")])
print("support verb rc:", rc, f"({time.time()-t0:.1f}s)")
support = json.loads((WS / "support-result.json").read_text())
print("supported:", support.get("supported"))
print("reasons:", support.get("reasons"))
print("features:", json.dumps(support.get("features"), sort_keys=True))

inputs = command.resolve_render_command_inputs(request, WS)
print("render_path:", command.render_path(inputs))
print("yuv_spine:", inputs.yuv_spine)
filters, copy_input = command.build_filter_graph(inputs)
print("copy_video_input:", copy_input)
for f in filters:
    print("FILTER:", f)
(WS / "filter-graph.txt").write_text("\n".join(filters) + "\n")

scratch = WS / "scratch"
scratch.mkdir()
argv = command.build_render_command(request, WS, scratch_dir=scratch)
print("ARGV:", " ".join(argv))
(WS / "argv-crf20.txt").write_text(" ".join(argv) + "\n")

# crf 0 variant: renderer's own command, only the crf value and output change.
at = argv.index("-crf")
crf0_out = WS / "outputs" / "out-crf0.mp4"
argv0 = [*argv[: at + 1], "0", *argv[at + 2 : -1], str(crf0_out)]
print("ARGV0:", " ".join(argv0))
(WS / "argv-crf0.txt").write_text(" ".join(argv0) + "\n")
t0 = time.time()
subprocess.run(argv0, check=True, capture_output=True)
print(f"crf0 encode done ({time.time()-t0:.1f}s) -> {crf0_out}")

t0 = time.time()
rc = ffmpeg_run.main(["render", "--request", str(WS / "request.json"), "--result", str(WS / "render-result.json")])
elapsed = time.time() - t0
print("render verb rc:", rc, f"({elapsed:.1f}s)")
result = json.loads((WS / "render-result.json").read_text())
print("result keys:", sorted(result.keys()))
video = result.get("video") or {}
print("video duration_frames:", video.get("duration_frames"))
frag = (result.get("backend_fragments") or {}).get("rendering.ffmpeg", {})
print("backend render_path:", frag.get("render_path"), "renderer:", frag.get("renderer"))
err = result.get("error")
if err:
    print("ERROR:", json.dumps(err)[:2000])
