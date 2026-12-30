# Homepage performance

The test machine ran Chromium 156 on Linux with four virtual CPUs and software graphics. These numbers describe a local production build in this environment. A real iPhone, a hardware GPU and a typical internet connection will give different results.

The revised homepage used 228,133 fewer bytes of JavaScript on the first visit, a 15.3% reduction. Total blocking time fell in all 16 matched launches. The median drop was 269 ms on desktop and 140 ms in the phone layout.

The browser painted the largest piece of content earlier in eight pairs and later in eight. The median paired change was about a millisecond on both screen sizes. The full opening transfer fell by 187,597 bytes, or 7.1%. None of the 16 launches requested the 3D scene, the five lake shots or the score.

## Cold entry

Lighthouse 12.8.2 measured eight fresh browser launches per row. Each pair used the same viewport. Main went first in odd rounds and Journey in even rounds. Each cell gives the median followed by the full range in milliseconds. Blocking time is Lighthouse total blocking time. No CPU or network throttle was added to these loads. Desktop used 1440 × 900 at 1× device scale. The emulated phone used 390 × 844 at 2×.

| Profile | Build | Largest contentful paint | Total blocking time | JavaScript transfer |
| --- | --- | --- | --- | --- |
| Desktop | Main | 495 (458–1,593) | 422 (288–1,498) | 1,488,785 B |
| Desktop | Journey | 549 (444–809) | 219 (57–514) | 1,260,652 B |
| Phone | Main | 486 (379–621) | 265 (216–369) | 1,488,785 B |
| Phone | Journey | 495 (401–660) | 134 (89–192) | 1,260,652 B |

On all 16 launches of the new homepage, Lighthouse counted only the 302 bytes of HTTP headers for the sky worker. I added the 4,996 compressed body bytes once to the script and page totals for each affected launch. I checked the decompressed bytes against the worker in the build. The CSV includes the original and corrected sizes.

The opening also includes styles, the editor, fonts and the original media. These are medians for the full initial visit.

| Profile | Build | Requests | Style sheets | Images | Full transfer |
| --- | --- | --- | --- | --- | --- |
| Desktop | Main | 53 | 78,791 B | 453,684 B | 2,649,079 B |
| Desktop | Journey | 58 | 117,693 B | 455,320 B | 2,461,483 B |
| Phone | Main | 53 | 78,791 B | 453,684 B | 2,649,080 B |
| Phone | Journey | 58 | 117,693 B | 455,320 B | 2,461,483 B |

Each pair uses neighboring launches. The following differences are Journey minus Main. Taking the median of the paired changes can give a different result from subtracting the two medians above.

| Profile | Paired difference in paint | Paired difference in blocking time |
| --- | --- | --- |
| Desktop | +1 ms (−784 to +121) | −269 ms (−983 to −101) |
| Phone | +0 ms (−82 to +239) | −140 ms (−237 to −44) |

The Lighthouse CPU benchmark ranged from 1,519 to 2,601. The highest cumulative layout shift in the 32 launches was 0.00033. Treat small timing differences on this machine with caution.

Script evaluation took less time in 15 pairs. The browser spent less time calculating styles and layout in 2 pairs. The following medians cover the Lighthouse main-thread breakdown.

| Profile | Build | Script evaluation | Style and layout | Paint and compositing |
| --- | --- | --- | --- | --- |
| Desktop | Main | 1,720 ms | 322 ms | 82 ms |
| Desktop | Journey | 1,356 ms | 392 ms | 98 ms |
| Phone | Main | 1,568 ms | 327 ms | 79 ms |
| Phone | Journey | 1,296 ms | 394 ms | 96 ms |

<details>
<summary>See all 16 pairs in milliseconds</summary>

