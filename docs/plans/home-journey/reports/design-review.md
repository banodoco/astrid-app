# The homepage journey

The existing App and Agent hero opens on a working Light study editor. Its panels separate to show where extensions fit. Five dawn shots demonstrate the change from local stills to cloud animation. The timeline keeps all five as source material while a person and Astrid work on Light study. The last gesture belongs to the mink, looking into a sky that has travelled half a day.

The demonstration uses one live editor throughout. None of its edits are saved. The visitor can reverse direction, replay the sequence, open Vision and return. No model runs on the visitor’s GPU and no media is uploaded. The music is an original 28-second example. Open the edit transcript to play it or listen at one of the three highlighted beats. The sequence starts muted.

## Where the opinions disagreed

**Which film is being edited?** The five lake previews are the most immediately cinematic images. Cutting those shots would have made an easy story, but it would have broken the source-only guarantee and changed the film the visitor just explored. The five shots land in a dedicated row. In the next scene that row recedes, the mink sits there and the cursor works on the three Light study clips above. The test compares every edited source row against its unedited counterpart.

**How slowly should the site tell the story?** Choreography needs room to breathe. A visitor with a trackpad can cover the whole page faster than the first panel transition. Each stop has a complete frame of its own. A flick goes directly there. A visitor who stays can watch the next action, pause at an exact instant or replay the chapter. The time they spend in another tab does not count.

**How can the model install feel tangible without inventing evidence?** The example shows a log and a line from the Runtime slot back to the inspector. It names the model and marks the result as simulated. We omitted fabricated device specifications, elapsed times and popularity counters.

**What should stay live?** The actual editor remains in the same DOM tree. The WebGL camera pauses while you scroll. The sky can discard obsolete frames, while the timeline must adopt the latest complete state. The distinction informed two separate stress tests, one for a busy worker and one for delayed editor reads.

## What we left out

We tested the brief’s cut list against the running page. The opening gets the wordmark, pointer tilt and product callouts. From then on the editor carries the story. The chapter number lives with its heading. We left out the orange page rail, bubble dots and lines that tied the copy to the picture. The one line in Generate joins a moving image to its destination in the actual timeline.

The 3D camera swings 18 degrees either side of its starting angle so that the three frames stay in order. A model appears as a compact entry in the inspector. Its connection draws once and ends with a small sparkle. The mink rests between jobs. After the last edit, six small mix and fade adjustments vary the scene without replaying the trim. The lake shots take turns playing.

We kept the sky clear of extra lights and left one action at the end. Visitors who begin by day find the mink looking up at the night sky. For visitors who start at night the clouds turn gold.

## Round one

Thirty independent GPT-6.3 Astra critiques informed the following decisions. The numbers identify the reviewers in this session.

