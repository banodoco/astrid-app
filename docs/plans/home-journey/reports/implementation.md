# Astrid homepage implementation

The work is on `feat/home-journey` in `banodoco/astrid-app`. It extends the existing public homepage at `/home` and keeps the App / Agent switch, download actions and Vision route. The project brief came from `banodoco/astrid-dev/plans/21-astrid-website`. See [the design review](design-review.md) for the challenges from the 30 initial Astra reviewers and the 30 new Astra Max reviewers.

![The original editor separates into five layers while the panel displays the three cuts in space.](frames/desktop-structure.jpg)

The desktop walkthrough starts with App at night. The phone walkthrough starts with Agent by day. Both use the same project. These frames come from the production build with the clock set to 20:30 UTC and 10:30 UTC on 20 October 2026.

The walkthroughs use real Chromium frames from the production build. I matched the browser timestamps to the on-screen actions, then encoded the films at 30 frames per second. The 1440 × 900 desktop recording lasts 72.63 seconds. The phone renders the 390 × 844 layout at 520 × 1126 and lasts 75.67 seconds. The 30 fps files can contain repeated frames when the page is still or the software renderer is slow. The separate performance report measures the page directly. Both walkthroughs start at the top of Home with a fixed screen size. They predate the final changes to phone rotation, chapter links, startup and the 3D rendering path. Use the private preview or the offline website to try the latest build.

The accompanying review room places those two recordings side by side. Start with **All 60** for a tour by reviewer, or select a chapter and use **This scene** to compare the critiques of a particular moment. The phone has more room to scroll through the local and cloud readouts. At that point the desktop recording holds its frame until the edit can begin on both screens. Both recordings are silent. Listen to the score in the Edit transcript on the live site.

Choose **5 close-ups** to compare a concept review with a review of the build. Each pairing follows one detail across the recordings. The second follows the beat markers from the tool on the phone to the exact cuts on desktop. **See review** opens the corresponding moment and critique.

