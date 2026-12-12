"""Film a level, constant-rate 360 degree turn on a controlled clock."""

from pathlib import Path
import json, base64, os, subprocess, sys
from playwright.sync_api import sync_playwright

fps = int(os.getenv("FPS", "15"))
name = sys.argv[1]
if name not in ("turn", "turn-before"):
    raise SystemExit("Choose turn or turn-before")
out = Path(os.environ.get("MOTION_DIR", "test-results/vision-motion"))
out.mkdir(exist_ok=True, parents=True)
url = os.environ.get("VISION_URL", "http://127.0.0.1:3000/vision")
with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    p = b.new_page()
    p.route(
        url,
        lambda r: r.fulfill(
            content_type="text/html",
            body='<body style="margin:0"><canvas style="width:384px;height:384px"></canvas>',
        ),
    )

    def prepare(r):
        res = r.fetch()
        s = res.text().replace("768, 768", "384, 384")
        r.fulfill(response=res, body=s)

    p.route("**/planetEngine.ts*", prepare)
    p.goto(url)
    p.evaluate(
        """async fps=>{
 const {initPlanetEngine}=await import('/src/pages/Home/planet/planetEngine.ts');
 const c=document.querySelector('canvas'),out=document.createElement('canvas'),paint=out.getContext('2d')
 out.width=out.height=480;c.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:true})
 let step,time=100;window.requestAnimationFrame=f=>{step=f;return 1}
 const planet=initPlanetEngine(c,{onReady(){},onError(){throw Error('draw')}},{hours:12,darkness:0,dawn:6,dusk:18,fixedPose:false,manualFrames:true})
 window.edges=[];window.turn=i=>{
  const h=(12+i*24/(fps*10))%24
  const d=.5-.5*Math.tanh(3*Math.cos((h-12)*Math.PI/12))
  planet.setSky(h,d,6,18);time+=1000/fps;step(time)
  paint.clearRect(0,0,480,480);paint.drawImage(c,0,0,480,480)
  const rgba=paint.getImageData(0,0,480,480).data
  window.edges.push(Array.from({length:480},(_,y)=>{
   for(let x=0;x<240;x++)if(rgba[(480*y+x)*4+3]>95)return x
   return 240
  }))
  paint.fillStyle='rgb('+[246-224*d,218-193*d,194-146*d]+')';paint.fillRect(0,0,480,480)
  paint.drawImage(c,0,0,480,480)
  return out.toDataURL('image/jpeg',.944).split(',')[1]
 }
 }""",
        fps,
    )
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
            "2",
            "-crf",
            "16",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(out / (name + ".mp4")),
        ],
        stdin=subprocess.PIPE,
    )
    for i in range(fps * 10 + 1):
        movie.stdin.write(base64.b64decode(p.evaluate("i=>turn(i)", i)))
        if i % fps == 0:
            print(name, i // fps, flush=True)
    movie.stdin.close()
    assert movie.wait() == 0
    (out / (name + "-edges.json")).write_text(json.dumps(p.evaluate("window.edges")))
    b.close()
