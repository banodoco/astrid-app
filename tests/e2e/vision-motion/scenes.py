"""Render a repeatable scene crop with the live Vite engine, a fixed clock and FFmpeg."""

from pathlib import Path
import base64, os, subprocess, sys
from playwright.sync_api import sync_playwright

out = Path(os.environ.get("MOTION_DIR", "test-results/vision-motion"))
out.mkdir(exist_ok=True, parents=True)
URL = os.environ.get("VISION_URL", "http://127.0.0.1:3000/vision")
fps = int(os.getenv("FPS", "15"))
if not 4 <= fps <= 60:
    raise SystemExit("Use 4 to 60 fps")
samples = max(1, (10 + fps - 1) // fps)
trip = ["boatman.cap", "boathouse.door", "boatman", "river.pool"]
# Cold hour, target hour, darkness, duration, optional interaction, framing anchors.
cases = {
    "current": (12.55, 12.55, 0, 5.5, "", ["Mill wheel", "river.pool", "Quarry plinth"]),
    "moonlight": (0.25, 0.25, 1, 5.5, "", ["Moon pool surface", "Monolith"]),
    "sill": (6.68, 6.82, 0.21, 10.6, "", ["Maple door", "maple"]),
    "studio": (21, 22.2, 0.95, 6.8, "", ["Sienna", "Study door", "Fennec", "Loft door"]),
    "tent": (19.5, 16.5, 0.25, 6.5, "", ["Daniel", "Daniel flap"]),
    "meadow": (4, 9.5, 0, 8, "", ["bramble", "clover", "juniper", "Meadow burrow"]),
    "burrow": (1, 14.4, 0, 10.6, "", ["Pip", "Milo", "Tea burrow"]),
    "threshold": (22, 14.65, 0.06, 7, "", ["Mill door", "Cora", "Rowan"]),
    "watchdawn": (0, 4.35, 0.67, 5.75, "", ["Oriel", "Telescope", "Watch shelter"]),
    "watchfocus": (22, 22, 1, 3.8, "stars", ["Oriel", "Telescope"]),
    "watchlight": (7, 17.6, 0.24, 5.75, "", ["Oriel", "Telescope", "Watch shelter"]),
    "watchlog": (0, 0, 1, 5.5, "", ["Oriel", "Telescope"]),
    "plane": (8.75, 8.75, 0, 14, "plane", ["fabric flyer"]),
    "library": (18, 18, 0.44, 17.5, "library", ["Lark"]),
    "skyroute": (10, 10, 0, 36, "", ["fabric flyer", "Swift leader", "Swift right"]),
    "wait": (7, 7.5, 0.2, 8, "", ["Fig", "Pippin", "Quarry statue"]),
    "chisel": (10.75, 10.75, 0, 5.2, "quarry", ["Fig", "Pippin", "Quarry statue"]),
    "leaf": (6.5, 6.5, 0.24, 6.2, "elder", ["ash", "ash-leaf"]),
    "quarry": (0, 10.75, 0, 10, "", ["Fig", "Pippin", "Quarry statue"]),
    "watch": (7, 0, 1, 7, "", ["Oriel", "Telescope", "Watch shelter"]),
    "ball": (8.9, 8.9, 0.04, 4.2, "maple", ["maple", "stitched-ball"]),
    "sheep": (3.5, 3.5, 1, 4.4, "sheep", ["Grazer", "Nose", "Bell", "Sable"]),
    "tea": (14.5, 14.5, 0, 13.2, "", ["Pip", "Milo", "Tea table"]),
    "door": (6.3, 7.25, 0.18, 8, "", ["Maple door", "maple"]),
    "knock": (8, 8, 0, 3.5, "door", ["Maple door", "maple"]),
    "fish": (13.45, 13.45, 0.04, 3.8, "fish", ["boatman.cap", "river.pool"]),
    "fish-after": (13.45, 13.45, 0.04, 2.8, "fish", ["boatman.cap", "river.pool"]),
    "bridge": (12, 16.75, 0.39, 13.8, "", ["Cora", "Rowan"]),
    "hammer": (10.75, 10.75, 0, 7, "", ["Fig", "Pippin", "Quarry statue"]),
    "millwork": (12.45, 12.45, 0, 14.2, "mill", ["Cora", "Rowan", "Mill wheel"]),
    "daybreak": (22, 13.25, 0.04, 11, "", ["Cora", "Rowan"]),
    "elder": (0, 12.5, 0, 11, "fish", trip),
    "elder-home": (12.5, 17.5, 0.4, 9, "", trip),
    "elder-fish": (12.5, 12.5, 0, 2.7, "fish", ["boatman.cap", "river.pool"]),
}
if len(sys.argv) < 2:
    raise SystemExit("Choose shots from " + ", ".join(cases))
setup = """async ([initial,fps,samples]) => {
    const {initPlanetEngine} = await import('/src/pages/Home/planet/planetEngine.ts');
    let t=1000,cb;
    const canvas=document.querySelector('canvas');
    const ctx=canvas.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:true});
    window.requestAnimationFrame=(f)=>{ cb=f;return 1 };
    const instance=initPlanetEngine(canvas,{onReady:()=>{},onError:()=>{throw Error('WebGL')}},{hours:initial,darkness:0,dawn:6,dusk:18,fixedPose:false,manualFrames:true});
    window.rehearse=([hour,dark,steps,tap])=>{
      if(tap)instance.activate(tap)
      instance.setSky(hour,dark,6,18)
      for(let i=0;i<steps;i++){t+=1000/(fps*samples);window.skipPaint=i<steps-1;cb(t)}
      if(window.probe||!window.rect)return;const frame=document.createElement('canvas')
      frame.width=canvas.width;frame.height=canvas.height;
      const paint=frame.getContext('2d')
      paint.fillStyle='rgb('+[246-224*dark,218-193*dark,194-146*dark]+')'
      paint.fillRect(0,0,frame.width,frame.height)
      paint.drawImage(canvas,0,0)
      return frame.toDataURL('image/jpeg',.946).split(',')[1]
    }
}"""
with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=[
            "--enable-unsafe-swiftshader",
            "--use-angle=swiftshader",
        ],
    )
    p = b.new_page()
    p.route(
        URL,
        lambda r: r.fulfill(
            content_type="text/html",
            body="<canvas style='width:450px;height:450px'></canvas>",
        ),
    )

    def offset(route):
        response = route.fetch()
        source = response.text()
        assert "gl.render(scene, camera)" in source
        source = source.replace(
            "gl.render(scene, camera)",
            """if(!window.rect&&!window.probe)return; if(window.probe){
    world.updateMatrixWorld(true)
    for (const name of window.names) {
      const o=world.getObjectByName(name);if(!o)throw Error(name);
      const v=o.getWorldPosition(pos).project(camera);
      window.points.push([(1+v.x)/2,(1-v.y)/2])
    }
  }else if(!window.skipPaint){
    gl.setSize(576,360,false);
    camera.setViewOffset(...window.rect,576,360)
    gl.render(scene,camera)
  }""",
        ).replace("768, 768", "384, 384")
        route.fulfill(response=response, body=source)

    p.route("**/planetEngine.ts*", offset)
    for key in sys.argv[1:]:
        pre, hour, dark, duration, tap, names = cases[key]

        def reset(probe):
            p.goto(URL)
            p.evaluate(
                "([probe,names])=>Object.assign(window,{probe,names,points:[]})&&true",
                [probe, names],
            )
            p.evaluate(setup, [pre, fps, samples])
            if pre != hour:
                p.evaluate("a=>window.rehearse(a)&&true", [pre, dark, 2, ""])
            # Exclude the earlier hour from camera framing, retaining its resident poses.
            p.evaluate("window.points=[]")

        def take(i):
            # Cross the wake-up threshold mid-stride and then turn back.
            current = hour
            if key == "sill":
                time = i / fps
                reverse = max(0, min(1, (time - 3.1) / 0.25, (5.0 - time) / 0.25))
                current += (pre - hour) * reverse
            return p.evaluate(
                "a=>window.rehearse(a)",
                [
                    current,
                    dark,
                    samples,
                    tap if i == round((9.15 if key == "elder" else 0.55) * fps) or (key == "leaf" and i == round(3.2 * fps)) else "",
                ],
            )

        reset(True)
        for i in range(round(fps * duration)):
            take(i)
        pts = p.evaluate("window.points")
        x, y = zip(*pts)
        w, h = 576, 360
        pad_x, pad_y = (0.095, 0.086) if key.startswith("elder") else (0.13, 0.154)
        side = min(3400, w / (pad_x + max(x) - min(x)), h / (pad_y + max(y) - min(y)))
        if key == "library":
            side *= 0.755
        rect = [
            side,
            side,
            (min(x) + max(x)) * side / 2 - w / 2,
            (min(y) + max(y)) * side / 2
            - h / 2
            - (0.064 * side if key == "library" else 0),
        ]
        if key == "skyroute":
            side = 350
            rect = [side, side, (side-w)/2, (side-h)/2]
        print(key, rect, flush=True)
        reset(False)
        p.evaluate("rect=>{window.rect=rect}", rect)
        movie = subprocess.Popen(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "image2pipe",
                "-framerate",
                str(fps),
                "-i",
                "-",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-threads",
                "1",
                "-crf",
                "16",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(out / (key + ".part.mp4")),
            ],
            stdin=subprocess.PIPE,
        )
        try:
            for i in range(round(fps * duration)):
                jpeg = base64.b64decode(take(i))
                movie.stdin.write(jpeg)
        finally:
            movie.stdin.close()
            if movie.wait():
                raise RuntimeError("FFmpeg failed")
        (out / (key + ".part.mp4")).replace(out / (key + ".mp4"))
    b.close()