| Profile | Round | First | Main paint | Journey paint | Main blocking | Journey blocking |
| --- | --- | --- | --- | --- | --- | --- |
| Desktop | 1 | Main | 822 | 718 | 615 | 319 |
| Desktop | 2 | Journey | 668 | 481 | 378 | 252 |
| Desktop | 3 | Main | 490 | 513 | 438 | 110 |
| Desktop | 4 | Journey | 464 | 585 | 393 | 151 |
| Desktop | 5 | Main | 1,593 | 809 | 1,498 | 514 |
| Desktop | 6 | Journey | 488 | 504 | 288 | 187 |
| Desktop | 7 | Main | 500 | 612 | 407 | 57 |
| Desktop | 8 | Journey | 458 | 444 | 489 | 360 |
| Phone | 1 | Main | 489 | 482 | 254 | 106 |
| Phone | 2 | Journey | 380 | 595 | 348 | 137 |
| Phone | 3 | Main | 520 | 452 | 225 | 180 |
| Phone | 4 | Journey | 483 | 401 | 369 | 132 |
| Phone | 5 | Main | 621 | 546 | 254 | 124 |
| Phone | 6 | Journey | 379 | 463 | 345 | 136 |
| Phone | 7 | Main | 501 | 509 | 216 | 89 |
| Phone | 8 | Journey | 421 | 660 | 275 | 192 |

</details>

## When the editor is ready

The public homepage needs the editor surface, the inspector and the timeline. It used to load project services for the installed editor alongside them. The homepage now imports the surface directly. The installed editor retains its original entry point.

A second experiment compares an earlier homepage that still loaded those services with the finished build. Each screen size had six new browser contexts per version in alternating order. Times in this table are milliseconds. JavaScript is the sum of decoded script bodies. It is larger than the transfer figure in the Lighthouse table.

| Width | Measurement | Earlier homepage | Current homepage | Paired change |
| --- | --- | --- | --- | --- |
| 1440 px | JavaScript, decoded bytes | 5,117,278 | 4,226,642 | −890,636 |
| 1440 px | Largest contentful paint | 658 | 572 | −30 |
| 1440 px | First sky pixels | 1,027 | 948 | −112 |
| 1440 px | Editor reveal | 1,502 | 1,318 | −168 |
| 1440 px | Editor settled | 2,043 | 1,849 | −194 |
| 390 px | JavaScript, decoded bytes | 5,117,278 | 4,226,642 | −890,636 |
| 390 px | Largest contentful paint | 578 | 576 | −20 |
| 390 px | First sky pixels | 885 | 838 | −110 |
| 390 px | Editor reveal | 1,476 | 1,344 | −174 |
| 390 px | Editor settled | 1,971 | 1,814 | −196 |

The editor reveal is the first frame in which the site exposes its controls. Settled is the end of the editor’s reveal transition. These observations include other changes since the earlier build, including the scroll performance work below.

## Earlier experiment on the first frame

The first sky frame is transparent. The earlier journey build still drew the moon’s surface for that frame. The first scroll position check could also force the browser to lay out the document before it had painted the title.

The new build waits until the first animation frame to check a normal arrival at the top. It measures immediately for a deep link or a known return position. It clears an empty sky without calculating its texture. A single worker now draws the moving sky from the beginning of Home through the last chapter, with a fallback if the worker fails.

I compared the original site, the earlier journey build and the build after the first-frame change in 36 fresh Chromium contexts. Six rounds at each size rotated which build loaded first. The clock read 20:30 UTC on 20 October 2026. The table shows medians in milliseconds. The last column pairs the two journey builds within each round. The Lighthouse runs above use separate browser launches and compare against the original site.

| Screen | Milestone | Main | Earlier journey | After the change | Paired change from earlier journey |
| --- | --- | ---: | ---: | ---: | ---: |
| 1440 × 900 | Largest contentful paint | 1,670 | 1,696 | 1,306 | −428 |
| 1440 × 900 | First nontransparent sky pixels | 1,902.5 | 1,851.5 | 2,188.5 | +78.5 |
| 1440 × 900 | Editor reveal | 3,087.5 | 3,226.5 | 3,321 | −192.5 |
| 390 × 844 | Largest contentful paint | 1,444 | 1,578 | 1,230 | −306 |
| 390 × 844 | First nontransparent sky pixels | 1,632 | 1,753 | 1,973.5 | +150.5 |
| 390 × 844 | Editor reveal | 2,748 | 2,904.5 | 2,739 | −284 |