The fifth close-up also opens **Compare the sky at dawn**. Drag the divider over “deep tools” or choose Before and After. Concept notes 07 and 28 and build note 09 offer the same comparison. The online version has a direct link at `/review/#dawn`. See [Reading at dawn](#reading-at-dawn) for the measurements.

The review room is a separate preview and an offline HTML file. The homepage build ships neither the review player nor the recordings. The review kit also includes the player source and timings. Its builder takes the 60 notes directly from the two tables in the design review. It reproduced both players byte for byte.

Chromium, WebKit and Firefox each opened both review players. All 60 notes matched the ledger. The ten close-up links selected the right recording and frame on a narrow screen. The five comparisons were checked at five window sizes, including 320 × 568. The Beat-sync comparison locates the mink over the first cut at 51.32 seconds in the desktop recording. The sky comparison passed mouse, touch and keyboard checks at six sizes. The three notes that open it retain their place when it closes.

The offline copy embeds the same ten close-ups, two dawn images and two recordings. WebKit and Firefox opened it directly from disk. This environment blocks local file URLs in Chromium, so I served the single file on a loopback address and checked that it fetched nothing else. The recordings contain 4,449 frames in total. I checked for blank frames in both and compared both files byte for byte with their embedded copies. Three further runs of 40 rapid jumps each checked that the last selected moment stayed on screen.

A discrete note selection now seeks immediately. Only dragging the time control waits for the next display frame. In a separate stress check, the two hosted players in Chromium and WebKit and the local file in WebKit each handled 40 consecutive jumps between the phone and desktop views. All 120 landed within 90 ms of the intended cue with playback paused and focus on the next review button.

| Moment | Desktop | Phone |
| --- | --- | --- |
| Follow the three original shots through the new view | [The live editor](frames/desktop-structure.jpg) | [Stack and view](frames/phone-structure.jpg) |
| Check that the five lake shots land on their own row | [The source row](frames/desktop-lakes.jpg) | [The two machines](frames/phone-readouts.jpg) |
| Compare the cursor with the last two history entries | [The retime](frames/desktop-retime.jpg) | [The retime](frames/phone-retime.jpg) |
| Find the mink under the opposite sky | [Day](frames/desktop-vision.jpg) | [Night](frames/phone-vision.jpg) |

## How to review

1. Open `/home` with your usual motion preference. Play the original project, switch to Agent and scroll normally. At the first chapter the four editor surfaces separate and the Runtime layer comes into view. Select one of the three tabs to hold it. Replay starts the sequence again.
2. At [Generate](#generate), let the five stills reframe and land in the editor. Each remains on the source row. The three Light study clips above them are the material being edited.
3. At [Edit](#edit), follow the cursor and the mink. Pause at a cut. Open Transcript and use the 7 s, 19 s and 27 s buttons to hear the two internal cuts and the final accent. The following retime deliberately moves the final transition.
4. Open Vision from the final frame and use Back. Scroll up to compare each finished chapter and return to the original project. The links `/home#extend`, `/home#generate`, `/home#edit` and `/home#vision` also work directly. Add `?experience=agent` before the fragment to enter as Agent.
5. On a phone, the illustration pins above the copy. Readouts, controls and transcripts stay in the document flow. With reduced motion, each chapter shows its final frame immediately. Choose “Show the steps” for a slideshow you can pause.

## Source and changes since planning

The source pin is `c53bbbb7869a61ab17748fb1ad1aa4678dd47c5c`, fetched from `origin/main`. The table refers to that commit, before the additions. The older references in the planning documents describe the handoff baseline.

| Starting file and lines | What changed or stayed true |
| --- | --- |
| `src/pages/Home/PublicAstridShell.tsx` 168, 726 and `PublicAstridShell.css` 174, 358–376, 454–494 | The grid, transform hierarchy and visual lifecycle already exist. The original grid itself pins in place. Its four surfaces stay mounted. The wide hero has a discreet exploration link in its spare lower margin. |
| `PublicAstridShell.css` 1527, 1598, 1733 and `PublicAstridSite.css` 14, 42, 103 | The narrow layout and the retained Home wrapper changed since planning. Release the document scroll lock on active Home. The original hero grid stays the named View Transition target. A short landscape layout scrolls past the natural hero height before the stage pins. |
| `PublicAstridMountedEditor.tsx` 115–150 and `PublicAstridEditorParts.tsx` 66, 88 | Keep one provider, one player, one inspector and one timeline. The public timeline already uses 52px rows. Fit its 28 seconds using the actual gutter and restore the hero zoom and horizontal position on exit. |
| `publicAstridExample.tsx` 143–147 | The immutable public example starts with persistence disabled and version 1. One session on the mounted editor serves independent, increasingly versioned snapshots from a fixed registry. Returning to old content publishes a fresh revision. |
| `src/tools/video-editor/hooks/usePollSync.ts` 400, 434, 487–488 and `useTimelineSave.ts` 123 | The original recovery gate could stay closed when a provider never performed draft recovery. Initialize it from the provider's persistence capability. Poll adoption still skips saves and undo history. This does not change the initial gate for persistent editors. |
| `settings/useEditorSettings.ts` 29 | The current settings adapter has an in-memory path. The planning note about an unguarded localStorage write is obsolete. |
| `src/pages/Home/publicAstridSkySession.ts` 33, 135–139, 432 | The session separates clock, raster, geometry, controls and parallax. Keep the existing date, moon phase and cloud anchor. The scroll arc ends at the opposite solar peak and respects manual overrides. The palette changes only at chapter boundaries. |

## Interaction and craft

The chapter controller reads cached boundaries in one animation frame. A flick goes directly to its destination. On a return, complete snapshots replace intermediate steps. The first demonstration starts after the editor is ready and the panels have settled. The active exchange stays legible at large text sizes, with the full conversation and edit history available in Transcript. The layout reserves a larger reading area for small devices and an additional scroll margin for landscape.

The brief had two different endings for the examples. The later direction in §10.1 asks for life at rest. In a first visit with motion enabled, the 3D view, Beat-sync and New model take 6.5 seconds each and repeat until the visitor chooses one. Keyboard focus also stops the rotation. Returning to the chapter shows the finished New model example. In the next two chapters, one movie plays at a time and the scripted cuts give way to a sequence of six changes to volume and transition length. Reduced motion keeps all three chapters still until the reader asks for the steps.

The stack uses transforms on the real panels. Its labels, waveform marks, human cursor and pixel character are in a flat overlay for legibility. The live Three view uses the three actual thumbnails and the same measured waveform as the timeline. It loads after scrolling settles. A matching SVG stays underneath until the first frame and serves as fallback for reduced motion, a failed import or a lost context.

The opening transition has two different starting points. In Agent the composer folds into the stack. In App the picture and inspector already sit in front. Both keep the three original shots visible. On the way back, the hero uses the positions where the panels landed instead of replaying the entrance. The outgoing illustration has a brief exit after its video or 3D camera has stopped. A rapid change of direction cancels that exit.

Selecting the active audience again used to take another snapshot of the entire screen. The invisible transition could intercept the next click. The switch now leaves the page alone if both the address and the visible audience already match. If an earlier change is in progress, a quick reversal still cancels it.

Slow-motion review exposed a reading problem between Generate and Edit. The background could lag several frames behind the text, making the dark heading almost disappear against a dark sky. The new transition moves the paper and the lettering on the same clock, skipping the middle tones where neither text color has enough contrast. A browser test samples the computed colors of the paper, heading and orange chapter label in each animation frame, going forward and back.

The palette could also reach the old editor before the new chapter arrived. At a chapter boundary the controller now applies both changes together. The color transition runs on the story and its labels, leaving the editor panels to manage their own colors. A test checks which chapter is visible in the first sampled frame with the new theme. In the [comparison of two production builds](performance.md#synchronizing-the-palette-and-panels), the median gap between the two document updates fell from 145 ms to zero at normal CPU speed. Slow frames still occur, especially under CPU throttling.

I recorded 16 round trips through the editor with native browser timing. Both audiences and both palettes ran at 320 × 693, 390 × 844, 1440 × 700 and 1440 × 900. Each went from the hero to Extend, Generate and Edit, then back through all three changes. Across 6,804 samples the four original panels and the first film clip stayed connected. The clip never restarted its entrance fade. The lowest computed contrast against the changing paper was about 10.4 to 1 for the heading and 5.71 to 1 for the orange label. An earlier run caught the orange label at 4.86 to 1. Both runs passed the 4.5 minimum. These are CSS measurements, separate from visual inspection of the rendered sky.

### The 3D panel

Opening Extend shows the first, middle and last shots over the score. The still illustration stays in place until the first frame of the rotating scene is ready. Both versions use the project's clip posters in order above a waveform measured from the score. The still is also the endpoint for reduced motion.

The first draw [could interrupt scrolling](performance.md#starting-the-3d-view). Where supported, a dedicated worker now draws into an offscreen canvas. It receives sizes and a play or pause signal. It keeps the camera and textures and releases them on exit. A pause or rotation while the scene loads still applies to its first frame.

Some browsers can hand a canvas to a worker but cannot create a WebGL 2 context there. A 704-byte compressed worker checks that specific surface before requesting Three.js. If it cannot draw, the page tries a fresh canvas. If neither surface works, the still remains legible and the page can skip the 3D library entirely.

I tried five paths on desktop and phone in each of three engines. Those 30 checks covered normal startup, a missing transfer API, a blocked worker, a failed worker request and reduced motion. Chromium drew in the worker. WebKit drew on the page. Headless Firefox had no WebGL 2 and showed the still. Each animated case loaded one copy of the scene. The paused images matched pixel for pixel.

The production build now emits module workers so the renderer can load on demand. I also compared the audio analysis worker to the original build using the same decoded Light study in each engine. All 18 output buffers per engine matched byte for byte, across mono and stereo inputs at 24, 30 and 60 frames per second. Each worker also honored cancellation.

### Reading at dawn

The chapter text changes color once, while the sky follows 48 positions along the scroll. At 06:30 UTC a bright cloud could cross a paragraph that had already turned white. The CSS colors of paper and text both looked correct. The lowest contrast against the rendered picture was just 1.33 to 1.

I compared the same places in the page at 06:30, 10:30, 17:45 and 20:30 UTC. A tighter text shadow improved the letters but left eight of 656 text regions below target. Dimming the clouds only at twilight left two. In the next comparison I included the positions on both sides of those misses. Adjusting the artwork to the sky on screen and the chapter’s ink passed all 840 regions without the extra shadows.

The sky now publishes its brightness along with the pixels when each frame is ready. This matters when an older frame is still on display during a fast scroll. The cloud and moon silhouettes remain visible on either background. Small labels take a deeper orange in daylight and a lighter one at night. The controls and hero keep their original colors.

Compare the same point in the scroll, 27 steps into the sky’s path, [before the change](frames/dawn-before.jpg) and [after the change](frames/dawn-after.jpg).

In the review room, the minimum under the letters in the paragraph rose from 1.36∶1 to 7.69∶1. Both images are lossless 400 × 320 details from the same part of a 1440 × 900 viewport. I took one screenshot with the letters visible, then a second with the text fill hidden. I sampled where the sum of absolute changes in the three color channels reached 90 or more. At each point I compared the intended text color with the background in the second image.

I repeated that check on the production build at the same four hours. The 96 normal-motion views in Chromium covered 840 regions of visible text. The 240 reduced-motion views in Chromium, WebKit and Firefox covered another 1,520 at five sizes. The lowest ratio measured for small type was 5.17 to 1. The lowest for large type was 7.23 to 1. These measurements cover selected text over the sky, including headings, descriptions, labels, controls and the caption below the edit.

The browser test removes the paragraph's ink for one screenshot, keeps its layout and compares the text color against every pixel of that rectangle. The test requires at least 4.5 to 1. This covers the page background, painted sky and shadows under that paragraph. It does not certify every possible hour, location or device.

### The first visit and the way back

The hero already had a way to soften the sky behind the title. Comparing the painted layers on first arrival and on return exposed a timing issue. The sky had tried to locate the heading before React attached its reference. On first entry the moon and clouds kept their full detail behind the text. On return they softened. In one 1440 × 900 Chromium sample that changed 2,898 of the 39,184 cells in the moon layer.

The hero copy now mounts before the sky registers its reading area. The drawing stays behind the text. Only changes in the copy need to update the reading area. Playing a clip in the editor no longer triggers those checks.

I saved the sun or moon layer and both cloud layers from the original return position. I compared the new first visit with those images at 20:30 on desktop App and 10:30 on phone Agent. I checked the worker, a browser refusing to create it and a failed download of its script. All 18 combinations in Chromium, WebKit and Firefox gave identical images. I excluded the twinkling stars from that comparison. The unit test holds their tick constant and compares all four layers.

With motion enabled, each browser kept the same worker while moving between Home and the chapters. After the mink’s full-day replay on desktop, after scrolling back on both screens and after turning on reduced motion, the same three layers matched again once the last update was visible. A timed WebKit screenshot caught one update in flight when returning to the top. I repeated the check after that update and sampled five times over the next 2.4 seconds. All five images matched. Turning on reduced motion retired the worker. There were no soundtrack requests or uncaught page errors.

### The sky after a resize

After resizing a wide window and returning to Extend, Linux WebKit sometimes drew a stretched film thumbnail behind the headline. Reading the sky canvas confirmed that its pixels differed from the ones the renderer had supplied. The film and the timeline could both be hidden and the error remained.

The sky consists of four small pixel grids. Both the main renderer and the worker now request software storage for those grids on first use. The change is confined to the sky. Across ten window sizes, the brightness check flagged 21 of 80 screenshots with the original settings and none of 80 with the new setting. A browser test also checks that the wide sky retains transparent pixels after the reader visits Vision, resizes and returns to the model tab.

### System colors and focus

A frame-by-frame check with system colors exposed a second transition inside the player. The outer controls were already hidden and inert. The inner bar inherited that visibility change and animated it, so its original play button could stay on top of the rearranged editor for a few frames. The bar now skips that transition outside the hero. An end-to-end test checks its visibility on the first frame of Extend and verifies that the controls still work on return.

When the browser replaces the orange fill in a high-contrast palette, an underline identifies the selected example. A separate ring shows keyboard focus. The decorative sky steps out of the way while the chapters are being read. The original hero keeps its sky control.

The hero keeps its original heading in the accessibility tree when the other controls are offscreen. Each chapter has a level-two heading. Keyboard users can move through the examples, step through an edit, visit the transcript and return to the hero. An empty sticky footer in the read-only editor used to cover part of the source row at tablet widths. The close-up hides that footer and uses actual 68px rows above 640px. The hero keeps its 52px rows.

### Playback compatibility

The public project has three verified silent videos. On a headless Firefox profile with no sound device, the browser suspended the audio clock and the player never advanced from frame zero. The public player now starts muted when every clip is a video with a matching hash in the silent file list. Unknown files, other projects and the visitor's mute and volume preferences keep their existing behavior. Tests cover each of those boundaries. The score still plays on request in the Edit transcript.

On Linux WebKit the decoder reported `unspecified` for the color primaries of the original H.264 frames. The version of Mediabunny bundled with the editor rejected this value after startup. The public provider now checks for that enum value and requests Remotion’s managed native preview path where applicable. This works even when first entering as Agent. A real media load or a presented frame is still required. The source files and their receipts are unchanged. The editor’s ordinary decoder and export paths retain their existing policy.

Chromium, WebKit and Firefox played through First light, Passing shapes and A quiet finish. I scrolled into Generate during the last shot, waited and returned. Chromium held frame 624, WebKit held frame 649 and Firefox held frame 619. In each browser the paused player returned to the frame it held while away. None requested the score. These checks cover browser engines on Linux. Physical iPhone Safari, including its dynamic toolbar and device memory limits, remains unverified.

A tablet test caught a difference of four frames after a fast return. The trace showed the playhead at frame 44 in Extend, in Edit and back at the hero. The decoder still showed frame 40 when the test recorded the pause. The test now measures the playhead against the 28-second music lane and the original eight-second opening, accounting for the change in zoom. It checks that the playhead stays at exactly the same frame and that the picture matches that frame in Extend and on return. This check passed in all eight production profiles, in five consecutive repeats of the original tablet test and in the full development run.

The original phone layout used a division of CSS percentages that Firefox did not support. The editor collapsed to a two-pixel border in both audiences at all ten sizes tested. The new calculation uses a unitless inset ratio and applies the percentage only at the end. At 390 × 844 the Firefox editor now measures about 506 pixels high. Before changing the short-screen layout, I compared the editor, primary panel, timeline and heading in the other two engines. The calculation change alone preserved every measured position and size in all 40 Chromium and WebKit comparisons.

That comparison also exposed a separate issue at 640 × 360. The film had just eight pixels of height in all three engines. It now has 114 pixels. The Agent conversation has 154 pixels. At 320 × 256, the same areas have 121 and 193 pixels respectively. When a phone is shorter than 520 pixels, visitors can now scroll through the full opening, reach the controls and switch audiences before the next chapter pins. Below 400 pixels of height, the installation result replaces the long log and the pictures take the space of the duplicate source labels. The transcript and the timeline stay available.

A wide, shallow desktop window had a related problem. At 1280 × 480 the pinned hero held the bottom half of the button below the screen. The source row, end of the edit and its caption also sat outside the window. The short desktop layout now fits the illustrated panels into the visible area and keeps the original hero at its natural height.

The first fix used a separate wrapper and switched it to sticky positioning when the demonstration began. Counting frames showed why that looked abrupt. At 844 × 390 in Chromium the entire grid jumped down 526 pixels on entry and up 503 on return. At 640 × 360 the jumps were 193 and 172 pixels. The replacement scrolls naturally up to the bottom of the hero, pins that edge and places the stage in the visible area. In a repeat of that Chromium check the grid moved zero pixels at both boundaries on both screens. The panels inside it still animate. This also removed the extra wrapper.

A fast reverse scroll can cover the entire distance from pinned to unpinned between two browser frames. To distinguish an actual jump from the scroll itself, I measured the grid against the document’s scroll position up to the pin and its fixed position thereafter. Across 12 trips into Extend and back in the three engines, all 2,386 measurements matched the expected position. Each trip kept the same editor. The sizes were 1280 × 480, 844 × 390, 640 × 360 and 320 × 256.

The phone uses a fixed layout scale even when motion is reduced. Without it, the panels could extend beyond the right edge. The landscape layout excludes the moving editor from scroll anchoring. This keeps WebKit from compensating for a newly pinned editor by scrolling the rest of the page away.

Rotation used to turn a paused edit into a different chapter. The controller now remembers the reader’s progress in the current chapter and maps it to the new layout. When only the height changes, it follows a chapter anchor only if the reader was already there. A moving address bar is otherwise free to scroll. Rotating during an edit also used to animate all the panels again. During a resize the panels now take their new positions immediately. A shrinking timeline fits its 28 seconds before the browser paints the row. This keeps the fifth source clip and the mink inside the panel. On returning to the hero the original zoom and scroll position are restored.

A second rotation check caught a timing issue. The illustration had measured its panels while the sticky grid still used the previous orientation’s origin. Turning from 844 × 390 back to 390 × 844 put 12.69 pixels of the timeline below the stage. Turning the other way could place the entire timeline above it. The controller now updates the pinned edge before the panels measure. It still waits for the viewport to settle before selecting a chapter.

The test now checks all four edges. Its two shortest landscape sizes also move the illustration without resizing any of its panels. A window resize listener handles that case. Ordinary panel resizes stay with the existing ResizeObserver so the clip boxes and their markers can finish fitting together.

I repeated a 20-size sequence twice in App and twice in Agent in each browser engine. All 240 changes kept the paused chapter and edit step. I checked the next five rendered frames after each change. In those 1,200 samples the greatest overhang of the timeline or last lake clip was 0.10 CSS pixels. The cursor and mink reference for the last clip stayed within 0.50 pixels of its edge. The panel’s top stayed within 1.74 pixels of the intended position.

## Generate

The five dawn scenes are original illustrative artwork with animated water and atmosphere. Each has a wide and a portrait WebP plus a five-second, silent, 360×640 H.264 file at 24 fps. Each new destination is measured on the adopted timeline itself. A dashed line and a pulse connect the card to that slot. The ambient sequence plays one muted video at a time. Broken video keeps its poster. A skipped chapter adopts all five sources at once.

The accompanying review kit includes the artwork generator and the five scene settings. A second render reproduced all ten stills and five movies byte for byte.

WebKit downloaded the same files on every pass through the five movies. The tray now fetches each movie when it first plays and keeps the five short files only for the current demonstration. The largest is 375,608 bytes. The browser has to receive the whole short clip before playing it, so a slow connection can show the poster for longer. Pausing leaves the current frame in place. Leaving, replaying or switching to reduced motion cancels the requests and releases the temporary URLs.

In one run the browser reached 4.999999999 seconds of a five-second clip, then stopped without reporting the end. The tray now sets a timer for the remaining playback time plus 150 ms. Usually the native event arrives first. Either way only one clip plays. A separate limit of eight seconds covers the case where playback never starts.

## Edit

The example is intentionally read-only. No model is downloaded, no upload starts and the site makes no claim to have measured the visitor’s GPU. The demonstration uses the approved model names and labels the results as simulated. The source track stays unchanged while the first three clips and the music level change. As the pointer approaches, the mink lands on the fifth lake source. The next request names Beat-sync and the three Light study clips. The two authors share a visible history separate from the editor's undo stack. Extra mixes vary the level and fade, then restore the finished edit.

Sound generated the example score. A three-second pickup from the same recording precedes the first 25 seconds. The finished file is a 28-second stereo MP3. All waveform views share its 100 ms peak envelope. The registered hashes are checked against the shipped files. The paused hero keeps its previous player configuration during the edit. The public host supplies the measured envelope only for matching audio bytes. Loading the score requires an explicit playback gesture. Leaving the edit, closing the transcript or hiding the tab stops playback.

The Beat-sync exchange was checked when the two-second thinking interval ended and its reply had come into view. In Chromium and WebKit, the request, reply and controls stayed in order at ten sizes from 320 × 568 to 1920 × 1080. The settled bubbles had at least ten CSS pixels of clearance. On short screens they scroll in the page.

The editor, original hero footage, palette, typography, pixel art and Vision content come from the existing product. The examples and proposed timing are illustrative. No live Flux, Wan, LTX or rented GPU job was used to make the readouts.

### Changing the sample

The clip names, shots, timing and edit instructions are written for Light study. A different public example retains its own provider and registered assets. A future project that replaces Light study will need its own chapter script, edit points, thumbnails and camera composition.

## Verification

The production build passed the repository’s JavaScript budget and the check for remote fonts and scripts. All 657 tests in the 64 selected files passed under Node 20.19.4. They cover Home, the journey, public entry classification, preview playback, waveform selection, media policy, provider adoption and timeline persistence. A recovery timing assertion failed in an earlier run during a simultaneous build and also failed under load on the original branch. The final run was isolated from builds and browser jobs. A separate set of 61 tests passed for the Vite configuration, bundle budget and audio analysis. The Node package integration test passed too.

The app's TypeScript check reported the same 12 diagnostics as the source pin. ESLint on changed files reported the same six dependency warnings treated as errors in `useTimelineSave.ts`. Neither comparison introduced a new diagnostic. The new capture scripts and journey browser spec also passed their separate lint and TypeScript checks. Stylelint 16.23.1 found no violations in the new chapter styles. It reported the same attribute selector in the original and updated `PublicAstridShell.css` at line 813.

See the [performance report](performance.md) for the comparison with the starting build, animation measurements and remaining constraints.

### Browser checks

The repository’s default Playwright configuration passed all 64 checks with the local Chromium executable. That run started Vite in test mode and the repository’s fake Runtime on fresh ports. It included the editor warm-up and 21 cases each for desktop, tablet and phone.

The production run passed 168 cases. Each profile ran nineteen journey tests and both Home and Vision round-trip tests. Chromium covered 1440 × 900, iPad Mini, iPhone 13 and 375 × 667. WebKit covered iPhone 13 and iPad Mini. Firefox covered 1440 × 900 and a touch-enabled 390 × 844. These are emulated layouts in Linux browsers. The journey tests also set specific viewports for returning to a 390 × 844 phone hero, scrolling through an 844 × 390 landscape hero and rotating during a paused edit.

The tests cover editor identity, playback continuity, changing motion preferences, keyboard traversal in both directions, jumps, pause, replay, browser history and audio loading. They match the five source IDs on the timeline to the actual posters inside their clip boxes. They also check the restoration of the original project after leaving the last chapter.

A keyboard test originally counted buttons inside the closed transcript as well as the control that actually had focus. It now checks the expanded state of the transcript and the focus of the visible control separately.

On the emulated WebKit phone, a color test that opened `/home#generate` occasionally timed out. In one of seven instrumented runs, the browser scrolled from 1195 to 2301 CSS pixels and returned to the starting anchor before the first sampled frame. The page stayed on Generate. The color test now enters through Home and scrolls through Generate to Edit and back. Seven consecutive runs passed with the same 20-second limit per direction and minimum contrast of 4.5 to 1. Failures report the chapter, frame count, scroll position and colors.

I separately tested direct links with Page Down and Page Up on that WebKit profile. All nine visits reached the neighboring chapter and stayed there. Those visits covered all four anchors and included six trips from Generate to Edit, split evenly between App and Agent.

Another WebKit run showed why keyboard and pointer input need to be tested together. Opening `/home#extend`, clicking the 3D tab and immediately requesting Generate could bring the page back to Extend. In a trace, the scroll position went from 146 to 1,214 and back to 146 before the next animation frame. The page made only one scroll request. With the pointer focus still on the tab, WebKit could also ignore the first Page Down. Both WebKit profiles reproduced that last issue.

I compared the same button on a plain page, an entry through Home and a direct chapter link. The last case was sensitive to when the editor appeared. Once the editor is visible, the page confirms the browser’s current scroll position if the opening chapter is still aligned to the viewport within one pixel. This leaves the address and native key behavior intact. It does nothing if the visitor has moved on.

The browser suite now tests the first Page Down after a pointer click and checks that the original address survives. The failure test follows the links from Extend to Generate and Edit. It checks each new address and all five failed requests. Both tests and the expanded rotation check passed in all eight development profiles. Other tests still use immediate programmatic scrolls, including a fast reversal during generation.

On the production build the first Page Down on the WebKit phone moved 531 CSS pixels after a click, a keyboard activation and a focus change. The plain page and an entry through Home moved the same distance. The wider layout moved 576 pixels on the first press. In six further runs I repeated the fast jump from a focused 3D tab without changing the address. All six stayed in Generate and reached all five failing video requests.

An additional 16 production cases passed. They covered mobile capability cards, desktop player geometry, landscape tablet height, direct entries, retained state, example loading, headline wrapping, repeated Vision trips and the scrolled header. The editor loading and wordmark tests also passed against the development server.

The integration test now recognizes both the source modules served by Vite and the filenames emitted by the production build. It still checks that a direct Vision entry fetches neither the full editor nor the example project and that Home fetches both. The return test waits until the Vision link receives pointer events after an audience switch. It checks that Home starts at the top and that the mink, wordmark and beta badge return together from a partially or fully scrolled Vision page.

The capture harness fixes only the wall clock so that the sky is repeatable. Browser animation frames, media playback, scrolling and timers retain their native timing. The harness takes its 2× stills before and after the recording. A device-scale screenshot during a screencast could enlarge the last frame on a phone. The default development server is probed at its root because Vite can treat a request to `/home` without an HTML Accept header as a Linux directory read. Browser navigation still exercises `/home`.

Two cases deliberately break part of the demo. When WebGL is unavailable and all five MP4 requests fail, the three Light study images remain visible in the diagram and all five lake posters stay in place. When the score returns a 503, the transcript shows the three beats as text. Restoring the connection and selecting a beat plays the track without leaving the transcript.

One WebKit run timed out looking for Play while the transcript was still closed. Fourteen instrumented attempts to repeat the missed click all opened it. Both audio tests now wait for the editor layout, check that the disclosure actually opened and verify that Play is visible. Five consecutive phone runs then completed the 503 recovery test.

I checked the live Vision feed independently of the page shell. The default headless Firefox profile did not recognize the cloud proxy's certificate on either build. I repeated the test with a temporary profile using the machine's existing trusted certificates. Chromium, WebKit and Firefox each received HTTP 200 on the original and new sites. All six visits displayed the published title and attribution after loading, without warnings. The product's network code and certificate verification are unchanged.

### The cuts on screen

Astra Max 29 noticed that the original editor could finish trimming while the pointer was paused. The browser test now pauses at the start of the actual width transition, waits for the pause to take effect and compares positions 720 ms apart. The whole trim takes 520 ms. Hiding the tab uses the same mechanism.

Even a perfectly still pointer can be in the wrong place. A 0.064-pixel change in the pressed cursor on WebKit led to a closer check of the point where it touches the clip. In four trials on a busy emulated tablet the two animations had stopped on different frames. The largest gap measured 35.88 CSS pixels. The cursor now follows the visible clip edge with a ResizeObserver during both trims. There is no separate animation clock for its horizontal position.

The test also seeks the paused clip to 48 and 260 ms, leaving the pointer untouched. It allows half a CSS pixel between the clip edge and the pointer anchor. Before the fix the first seek left gaps of 17.89 pixels on Chromium desktop and 3.60 on WebKit tablet. The corrected test passed across four Chromium profiles, two Firefox widths and three runs on each of the two WebKit profiles during development. These are deliberately selected frames. The preceding 720 ms check uses real time.

I also measured both trims during uninterrupted playback at 1440 × 900, 768 × 1024 and 390 × 844 in all three engines. Of 4,281 measurements after rendering during those steps, 320 captured a width transition in progress. The largest distance from the cursor anchor to the clip edge was 0.016 CSS pixels. I measured both elements on the same frame. Sampling was sparse in software WebKit, with only two to four moving frames per trim. The separate paused test checks intermediate positions even when a machine misses those frames.

The trim test uses a 1× device scale. At 3×, Linux WebKit sometimes delivered the first transition event after the trim had finished. See [the rendering limits](performance.md#webkit-at-phone-resolution) for the separate performance issue.

The renderer’s frame math and the physical clip boxes were checked separately. I measured both ends of all three film clips relative to the 28-second music lane. Across seven states on Chromium desktop, Chromium phone and WebKit phone, the largest error was 0.019 CSS pixels. The cursor and mink targets were within 0.45 CSS pixels of the corresponding clip edges. The five lake clips stayed fixed.

| Action | First light | Passing shapes | A quiet finish |
| --- | --- | --- | --- |
| Open the original project | 0–8 s | 8–20 s | 20–28 s |
| Shorten the opening | 0–6 s | 8–20 s | 20–28 s |
| Close the gap | 0–6 s | 6–18 s | 18–26 s |
| Snap to the score | 0–7 s | 7–19 s | 19–27 s |
| Lower the music | 0–7 s | 7–19 s | 19–27 s |
| Slow the middle shot to 0.6× | 0–7 s | 7–22 s | 22–27 s |
| Extend the ending | 0–7 s | 7–22 s | 22–28 s |

The 1.5-second crossfade uses a 45-frame pre-roll. Subtracting it again from the last shot’s start would move the cut off its target. The retime changes the picture only. The score keeps its two internal accents and its final accent at 7, 19 and 27 seconds.

### Layout and accessibility

These additional checks ran against production builds during refinement.

| Check | Result |
| --- | --- |
| Layout at 320 × 693, 390 × 844, 844 × 390, 820 × 1180, 1024 × 768, 1180 × 700, 1440 × 900 and 1920 × 1080 | Five stops in each of the eight layouts passed in Chromium, WebKit and Firefox. All 120 samples met the applicable bounds, overlap and overflow checks. |
| Short pages at 320 × 256, 568 × 320, 640 × 360, 844 × 390 and 390 × 462 | Seven positions at each of the five sizes in each engine gave 105 views. All passed the checks for the pinned stage. |
| Wide windows from 1100 to 2560 CSS pixels across, including a height of just 256 pixels | Eight screenshots at each of 18 sizes in Chromium, WebKit and Firefox gave 432 views. All passed the layout and sky checks. In the previous build the same check flagged 34 of the 144 WebKit screenshots. |
| Reduced-motion hero in both audiences, across 11 phone sizes and two engines | All 44 samples kept the primary panel centered within one CSS pixel, with no horizontal document overflow. |
| Touch input in both engines, at 390 × 844, 320 × 568, 844 × 390 and 768 × 1024 | All 144 taps reached the intended controls. The sequence covered every tab, replay, pause, resume, transcripts and all three score cues. It checked the actual hit target and a minimum height of 44 CSS pixels. |
| Changing the viewport at each of the four chapters in Agent | Chromium and WebKit kept the same chapter through 32 changes. Each sequence started at 390 × 844, shortened to 390 × 720, restored the height, turned to 844 × 390 and returned to portrait. The same editor remained mounted. In landscape the closing screen shows both the Vision link and the mink. |
| Resizing a paused, normal-motion edit from a phone to landscape, narrow phone, desktop and back | 98 samples taken after rendering in Chromium and WebKit kept the timeline, last source and mink inside the frame. An additional 182 samples during repeated phone resizes verified the same fix in development. |
| axe-core on the complete page at each chapter after the hero, including the open Edit transcript | No reported violations in 12 samples at 1440, 390 and 320 CSS pixels. The selected tags covered WCAG 2 A and AA, 2.1 A and AA, 2.2 AA and best practices. Automated checks cover a subset of accessibility requirements. |
| Reading settings at 1440 × 900, 960 × 540, 640 × 360, 390 × 844, 320 × 568 and 320 × 256 | Thirty browser and layout combinations covered default reading, expanded spacing on both engines and forced colors in Chromium. The three chapter transcripts opened and closed with Enter. Their controls were unobstructed when centered, and no chapter copy or visible controls overflowed horizontally. |
| Keyboard and accessibility tree | The original heading stays available. Offscreen audience controls reject focus and leave Chromium’s accessibility tree. The keyboard can reach and open every transcript, travel back through the controls and use Back to Astrid. |

The spacing check applied 1.5 line spacing, 0.12 em tracking, 0.16 em word spacing and 2 em after paragraphs to the chapter copy and the finale. WebKit could report a wide text range for a whole control group that included a closed transcript. The check therefore measured the visible summary, each control and the group box independently. It also checked the copy with each transcript open. All six forced-color layouts showed an underline on the selected tab.

### Recorded playback

I captured all 16 sequences on desktop and phone with both motion preferences. The 64 recordings passed the size and duration checks. Each has a pair of stills taken before and after the recording at twice the viewport resolution. These test captures can be regenerated with the commands below. The two longer walkthroughs are separate.

I sampled the recordings five times per second, giving 3,070 frames. I checked for blank images by measuring the spread of luminance levels and for unexpected freezes by comparing individual pixels across each clip. Every normal-motion recording showed movement. In all six reduced-motion resting clips, no pixel in the sampled images changed by more than 32 levels on a scale from 0 to 255.

I also compared the first and last frames with the 128 stills. The largest initial difference occurred when the phone began scrolling from Extend to Generate before the recorder delivered its first frame. The panel stack stayed in place while the text moved up. The largest final difference came from the live example returning from New model to 3D view between the two exposures. Neither comparison showed a cropped frame.

## Reproduce the review

Run the following commands from the product repository after installing the project's dependencies and Playwright's Chromium browser and FFmpeg.

```sh
npm run build
npx vitest run --config config/testing/vitest.config.ts --maxWorkers=2 --testTimeout=25000 \
  src/pages/Home src/tools/video-editor/hooks/useTimelineSave \
  src/tools/video-editor/components/TimelineEditor/TimelineEditor.test.ts \
  src/app/entryClassification.test.ts \
  src/tools/video-editor/compositions/TimelineRenderer.public-host.qualification.test.tsx \
  src/tools/video-editor/compositions/ReadinessMediaPolicy.test.tsx \
  src/tools/video-editor/compositions/ManagedMedia.hosted.test.tsx \
  src/tools/video-editor/compositions/VisualClip.test.tsx \
  src/tools/video-editor/components/PreviewPanel
npx vitest run --config config/testing/vitest.config.ts --maxWorkers=2 --testTimeout=25000 \
  config/vite src/app/productionBundleBudget.test.ts \
  src/tools/video-editor/compositions/audio-analysis
node --test config/vite/timelineCompositionPackage.test.mjs
npx playwright test public-astrid-journey.spec.ts public-astrid-roundtrip.spec.ts --workers=1
npx playwright test -c playwright.capture.config.ts --project=P -g 'pull-interrupt|rest-4'
npx playwright test -c playwright.capture.config.ts
```

The capture configuration starts a local dev server on port 2222 by default. To review a production build, point `PLAYWRIGHT_BASE_URL` at its origin. Use `CAPTURE_TIME=2026-10-20T10:30:00Z` for the morning palette. The default is 20:30 UTC on the same day. The test freezes the date and leaves media time running.

The full capture list covers 16 moments at desktop and phone sizes with both motion preferences. Recordings and 2× stills go to `h0/`. The three scroll speeds are 400, 600 and 3000 CSS pixels per second for forward, reverse and fast scrolls. A resting capture watches 20 seconds after the first demonstration. With reduced motion, resting captures hold the finished illustration and the demo captures explicitly request the steps. The blink animation follows a fixed CSS cycle. The decoded video frame and live 3D pose can vary slightly with rendering speed, so use the stills for visual inspection.

## Review and release

- The private preview is a production build of the actual public route. It needs no separate runtime, account or model service to demonstrate the journey.
- The review kit includes a private, loopback-only server for the built public pages. The supplied Python script uses only the standard library. It serves a verified copy of the public Vision feed from revision `8a32370f7027e02d7f798b8645f4026bb0df3858`. Only the offline kit uses that snapshot. With external requests blocked, Chromium, WebKit and Firefox each opened a critique, followed it into the editor, played the music, read Vision and returned to the original project. Each engine also opened the three-shot view, played a lake film and read the Vision page from a direct link. No browser reported a missing file, an external request or an uncaught error. A separate online check confirmed that the regular website still loads the published feed.
- The owner still needs to decide whether the illustrative assets should ship and whether to merge the branch into main.
- No changes were made to the project catalog, delivery infrastructure or deployment.
