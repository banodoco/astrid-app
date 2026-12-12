"""Record a real-time cold navigation, including stalls between presented frames."""

import os, base64, datetime, subprocess, tempfile, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(os.environ.get("MOTION_DIR", "test-results/vision-motion"))
out.mkdir(exist_ok=True, parents=True)
name = sys.argv[1]
if name not in ("arrival", "midnight", "before", "phone"):
    raise SystemExit("Use arrival, midnight, before or phone")
url = os.environ.get("VISION_URL", "http://127.0.0.1:3000/vision")
hour = float(sys.argv[2]) if len(sys.argv) > 2 else (0 if name == "midnight" else 12)
w, h = (390, 844) if name == "phone" else (1120, 700)
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    p = b.new_page(
        has_touch=w < 500, viewport=dict(width=w, height=h), timezone_id="UTC"
    )
    p.clock.set_fixed_time(
        datetime.datetime(
            2026, 12, 12, int(hour), round(hour % 1 * 60), tzinfo=datetime.timezone.utc
        )
    )
    c = p.context.new_cdp_session(p)
    frames = []

    def capture(msg):
        c.send("Page.screencastFrameAck", dict(sessionId=msg["sessionId"]))
        path = Path(tmp) / ("%05d.jpg" % len(frames))
        path.write_bytes(base64.b64decode(msg["data"]))
        frames.append((msg["metadata"]["timestamp"], path))

    c.on("Page.screencastFrame", capture)
    c.send("Page.startScreencast", dict(format="jpeg", quality=91, everyNthFrame=1))
    p.goto(url, wait_until="domcontentloaded")
    p.wait_for_selector(".astrid-vision-planet[data-live]", timeout=30000)
    p.wait_for_timeout(5700)
    c.send("Page.stopScreencast")
    b.close()
    # Screencast acknowledgments can resolve out of order.
    frames.sort(key=lambda pair: pair[0])
    print(len(frames), [round(t - frames[0][0], 2) for t, _ in frames], flush=True)
    listing = Path(tmp) / "movie.txt"
    listing.write_text(
        "".join(
            f"file '{a}'\nduration {max(.001,t2-t):.5f}\n"
            for (t, a), (t2, _) in zip(frames, frames[1:])
        )
        + f"file '{frames[-1][1]}'\n"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(listing),
            "-t",
            str(frames[-1][0] - frames[0][0] + 0.04),
            "-vf",
            "fps=25,format=yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "17",
            "-movflags",
            "+faststart",
            str(out / (name + ".mp4")),
        ],
        check=True,
    )