I recorded the browser’s largest contentful paint, the first sky canvas update containing nonzero alpha and the moment the editor set its reveal flag. The last two measurements indicate the start of the respective visual changes. The screen can update a frame later.

Compared with the earlier journey build, text appeared earlier in all 12 pairs and the editor began to appear earlier in nine. The sky appeared later in 11. The median of the individual differences can move in the opposite direction from the two overall medians, as it did for the desktop editor. A separate 24-load experiment routed just the empty first frame to the main thread. The first visible sky then took another 200 ms on desktop and 131 ms on phone by paired median. The editor also arrived later. I kept the simpler worker path.

The worker also reuses the map of the area behind the hero text until that area changes. On six round trips across three engines the page sent the map 18 times and reused it 719 times. That avoided copying 26,929,333 bytes between browser threads. This saving has no effect on download size.

## Moving between chapters

Each pass starts on the live hero and scrolls to the next chapter over a nominal 1.8 seconds. The phone here uses a touch viewport with 1× device scale to isolate layout from screen density. The 4× run applies CPU throttling after the hero. An animation frame interval over 25 ms counts as slow. Missed intervals are an estimate against 60 Hz derived from requestAnimationFrame timestamps. Browser timing cannot tell us exactly how many frames reached the display.

| Viewport | CPU | Arrival | Frames | Slow | Missed intervals | p95 interval | Longest task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Desktop | 1× | Extend | 49 | 34 | 60 | 100 ms | 100 ms |
| Desktop | 1× | Generate | 43 | 32 | 66 | 133 ms | 139 ms |
| Desktop | 1× | Edit | 79 | 12 | 30 | 33 ms | 172 ms |
| Desktop | 1× | Vision | 103 | 4 | 6 | 17 ms | 62 ms |
| Desktop | 4× | Extend | 30 | 21 | 79 | 300 ms | 375 ms |
| Desktop | 4× | Generate | 28 | 16 | 92 | 233 ms | 816 ms |
| Desktop | 4× | Edit | 64 | 6 | 47 | 50 ms | 413 ms |
| Desktop | 4× | Vision | 71 | 8 | 38 | 50 ms | 379 ms |
| Phone | 1× | Extend | 101 | 4 | 8 | 17 ms | 68 ms |
| Phone | 1× | Generate | 99 | 5 | 12 | 33 ms | 135 ms |
| Phone | 1× | Edit | 105 | 2 | 4 | 17 ms | 71 ms |
| Phone | 1× | Vision | 105 | 2 | 4 | 17 ms | 0 ms |
| Phone | 4× | Extend | 49 | 10 | 63 | 83 ms | 456 ms |
| Phone | 4× | Generate | 104 | 1 | 32 | 17 ms | 565 ms |
| Phone | 4× | Edit | 101 | 4 | 30 | 17 ms | 455 ms |
| Phone | 4× | Vision | 86 | 5 | 23 | 33 ms | 284 ms |

The interval columns cover the scroll. The longest main-thread task covers the scroll plus 19.2 s in Extend, 16.1 s in Generate, 28.2 s in Edit or 2.1 s in Vision. These samples include editor updates, code loading and first paints.