| Reviewer | Challenge | Decision |
|---|---|---|
| 01 | Can the filmmaker follow one project? | Keep the five shots on the labelled source row. The three Light study clips remain the only edit targets, as specified. |
| 02 | Is the first frame settled? | Give the panels 200 ms to rest before the next action starts. |
| 03 | Short phones | Put the readouts and controls in normal document flow. |
| 04 | Motion during reading | Give every demonstration Pause and a written transcript. |
| 05 | Legibility under transforms | Render labels in a separate flat layer. |
| 06 | Live GPU inference | Label simulated results and distinguish local from cloud. |
| 07 | Twilight banding | Move the sky in 48 steps and change the text palette only at chapter boundaries. |
| 08 | Reverse scroll | Restore each chapter’s completed edit and visible heading. |
| 09 | Human authorship | Keep two history entries on portrait phones. On the shortest screens keep the latest and put the full history in Transcript. |
| 10 | The next step | Keep a single Vision link below the statement. |
| 11 | Panel depth | Give each layer an edge and a shadow so the stack still reads clearly from the front. |
| 12 | Snip timing | Anchor the mink’s cuts to the moving editor. |
| 13 | Slow connection | Keep WebP posters behind moving images. |
| 14 | Three cuts or two? | Show two internal cuts. The final marker at 27 seconds is the end of the shot. |
| 15 | Short previews | Show motion as the shots land, then play one complete clip at a time. |
| 16 | Keyboard discovery | Stop automatic selection on tab focus. Support arrows, Home and End. |
| 17 | Context loss | Fall back to an SVG using the same three frames. |
| 18 | Emotional ending | Leave the sky and one tiny character at the end. |
| 19 | Focus on bright surfaces | Pair orange with a dark outline. |
| 20 | Delayed updates | Give each edit a higher revision number, even when the visitor is scrolling backward. |
| 21 | Model unfamiliarity | Label the machine and route explicitly. Retain the approved model names. |
| 22 | Outdated address bar | Remember which chapter was visible when the visitor opened Vision, even if the URL still names an earlier one. |
| 23 | Motion sensitivity | Use static endpoints and optional steps with reduced motion. |
| 24 | Ultrawide readers | Keep copy and editor in the same 1312px composition. |
| 25 | Skimmers | Repeat the beat-sync name and the three waveform markers. |
| 26 | Extension inputs | Show the waveform becoming downbeat positions. |
| 27 | Small Safari screens | Test a 320px layout and use stable viewport units. Real Safari remains a separate check. |
| 28 | Twilight direction | Use the nearest sunrise or sunset to decide which way the sky should travel. |
| 29 | Import failure | Keep the structural drawing if 3D fails. Offer a retry in the chapter if the editor itself fails to load. |
| 30 | Visual restraint | Use the hero editor itself and keep text, tools and actors on separate layers. |

## Round two

Thirty new GPT-6.3 Astra reviewers at max effort challenged the implementation. These were independent inspections of code and captures. Browser measurements and fixes were handled separately.

| Reviewer | What changed and why |
|---|---|
| 01 | A small scroll used to count as watching the first demonstration. Count the visit only once the panels have settled. |
| 02 | Keep controls in reading order so pressing Tab never skips an unseen chapter. |
| 03 | Flip the cursor at the far end of the timeline so its tip stays on the cut and its arrow remains visible. |
| 04 | A late response can carry an older revision of the same edit. Check that the right frame stays visible and the next distinct edit still appears. |
| 05 | Reuse the same 3D scene across the three examples. Stop drawing when hidden and release the graphics memory on exit. |
| 06 | Stack the readouts below 360px. |
| 07 | Put the mink on the moving shot so it’s clear which clip is landing. |
| 08 | Extend the example label to cover all simulated results. |
| 09 | Remember sunrise and sunset at the start. Crossing midnight should leave the final sky unchanged. |
| 10 | Limit excessive horizontal stretching of the tablet player. |
| 11 | Freeze animations in place when paused. |
| 12 | Include the extra mix and fade adjustments in the transcript. |
| 13 | Verify that replaying the example writes neither an editor save nor a local draft. |
| 14 | Give mobile tabs a 44px touch height and keep LTX‑Video intact. |
| 15 | Let the visitor see the snips before Astrid confirms the cuts. |
| 16 | Once the cloud layers have travelled as far as they can, stop recalculating their position. |
| 17 | Give phone controls trailing space so centering Replay cannot change chapters. |
| 18 | Keep the original closing line and prevent “open‑source” from breaking over two lines. |
| 19 | Wait for editor readiness and provide keyboard-accessible retry. |
| 20 | Recheck the focused control after a chapter changes without pulling visitors back on later scroll. |
| 21 | Resume an interrupted entrance from the point where it stopped. |
| 22 | Keep the phone illustration at a predictable height so the copy can scroll underneath. |
| 23 | Resize the drawing surface only when its dimensions change. Redraw a paused scene once to keep it sharp. |
| 24 | Report the number of completed clips before announcing all five. |
| 25 | Ignore late animations from a chapter the visitor has already left. |
| 26 | Leave the cut guides visible during the downbeat step. |
| 27 | Give the confirmation its own row on portrait phones. In short windows pair it with the model name. |
| 28 | Move the mink inside the image, away from filenames. |
| 29 | Limit the animated connector to the space between the card and the clip. This avoids repainting a shadow over the whole scene. |
| 30 | Keep the serif finale, palette and mink. A proposed switch to editing the lakes would abandon the opening project. Label the source row and keep the three original shots. |

