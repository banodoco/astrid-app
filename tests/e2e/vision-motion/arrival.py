"""Record a real-time cold navigation, including stalls between presented frames."""

import os, base64, datetime, subprocess, tempfile, sys
from urllib.parse import urljoin
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(os.environ.get("MOTION_DIR", "test-results/vision-motion"))
out.mkdir(exist_ok=True, parents=True)
name = sys.argv[1]
if name not in ("roadmap", "edge", "arrival", "midnight", "before", "phone", "roundtrip", "return-phone"):
    raise SystemExit("Use roadmap, edge, arrival, midnight, before, phone, roundtrip or return-phone")
url = os.environ.get("VISION_URL", "http://127.0.0.1:3000/vision")
hour = float(sys.argv[2]) if len(sys.argv) > 2 else {"midnight": 0, "edge": 13.5}.get(name, 12)
roundtrip = name in ("roundtrip", "return-phone")
w, h = (390, 844) if name in ("phone", "return-phone") else (1120, 700)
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
    def record():
        c.send("Page.startScreencast", dict(format="jpeg", quality=91, everyNthFrame=1))

    if name != "roadmap":
        record()
    elif os.getenv("VISION_FEED"):
        p.route("**/vision-published/vision.json*", lambda r: r.fulfill(
            path=os.environ["VISION_FEED"], content_type="application/json"))

    p.goto(urljoin(url, "/home") if roundtrip else url, wait_until="domcontentloaded")
    vision_link = p.locator('a.astrid-beta[aria-label="Vision"]').first
    settled = "() => !document.documentElement.dataset.astridPageTransition"
    if roundtrip:
        vision_link.wait_for()
        p.wait_for_timeout(3000)
        vision_link.click()
        p.wait_for_selector(".astrid-vision-planet[data-arriving]")
    p.wait_for_selector(".astrid-vision-planet[data-live]", timeout=30000)
    p.wait_for_selector(".astrid-vision-planet[data-panning]", state="detached")
    if roundtrip:
        p.wait_for_timeout(1100)
        stage = p.locator(".planet-stage canvas").element_handle()
        assert stage
        assert stage.evaluate("c => Math.abs(c.width/c.height - 1.24) < .01")
        assert not p.locator(".planet-zoom").count()
        p.locator("a.astrid-vision-brand").click()
        vision_link.wait_for()
        p.wait_for_function(settled)
        assert not stage.evaluate("c => c.isConnected")
        p.wait_for_timeout(750)
        vision_link.click()
        p.wait_for_selector(".astrid-vision-planet[data-live]")
        assert stage.evaluate("c => c === document.querySelector('.planet-stage canvas')")
        assert not p.locator("[data-arriving], [data-panning]").count()
        p.wait_for_function(settled)
        p.wait_for_timeout(1350)
    elif name == "roadmap":
        p.locator("#astrid-vision-roadmap").wait_for()
        p.evaluate("document.fonts.ready")
        record()
        for selector, top in [(".astrid-vision-chapters", 325), ("#astrid-vision-roadmap", 102)]:
            p.locator(selector).evaluate("""(el, top) => window.scrollTo({
                top: el.getBoundingClientRect().top + scrollY - top, behavior: 'smooth'
            })""", top)
            p.wait_for_timeout(2250)
        p.locator(".astrid-roadmap-focus").first.click()
        card = p.locator("#astrid-roadmap-details")
        card.wait_for()
        p.wait_for_timeout(1400)
        assert card.get_attribute("data-more-below") is not None
        card.locator(".astrid-roadmap-detail-body").evaluate(
            "el => el.scrollTo({top: el.scrollHeight, behavior:'smooth'})")
        p.wait_for_timeout(1300)
        assert card.get_attribute("data-more-below") is None
        p.keyboard.press("Escape")
        p.wait_for_timeout(500)
    elif name == "edge":
        # At 13:30 the dock faces the left horizon. Click the balloon cluster
        # on the integrated page and keep the headline in the capture.
        p.wait_for_timeout(650)
        p.mouse.click(489, 411)
        p.wait_for_timeout(20500)
    else:
        p.wait_for_timeout(2400)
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