**The desktop scroll into Extend and Generate is the clearest remaining performance issue.** In this software renderer the 95th percentile frame intervals there were 100 ms and 133 ms at normal CPU speed. In the 390-pixel layout they were 17 ms and 33 ms. The longest single task was 816 ms during the visit to Generate with 4× CPU throttling. Controlled-clock films cannot measure this behavior. The repeated trials under [Moving the live editor](#moving-the-live-editor) isolate the effect of preparing the panels for animation.

## Drawing the sky once per position

The renderer used to test the same cloud shapes when hiding stars, checking overlaps and painting the two cloud layers. It now stores one bit for each of the 20 clouds at each sky pixel. The next layer can use the same outlines, and a star can twinkle without drawing any of them again. A small margin retains the shading of a cloud that extends past the screen. The moon reuses the color for each of its features.

The tradeoff is one larger grid per renderer. For the 248 × 158 grid in the desktop test, the cloud mask grows from 38 KiB to 157 KiB including padding. Changing width or height replaces the grid, even if the area stays the same. Disposing of the site releases it.

The tester compared the original renderer at `58ff05d36` with the candidate before timing. A reviewer also found a case outside the original test set. Replacing `Math.hypot` with a square root rounded a sample onto the edge of a 185-pixel sun. This shifted the alpha of 3,582 cloud pixels by one. The final version shares the original coverage calculation. It matched every byte in 5,400 separate comparisons (739,567,680 bytes), including the exact-radius case, and the 720 layers checked in the browsers.

Each time below is the median cost of drawing one frame in eight matched rounds. Each browser first ran an untimed warmup. The order alternated. A full redraw paints four layers at 24 positions, twice. A twinkle updates the stars alone for 240 frames under a fixed sky.

| Browser | Grid modeled on | Four layers before | Four layers after | Stars before | Stars after |
| --- | --- | ---: | ---: | ---: | ---: |
| Chromium | 1440 × 900 | 4.144 ms | 0.781 ms | 1.251 ms | 0.022 ms |
| Chromium | 390 × 844 | 5.279 ms | 0.757 ms | 1.840 ms | 0.007 ms |
| WebKit | 1440 × 900 | 5.198 ms | 0.854 ms | 1.925 ms | 0.071 ms |
| WebKit | 390 × 844 | 8.448 ms | 0.948 ms | 2.310 ms | 0.023 ms |
| Firefox | 1440 × 900 | 5.344 ms | 0.927 ms | 1.888 ms | 0.025 ms |
| Firefox | 390 × 844 | 7.229 ms | 0.906 ms | 2.310 ms | 0.008 ms |

These numbers cover the rasterizer alone. The real phone layout changes the sky at chapter boundaries. The full redraw benchmark deliberately makes it paint all 24 positions so that the two sizes can be compared on the same work.

### When the whole page moves

I compared production builds in 32 fresh Chromium visits, with eight pairs per viewport and the order reversed each round. Each visit scrolled to four chapters in turn. Each movement took 1.8 seconds and the full observation window per chapter was 3.46 seconds. Both versions ran with the real editor, the sky clock set to 15:10 UTC and graphics rendered in software.

The comparison starts at `58ff05d36` and ends at the build that shares the sky calculations, keeps the Edit layout observer through the Vision fade and measures the music row before setting its background. The subsequent guard for a jump during rotation and the optional sky visibility flags were outside this experiment.

| Viewport | Measurement | Before | After | Median paired change |
| --- | --- | ---: | ---: | ---: |
| Desktop | Sky worker round trip | 5.75 ms | 3.17 ms | −2.67 ms |
| Desktop | 95th percentile frame interval while scrolling | 50.10 ms | 66.65 ms | −0.10 ms |
| Desktop | Longest frame interval during arrival | 108.35 ms | 116.60 ms | +8.20 ms |
| Desktop | Style and layout | 123.45 ms | 134.80 ms | −0.55 ms |
| Phone | Sky worker round trip | 35.00 ms | 25.05 ms | −5.75 ms |
| Phone | 95th percentile frame interval while scrolling | 16.80 ms | 16.80 ms | 0.00 ms |
| Phone | Longest frame interval during arrival | 83.30 ms | 66.70 ms | −16.60 ms |
| Phone | Style and layout | 124.70 ms | 114.40 ms | −4.80 ms |

Each column summarizes 32 chapter observations per viewport and build. The last column pairs the same chapter in the same round before taking the median. That can differ from subtracting the first two columns. The worker number includes the wait for the UI thread to handle a reply. This matters on the phone, where sky updates coincide with chapter changes.

The sky work got faster in both layouts. The longest gap fell by about one display interval on phones. Desktop results were mixed. The longest interval grew by 8.20 ms overall even though the median for Edit fell from 133 to 100 ms. This machine cannot establish smooth playback on a visitor’s graphics hardware.

## Moving the live editor

I measured eight pairs of desktop visits at 1440 × 900. Each visit scrolled to four chapters. The builds used the same JavaScript source. The previous CSS at `fe8d24bd0` prepared the surfaces for transforms in Extend. The new CSS tells the browser which surfaces are about to move and fade. The hint is limited to the desktop stack and the transitions into Generate and Edit. It clears when these two scenes settle. Visitors using reduced motion skip it.

| Chapter | Intervals in 1.8 s | Pauses over 50 ms | Main thread in ms | Longest pause in ms |
| --- | ---: | ---: | ---: | ---: |
| Extend | 53.5 → 55 | 8.5 → 6 | 697 → 649 | 108 → 133 |
| Generate | 50.5 → 56 | 9 → 4.5 | 1,221 → 659 | 125 → 117 |
| Edit | 79.5 → 90.5 | 8 → 2 | 1,013 → 491 | 92 → 83 |
| Vision | 105 → 103 | 0 → 0 | 360 → 383 | 42 → 42 |

Each cell gives the median of eight runs per build. The intervals count animation callbacks during scrolling. The remaining columns cover the full 3.46-second observation window. The order alternated every round. The browser used software graphics. These numbers cannot predict hardware frame rates.

The three editor moves had fewer pauses over 50 ms in 20 of the 24 pairs. The median fell from 8.5 to 4. Allowing an extra half millisecond for rounding changed the medians to 8 and 3. The first move is still uneven. The longest pause in Extend grew by 25 ms at the median. Vision, where the editor is fading away, saw little change.

I also tried leaving the panels prepared after arrival. Chromium then kept seven more drawing layers in both Generate and Edit. Releasing them restored the original counts of 36 and 41. A separate still-image check applied the hints to six settled views for each of App and Agent. All twelve matched the unmodified page. The review kit includes the 64 observations in `measurements/panels.csv`.

## Starting the 3D view

The first WebGL draw took several hundred milliseconds on the page even when scrolling had stopped. I kept the textured shots, fine lines and antialiasing. The new renderer can draw the scene in a dedicated worker. See [the implementation](implementation.md#the-3d-panel) for the other rendering paths.

I compared the versions directly in Chromium with software graphics. Each pair used the same 1.8-second scroll into Extend. Four rounds per screen alternated the order of the builds. I measured from 2.1 to just under 5.1 seconds after scrolling began. All 16 first draws fell in that window. The table shows medians in milliseconds. Each change pairs the two builds within a round.

| Screen | Measurement | On the page | Worker | Paired change |
| --- | --- | ---: | ---: | ---: |
| 1440 × 900 | First frame ready, from the start of the scroll | 3,145.5 | 3,159.5 | +44.5 |
| 1440 × 900 | Longest browser main-thread task | 362.5 | 0 | −342.5 |
| 1440 × 900 | Longest gap between frame callbacks | 366.5 | 283 | −108.5 |
| 390 × 844 | First frame ready, from the start of the scroll | 3,288.5 | 3,164 | −119.5 |
| 390 × 844 | Longest browser main-thread task | 368 | 0 | −368 |
| 390 × 844 | Longest gap between frame callbacks | 375 | 58.5 | −308.5 |

Zero means the browser reported no task lasting 50 ms or more. This happened in seven of the eight worker runs. The eighth included a 96 ms task. The longest frame gap fell in all eight pairs. The median across the eight initial runs was 375 ms. With the worker it was 216.5 ms. The desktop still showed substantial pauses and its first frame sometimes arrived later. The illustration stays visible while the scene starts.

For the worker path, Chromium fetched 704 compressed bytes for the capability check and 131,419 for the scene. The page renderer alone used 131,137 compressed bytes. These are response bodies. The performance script looks at both the page and the worker’s resource entries so the dynamic import inside the worker is visible.

## Synchronizing the palette and panels

A trace showed that the browser could repaint the old editor with a new palette, move the panels and then restyle their contents when the text color changed. The chapter controller now commits the palette and the active chapter together. Only the story and its labels animate the change in text color. The editor keeps its own panel colors.

For this comparison I used two production builds of the journey, before and after the timing fix. The clock read 15:10 UTC on 24 December 2026 so that Generate crossed dusk. A fresh desktop page entered Extend, waited three seconds and scrolled to Generate over a nominal 1.8 seconds. Six pairs ran at each CPU setting. Each successive pair reversed the order of the builds.

| CPU | Timing | Palette lead | Style work | Main thread | Median longest gap | Median p95 gap |
| --- | --- | --- | --- | --- | --- | --- |
| 1× | Before | 145 ms | 210 ms | 805.5 ms | 166.5 ms | 75 ms |
| 1× | After | 0 ms | 144 ms | 667.5 ms | 108.5 ms | 58.5 ms |
| 4× | Before | 760 ms | 715.5 ms | 1716.5 ms | 500 ms | 75 ms |
| 4× | After | 0 ms | 412 ms | 1482 ms | 408.5 ms | 133 ms |

Palette lead measures the time between the first observed change of theme and the first observed change of chapter in the document. These two changes arrived together on all 12 revised runs. That observation does not measure screen latency. The other columns show the medians of the browser’s style calculation time, total main-thread work and animation frame gaps during the move.

At normal speed the median longest gap fell from 166.5 to 108.5 ms. At 4× the longest gap also improved, though the median 95th percentile got worse. These are short samples with few frames, and slow frames remain visible under load. A separate browser test checks the first frame with the new theme in both directions and samples text contrast throughout.

## Sky, media and memory

The sky renderer keeps one job in flight and the latest destination. UI time below covers publishing the layers. Worker time is the round trip, including scheduling, and is separate. Desktop advances through the sky as the visitor scrolls. A phone advances once per chapter. The worker handles both sizes when available. Sky frequency counts the paints during just the scripted movement. Timing percentiles use the longer scroll and demo window.

| Viewport | CPU | Arrival | Sky paints/s | UI p95 | Worker p95 | JS heap peak | Video / 3D |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Desktop | 1× | Extend | 2.3 | 2.2 ms | 9.4 ms | 30.6 MiB | 0 / 1 |
| Desktop | 1× | Generate | 3.0 | 0.6 ms | 18.8 ms | 29.2 MiB | 1 / 1 |
| Desktop | 1× | Edit | 2.7 | 0.5 ms | 5.1 ms | 30.8 MiB | 1 / 0 |
| Desktop | 1× | Vision | 6.4 | 0.7 ms | 8.7 ms | 28.5 MiB | 0 / 0 |
| Desktop | 4× | Extend | 2.2 | 3.8 ms | 55.3 ms | 31.7 MiB | 0 / 1 |
| Desktop | 4× | Generate | 2.5 | 2.8 ms | 113.0 ms | 39.1 MiB | 1 / 1 |
| Desktop | 4× | Edit | 2.6 | 2.2 ms | 27.4 ms | 34.1 MiB | 1 / 0 |
| Desktop | 4× | Vision | 5.9 | 4.1 ms | 79.0 ms | 29.0 MiB | 0 / 0 |
| Phone | 1× | Extend | 0.0 | 0.3 ms | 24.2 ms | 31.2 MiB | 0 / 1 |
| Phone | 1× | Generate | 0.1 | 0.2 ms | 62.4 ms | 27.8 MiB | 1 / 1 |
| Phone | 1× | Edit | 0.0 | 0.2 ms | 181.9 ms | 27.1 MiB | 1 / 0 |
| Phone | 1× | Vision | 0.5 | 3.4 ms | 13.4 ms | 28.5 MiB | 0 / 0 |
| Phone | 4× | Extend | 0.0 | 0.8 ms | 209.0 ms | 30.8 MiB | 0 / 1 |
| Phone | 4× | Generate | 0.1 | 1.1 ms | 38.0 ms | 31.9 MiB | 1 / 1 |
| Phone | 4× | Edit | 0.1 | 0.8 ms | 208.2 ms | 30.7 MiB | 1 / 0 |
| Phone | 4× | Vision | 0.5 | 6.2 ms | 7.7 ms | 26.8 MiB | 0 / 0 |

Video counts refer to playing video elements. The 3D count is the number of canvases in the illustrative stage. Counts and heap samples are taken every 350 ms. Adjacent chapters share a transition window, so a row may include the outgoing scene. JS heap excludes video decoder memory and graphics allocations.

## Loading and resting

These observations use normal CPU speed. Transfer is the sum of Resource Timing transferSize, including headers when reported. The encoded column counts response bodies, including bodies returned from cache. The idle sample starts after the primary demonstration and runs for 20 additional seconds. Main-thread work is the change in the Chromium TaskDuration counter. It includes the timing probes and other browser work during that interval.

| Viewport | Arrival | Encoded | Transfer | Idle transfer | Idle main thread | Idle tasks ≥50 ms | Idle video |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Desktop | Extend | 133,877 B | 135,677 B | 0 B | 1,701 ms | 3 | 0 |
| Desktop | Generate | 1,780,467 B | 1,784,967 B | 0 B | 441 ms | 0 | 1 |
| Desktop | Edit | 616 B | 684 B | 0 B | 536 ms | 1 | 0 |
| Desktop | Vision | 0 B | 0 B | — | — | — | — |
| Phone | Extend | 133,877 B | 135,677 B | 0 B | 1,176 ms | 2 | 0 |
| Phone | Generate | 1,780,467 B | 1,784,967 B | 0 B | 181 ms | 0 | 1 |
| Phone | Edit | 616 B | 684 B | 0 B | 297 ms | 0 | 0 |
| Phone | Vision | 0 B | 0 B | — | — | — | — |

Playback never exceeded one active lake clip. The soundtrack had zero requests in the scroll and idle runs. Separate browser tests confirmed that a playback gesture loads it, leaving the chapter stops it, and a new gesture recovers from a temporary error.

## Repeated playback

Resource Timing suggested the phone had downloaded the same lake shots again. I put a local HTTP server between each browser and the preview to count what actually crossed the connection. Each run used a fresh 390 × 844 phone context at 1× scale. It started on the hero, visited Extend, then stayed in Generate for 100 seconds. The table counts only the five lake movies, including revalidation requests. Body bytes exclude HTTP headers.

| Browser | Previous requests | Previous bodies | Final requests | Final bodies |
| --- | --- | --- | --- | --- |
| WebKit | 37 | 10,589,664 B | 5 | 1,442,937 B |
| Chromium | 16 | 1,442,937 B | 5 | 1,442,937 B |

Chromium had been revalidating the clips. The server returned 304 with no body. WebKit had been fetching whole movies, even with immutable cache headers in a separate trial. Keeping a temporary copy of each movie reduced WebKit's video transfer by **86%** during this test. Each file now loads the first time its shot is shown. Leaving the chapter stopped playback and released all five temporary URLs in both browsers. The five silent MP4 files total 1,442,937 bytes.

This favors repeat playback at the cost of waiting for a complete file before the first frame. A still remains visible while the file arrives. Both engines were tested with a stalled first request, an 800 ms delay on the next one, a pause of more than eight seconds and a simulated tab visibility change. The stalled request was canceled on exit, the delayed movie stayed still until resumed and the same frame survived the pause.

## Returning to the original project

I kept one Chromium tab open for 19 full tours at 1440 × 900. On each pass I opened the 3D view, played a lake clip, waited for all five sources and started the score at 19 seconds. I went to the finale, visited Vision on even trips and returned to the original editor. I repeated the test with the fix, then ran nine trips at 390 × 844.

Earlier, the playhead, retime and drag handlers kept older timeline revisions alive. Cutting only the link from the playhead left a second path through the controls for scrolling. The read-only view now skips the retime snapshot. The editor’s permission check has its own function scope so drag and overlay handlers can keep using it without retaining other handlers from an earlier edit.

| Desktop after two collections | Trip 3 | Trip 7 | Trip 13 | Trip 19 |
| --- | ---: | ---: | ---: | ---: |
| JavaScript closures before | 87,127 | 88,783 | 91,267 | 93,751 |
| JavaScript closures after | 86,306 | 86,306 | 86,306 | 86,306 |
| Map objects before | 1,102 | 1,134 | 1,182 | 1,230 |
| Map objects after | 1,086 | 1,086 | 1,086 | 1,086 |
| Heap before in MiB | 21.96 | 23.59 | 24.94 | 26.97 |
| Heap after in MiB | 21.89 | 23.04 | 23.77 | 24.98 |

The earlier count grew by 414 closures per trip. In the revised build the counts held steady, including ten large strings matching the sample’s timeline data. I grouped the pairs of `signature` and `stableSignature` by the object that held them. That gave five objects at each checkpoint. Four of the five changed between consecutive checkpoints. The heap still grew by 3.09 MiB. Over the same interval, entries Chromium classifies as code grew from 10.26 to 13.16 MiB. These are measurements of one tab with explicit garbage collection. They do not measure total process or graphics memory.

On the phone, closures went from 83,897 at trip three to 83,893 at trip nine. There were 1,066 Map objects and ten timeline strings at every checkpoint. The desktop and phone returned to one editor with the original three clips on all 28 trips. The browser released all 23 temporary URLs on desktop and all 13 on the phone. The 3D worker had closed, the lake previews were gone and the score was silent. The review kit includes the 47 before and after rows in `measurements/returns.csv`.

## WebKit at phone resolution

A separate stress check used Linux WebKit at 390 × 664 CSS pixels and 3× device scale. The original hero never settled in a 60-second run. The updated build decoded the three shots. Drawing the page was slow on this software renderer. A full color transition can finish between two animation frames here. In a separate run with frame timing only, the first move from Generate to Edit supplied three frame callbacks in roughly three seconds. Removing the sky, video surfaces or backdrop blur individually did not resolve the slowdown. The phone timings in the Chromium tables above use a different rendering engine and pixel density.

The contrast test measures every available frame, with a 20-second limit per direction on the test runner. The transition on the page lasts 720 ms. A separate set of Chromium recordings checks the visual result at standard and short phone heights.

## Decisions and remaining checks

1. **Keep the hero responsive.** The browser supplies initial chapter measurements after layout. An early scroll or fragment can still measure immediately. Unrelated hero updates reuse the chapter controls. The timeline defers waveform construction until the first demonstration.
2. **Bound moving work.** Sky calculations moved to a worker on desktop and phone. The 3D camera waits for scrolling to stop and pauses while hidden. One SVG path per waveform now replaces hundreds of individual bars. The three beat markers remain separate.
3. **Avoid redundant downloads.** Reuse the measured waveform only when the audio hash matches. The player keeps the previous hero frame while the demonstration controls the editor. This removed three unnecessary audio requests seen in an early build.
4. **Before release, check a physical iPhone.** Inspect the dynamic toolbar, memory pressure, re-entry during playback and scroll smoothness. The Linux WebKit run verifies the browser engine in emulation. It cannot certify the device.
5. **Follow up on frame time.** Profile the first panel transition and the editor update at the first cut on hardware before changing the visual design. Slow frames remain measurable on this CPU. Use field data for loading decisions.

## Reproduce

The offline kit includes the 32 individual launches, 24 editor arrivals, 36 first-paint measurements, 16 chapter visits and 16 3D arrivals as CSV files. Running `python3 measurements/check.py` from the extracted kit recalculates the medians, including the paired differences. The check also covers the reading contrast, clip edges, edit history and the 60 offline comparisons.

Build the branch and the starting commit `c53bbbb7869a61ab17748fb1ad1aa4678dd47c5c`. Serve both outputs with Vite preview. In this run the branch was on port 5221 and the starting build was on 4174. Run the following in a quiet environment from the product repository.

```sh
PLAYWRIGHT_BASE_URL=http://127.0.0.1:5221 BASELINE_URL=http://127.0.0.1:4174 \
  node scripts/capture/journey-performance.mjs > h0/measurements.jsonl
```

Install the Playwright browser first or point `PLAYWRIGHT_CHROMIUM_EXECUTABLE` at a local Chromium executable. Create `h0/` if this is the first run. The optional `--quick` flag shortens the demo window and skips resting measurements. Run Lighthouse separately on `/home` with `--only-categories=performance --throttling-method=provided`, the screen dimensions above, and the desktop preset for the wide runs.