## Three reviewers returned for the final pass

I asked three of the Max reviewers to come back after the first recordings. Each had to look for evidence that their earlier advice had worked, and to say what, if anything, still needed changing.

**28 · How much movement is enough?** The mink now sits inside the moving portrait. That left all five filenames readable. We kept the lake rotation quiet. At the start of Edit, the mink settles onto the last source clip in four small increments over 350 ms. The human pointer arrives after she lands.

**29 · What really stops when I press Pause?** The controller used to freeze the cursor while the original editor underneath finished trimming. The moving edge and the cursor now pause and resume together. A delayed video end event also used to advance a paused lake shot. Pausing now removes the end listener.

**30 · Why did we make the lakes?** The first suggestion was to cut the lake shots. That would have replaced the film the visitor already knew. We kept the sources separate and brought the tool back by name in the request, “Use Beat-sync on the three Light study clips.” The visitor can compare the tool’s three markers with the cuts and hear each accent.

## What a recording cannot prove

The two rounds suggested tests as well as visual changes. These checks cover behavior that a smooth recording could hide. The test filenames are relative to `src/pages/Home/journey/` unless a different path is given.

| Reviewers | Experiment | Result |
|---|---|---|
| Astra 04 and Max 11 | Pause with 650 ms left on the clock, advance simulated time by 90 seconds and resume. Repeat with the page hidden. | The example stayed on screen for another 649 ms and advanced on the next millisecond. See `useJourneyDirector.test.tsx`. |
| Astra 20 and Max 04, 13 | Hold a completed generation result until after the visitor returns to the hero. Release it and make a different edit. | The three hero shots survived the late result. The next edit appeared without a save, draft or undo checkpoint. See `journeyTimeline.test.tsx`. |
| Astra 13, 17 and Max 05 | Disable WebGL and fail every lake video request. | The structural drawing kept all three original frames. Five lake posters remained readable. See `tests/e2e/public-astrid-journey.spec.ts`. |
| Astra 13, 15 and Max 07, 25 | Delay a shot until after leaving. Pause a second shot as it loads. Withhold the end event at the last frame. | A late response cannot start a movie after exit. The pause holds. A missing end event no longer freezes the rotation. See `JourneyStage.test.tsx` and the [network measurements](performance.md#repeated-playback). |
| Astra 14, 26 and Max 26 | Check the score against its measured peaks, then measure the actual clip boxes after every action. | The first two accents mark internal cuts. The third marks the end of the last shot. The later retime moves the second cut deliberately. See `journeyMedia.test.ts` and [the measured cuts](implementation.md#the-cuts-on-screen). |
| Max 29 and Max 03 | Pause mid-trim, then move only the clip animation to two specific frames. Measure the gap at the cursor tip. | The cursor now follows the actual clip edge on both trims. Before the fix the two could freeze 36 pixels apart. See [the measurements](implementation.md#the-cuts-on-screen). |
| Astra 07, 28 and Max 09, 16 | Send a previous sky size back from the worker after a resize. Repeat without a worker, with the time manually set and after visiting Vision. | The stale result was discarded, the fallback produced the same layers and a manual time still took priority. See `journeyRaster.test.ts` and `journeySky.test.ts`. |
| Astra 07, 28 and Max 09 | Move the sky between chapters at four different starting hours. Hide the paragraph while leaving its space intact. Sample the actual picture behind the letters. | On an early version a bright cloud crossed the white text at just 1.33 to 1. The updated sky now adjusts to the colors of the chapter. The browser test requires at least 4.5 to 1 across the entire paragraph. See [the comparison](implementation.md#reading-at-dawn). |
| Astra 03, 24 and 27, Max 17 and 22 | Pin a tall hero at the start of Extend. Compare the last frame of the hero with the first frame of Extend in a short landscape window. Reverse direction and repeat. | At 844 × 390, pinning the top displaced the editor by 526 pixels. Pinning the lower edge instead brought the displacement to zero both ways. The wide layout also keeps the action button reachable at 1280 × 480. |
