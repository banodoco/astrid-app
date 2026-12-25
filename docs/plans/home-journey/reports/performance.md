# Homepage performance

The test machine ran Chromium 156 on Linux with four virtual CPUs and software graphics. These numbers describe a local production build in this environment. A real iPhone, a hardware GPU and a typical internet connection will give different results.

The new page painted its main content sooner in 11 of the 16 paired launches. The median paired advantage was 300 ms on desktop and 208 ms on phone. Total blocking time increased by 107 ms and 74 ms respectively, also by paired median. The browser could still be busy after the headline appeared.

Initial transfer grew by about 50 KB on both layouts. The five lake movies, 3D module and score stay out of that first load. The [3D startup measurements](#starting-the-3d-view) show how much work moved off the page when the reader reached Extend. The frame intervals below still warrant testing on a physical phone.

## Cold entry

Lighthouse 12.8.2 measured eight fresh browser launches per row. Each pair used the same viewport. Main went first in odd rounds and Journey in even rounds. Each cell gives the median followed by the full range in milliseconds. Blocking time is Lighthouse total blocking time. No CPU or network throttle was added to these loads. Desktop used 1440 × 900 at 1× device scale. The emulated phone used 390 × 844 at 2×.

| Profile | Build | Largest contentful paint | Total blocking time | JavaScript transfer |
| --- | --- | --- | --- | --- |
| Desktop | Main | 1,809 (1,510–1,929) | 1,350 (532–1,613) | 1,488,785 B |
| Desktop | Journey | 1,457 (1,050–2,333) | 1,493 (647–2,615) | 1,514,059 B |
| Phone | Main | 1,341 (887–1,930) | 1,080 (417–1,506) | 1,488,785 B |
| Phone | Journey | 1,318 (781–1,680) | 1,387 (335–1,635) | 1,514,059 B |

The change adds 25,274 bytes of initial script transfer (1.7%). This measure includes HTTP headers and the worker correction below. The production bundle budget passed. None of the 16 Journey loads requested a lake asset, the soundtrack or the separate 3D module. Cumulative layout shift stayed below 0.000001 on all 16 Journey launches. Lighthouse attributed the six nonzero readings to the small arrow below the desktop hero. The highest reading on the starting build was 0.00033, on the phone.

For the sky worker, Lighthouse counted only the 301 bytes of HTTP headers on all 16 loads. I requested the same script directly from the preview server with compression enabled. It returned 301 bytes of headers and a 4,615-byte gzip body. The body expanded to the identical 9,760-byte build output. Both transfer tables include those extra 4,615 bytes in the Journey rows.

The full opening also includes styles, the editor, fonts, stills and the original media requests. The following medians cover all requests recorded by Lighthouse for that launch and include the worker correction. The videos, comparisons and player for the separate review room are never part of a homepage load.

| Profile | Build | Requests | Style sheets | Images | Full transfer |
| --- | --- | --- | --- | --- | --- |
| Desktop | Main | 53 | 78,791 B | 453,684 B | 2,649,228 B |
| Desktop | Journey | 56 | 101,667 B | 455,320 B | 2,699,013 B |
| Phone | Main | 53 | 78,791 B | 453,684 B | 2,649,227 B |
| Phone | Journey | 56 | 101,667 B | 455,320 B | 2,699,013 B |

Median transfer increased by 1.9% in both layouts. Styles account for 22,876 of the extra bytes.

These differences compare each new load with the neighboring load of the original site. A positive value means the new build took longer. These are medians of the eight paired differences. The table above summarizes each build on its own.

| Profile | Paired difference in paint | Paired difference in blocking time |
| --- | --- | --- |
| Desktop | -300 ms (-856 to +515) | +107 ms (-965 to +1366) |
| Phone | -208 ms (-412 to +201) | +74 ms (-322 to +760) |

The virtual machine varied in speed. The Lighthouse benchmark index spanned 874–2,016. During these 32 launches Linux attributed 14–25% of CPU time to the host running other work, measured from the change in the steal field of `/proc/stat`. All 32 loads are included. Treat small time differences as inconclusive.

I also checked where the browser spent its time. In the main-thread breakdown, script evaluation took less time in 15 pairs. Style and layout took more time in 13 pairs, with a paired increase of 190 ms on desktop and 126 ms on phone. These categories cover the full trace. Blocking time only counts the part of each long task past 50 ms during the measurement window. Reducing the total time spent in scripts can still leave longer interruptions.

<details>
<summary>See all 16 pairs in milliseconds</summary>

| Profile | Round | First | Main paint | Journey paint | Main blocking | Journey blocking |
| --- | --- | --- | --- | --- | --- | --- |
| Desktop | 1 | Main | 1878 | 2333 | 1520 | 2615 |
| Desktop | 2 | Journey | 1648 | 2163 | 1521 | 1584 |
| Desktop | 3 | Main | 1801 | 1426 | 1167 | 1233 |
| Desktop | 4 | Journey | 1929 | 1405 | 1203 | 1834 |
| Desktop | 5 | Main | 1693 | 1156 | 1498 | 1402 |
| Desktop | 6 | Journey | 1906 | 1050 | 1613 | 647 |
| Desktop | 7 | Main | 1817 | 1592 | 1123 | 1270 |
| Desktop | 8 | Journey | 1510 | 1489 | 532 | 1898 |
| Phone | 1 | Main | 1930 | 1680 | 1506 | 1391 |
| Phone | 2 | Journey | 1312 | 1442 | 1217 | 1245 |
| Phone | 3 | Main | 1331 | 1532 | 1044 | 1424 |
| Phone | 4 | Journey | 1712 | 1387 | 1117 | 1531 |
| Phone | 5 | Main | 947 | 781 | 657 | 335 |
| Phone | 6 | Journey | 1661 | 1249 | 875 | 1635 |
| Phone | 7 | Main | 887 | 1061 | 417 | 434 |
| Phone | 8 | Journey | 1352 | 1026 | 1262 | 1383 |

</details>

## What appears first

The first sky frame is transparent. The earlier journey build still drew the moon’s surface for that frame. The first scroll position check could also force the browser to lay out the document before it had painted the title.

The new build waits until the first animation frame to check a normal arrival at the top. It measures immediately for a deep link or a known return position. It clears an empty sky without calculating its texture. A single worker now draws the moving sky from the beginning of Home through the last chapter, with a fallback if the worker fails.

I compared the original site, the earlier journey build and the updated build in 36 fresh Chromium contexts. Six rounds at each size rotated which build loaded first. The clock read 20:30 UTC on 20 October 2026. The table shows medians in milliseconds. The last column pairs the two journey builds within each round. The Lighthouse runs above use separate browser launches and compare against the original site.

| Screen | Milestone | Main | Earlier journey | Updated journey | Paired change from earlier journey |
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
| Desktop | 1× | Extend | 39 | 34 | 71 | 133 ms | 134 ms |
| Desktop | 1× | Generate | 22 | 17 | 95 | 283 ms | 183 ms |
| Desktop | 1× | Edit | 34 | 26 | 76 | 217 ms | 261 ms |
| Desktop | 1× | Vision | 76 | 16 | 33 | 50 ms | 142 ms |
| Desktop | 4× | Extend | 10 | 8 | 99 | 783 ms | 541 ms |
| Desktop | 4× | Generate | 18 | 16 | 93 | 833 ms | 847 ms |
| Desktop | 4× | Edit | 28 | 22 | 122 | 700 ms | 759 ms |
| Desktop | 4× | Vision | 36 | 24 | 76 | 150 ms | 633 ms |
| Phone | 1× | Extend | 57 | 25 | 53 | 117 ms | 122 ms |
| Phone | 1× | Generate | 63 | 17 | 46 | 67 ms | 134 ms |
| Phone | 1× | Edit | 77 | 17 | 32 | 50 ms | 115 ms |
| Phone | 1× | Vision | 105 | 2 | 4 | 17 ms | 68 ms |
| Phone | 4× | Extend | 19 | 14 | 90 | 850 ms | 596 ms |
| Phone | 4× | Generate | 36 | 19 | 74 | 217 ms | 584 ms |
| Phone | 4× | Edit | 57 | 6 | 58 | 150 ms | 862 ms |
| Phone | 4× | Vision | 47 | 4 | 64 | 33 ms | 780 ms |

The interval columns cover the scroll. The longest main-thread task covers the scroll plus 19.2 s in Extend, 16.1 s in Generate, 28.2 s in Edit or 2.1 s in Vision. These samples include editor updates, code loading and first paints. The transitions still miss frames in the software renderer, especially with CPU throttling.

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
| Desktop | 1× | Extend | 2.7 | 1.1 ms | 9.6 ms | 34.6 MiB | 0 / 1 |
| Desktop | 1× | Generate | 6.1 | 2.2 ms | 136.1 ms | 30.1 MiB | 1 / 1 |
| Desktop | 1× | Edit | 7.0 | 2.7 ms | 28.2 ms | 34.2 MiB | 1 / 0 |
| Desktop | 1× | Vision | 10.0 | 0.9 ms | 43.9 ms | 32.1 MiB | 0 / 0 |
| Desktop | 4× | Extend | 1.3 | 12.1 ms | 139 ms | 33.3 MiB | 0 / 1 |
| Desktop | 4× | Generate | 5.6 | 8.6 ms | 380.6 ms | 38.9 MiB | 1 / 1 |
| Desktop | 4× | Edit | 5.3 | 11.8 ms | 89.4 ms | 37.1 MiB | 1 / 0 |
| Desktop | 4× | Vision | 7.4 | 16.3 ms | 630.1 ms | 35.1 MiB | 0 / 0 |
| Phone | 1× | Extend | 0.5 | 0.2 ms | 60.9 ms | 31.7 MiB | 0 / 1 |
| Phone | 1× | Generate | 0.5 | 2.4 ms | 116.3 ms | 29.2 MiB | 1 / 1 |
| Phone | 1× | Edit | 0.5 | 0.2 ms | 123.5 ms | 28.5 MiB | 1 / 0 |
| Phone | 1× | Vision | 0.6 | 0.1 ms | 16.4 ms | 29.2 MiB | 0 / 0 |
| Phone | 4× | Extend | 0.5 | 0.1 ms | 337.6 ms | 31.6 MiB | 0 / 1 |
| Phone | 4× | Generate | 0.5 | 0.2 ms | 74.9 ms | 32.9 MiB | 1 / 1 |
| Phone | 4× | Edit | 0.5 | 0.9 ms | 81.3 ms | 34.1 MiB | 1 / 0 |
| Phone | 4× | Vision | 0.0 | 0.1 ms | 131 ms | 27.8 MiB | 0 / 0 |

Video counts refer to playing video elements. The 3D count is the number of canvases in the illustrative stage. Counts and heap samples are taken every 350 ms. Adjacent chapters share a transition window, so a row may include the outgoing scene. JS heap excludes video decoder memory and graphics allocations.

## Loading and resting

These observations use normal CPU speed. Transfer is the sum of Resource Timing transferSize, including headers when reported. The encoded column counts response bodies, including bodies returned from cache. The idle sample starts after the primary demonstration and runs for 20 additional seconds. Main-thread work is the change in the Chromium TaskDuration counter. It includes the timing probes and other browser work during that interval.

| Viewport | Arrival | Encoded | Transfer | Idle transfer | Idle main thread | Idle tasks ≥50 ms | Idle video |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Desktop | Extend | 133,877 B | 135,677 B | 0 B | 1,497 ms | 1 | 0 |
| Desktop | Generate | 1,780,467 B | 1,784,967 B | 0 B | 406 ms | 0 | 1 |
| Desktop | Edit | 616 B | 684 B | 0 B | 789 ms | 2 | 0 |
| Desktop | Vision | 0 B | 0 B | — | — | — | — |
| Phone | Extend | 133,877 B | 135,677 B | 0 B | 938 ms | 0 | 0 |
| Phone | Generate | 1,780,467 B | 1,784,967 B | 0 B | 200 ms | 0 | 1 |
| Phone | Edit | 616 B | 684 B | 0 B | 467 ms | 2 | 0 |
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

The offline kit includes the 32 individual launches, the 36 first-paint measurements and all 16 3D arrivals as CSV files. Running `python3 measurements/check.py` from the extracted kit recalculates the medians, including the paired differences. The check also covers the reading contrast and clip-edge samples.

Build the branch and the starting commit `c53bbbb7869a61ab17748fb1ad1aa4678dd47c5c`. Serve both outputs with Vite preview. In this run the branch was on port 3000 and the starting build was on 4174. Run the following in a quiet environment from the product repository.

```sh
PLAYWRIGHT_BASE_URL=http://localhost:3000 BASELINE_URL=http://localhost:4174 \
  node scripts/capture/journey-performance.mjs > h0/measurements.jsonl
```

Install the Playwright browser first or point `PLAYWRIGHT_CHROMIUM_EXECUTABLE` at a local Chromium executable. Create `h0/` if this is the first run. The optional `--quick` flag shortens the demo window and skips resting measurements. Run Lighthouse separately on `/home` with `--only-categories=performance --throttling-method=provided`, the screen dimensions above, and the desktop preset for the wide runs.
