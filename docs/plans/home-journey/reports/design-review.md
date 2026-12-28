# The homepage journey

The existing App and Agent hero opens on a working Light study editor. Its panels separate to show where extensions fit. Five dawn shots demonstrate the change from local stills to cloud animation. The timeline keeps all five as source material while a person and Astrid work on Light study. The last gesture belongs to the mink, looking into a sky that has travelled half a day.

The demonstration uses one live editor throughout. None of its edits are saved. The visitor can reverse direction, replay the sequence, open Vision and return. No model runs on the visitor’s GPU and no media is uploaded. The music is an original 28-second example. Open the edit transcript to play it or listen at one of the three highlighted beats. The sequence starts muted.

There were 156 separate reviews. Thirty Astra reviewers challenged the concept, 30 Astra Max reviewers examined the build and 30 follow-ups tested particular decisions. The [last 66 reviews](#the-pinned-phone-example) focused on the mobile layout and movement. A return visit by an existing reviewer counts only once. The notes describe the decisions we made after testing those suggestions.

To try the five visual tests before reading the decisions, open **Astrid-review.html** in the accompanying kit. Choose **Try five visual tests with 30 follow-up reviews**. In the first pair, which way is the blue block moving? Select **Show the decision** for the captions and the six follow-up notes behind that comparison. The first 60 notes are also indexed by time in the two recordings.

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
| 03 | Short phones | Keep controls within reach. The phone puts the tools with the example and pins the arrows below it. |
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
| 17 | Leave room around Replay. Focusing it or opening Transcript must keep the same chapter. |
| 18 | Keep the original closing line and prevent “open‑source” from breaking over two lines. |
| 19 | Wait for editor readiness and provide keyboard-accessible retry. |
| 20 | Recheck the focused control after a chapter changes without pulling visitors back on later scroll. |
| 21 | Resume an interrupted entrance from the point where it stopped. |
| 22 | Keep the phone illustration at a predictable height. The request and answer now belong to that illustration. |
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

## Thirty independent follow-ups

After the two rounds, thirty more Astra Max reviewers each followed a different part of the experience. The 60 numbered notes above still drive the recordings. These follow-ups changed how the site works and how you can inspect it.

**Watch it as a film.** The reply announcing five stills could arrive before the fifth image. In the revised sequence the stills finish arriving first. The same timing review exposed a change of palette partway through a shot. The editor and the surrounding page now change their ink and paper together.

**Read the small print.** A reviewer compared the proposal with the running page in both skies. The inspector needed room for four tabs, even inside a tilted panel. The orange line now starts at the model slot and ends beside its tag. Real measurements anchor it while the layout changes. The filmstrip preserves the proportions of the camera frames.

**Look between the frames.** A smooth recording can hide work that needlessly repeats. The sky now reuses unchanged layers and calculates where to soften the clouds after a scroll settles. The renderer also clips rectangles at the edge of the sky before drawing them. A rectangle wholly to the left could previously dim a strip on the other side.

**Follow the first second.** One reviewer traced the public editor’s imports into the installed app’s project and media tools. The public route now loads the shared editing surface directly. The installed app keeps the same synchronous components. An integration test blocks that installed import and mounts the real public editor.

**Try the awkward route.** Go to Vision, return, then press Shift+Tab. Focus now returns to the link and moves back to the Edit transcript with the timeline visible. If the soundtrack fails, the transcript offers **Retry from start**.

**Follow one accent.** At 19 seconds the score, Beat-sync marker and second cut agree. Slowing the middle shot moves that boundary to 22 seconds. The transcript distinguishes the two moments. Open the second close-up in the review room and select **Scrub the three beats**. You can inspect each frame of the editing gesture and listen to each original accent.

**Pause on the beat.** A reviewer tried to hear the beat at 19 seconds, then inspect the later cut. The native audio controls now keep the needle in place on pause. In **Edit → Transcript & score**, compare **Beat-sync** with **Slowed**. Both use the same music level. The second boundary moves between 19 and 22 seconds under the same needle. Seek to 22 seconds to see it line up with the new cut. A keyboard cue puts focus on the transport. With reduced motion, only a stationary marker appears at each beat.

**Keep an installed editor open.** A separate reviewer questioned what would happen if the host refreshed a thumbnail while its editor was open. A test reproduced a change of identity in the copy of the project scope exposed to extensions. The shared runtime now updates the thumbnail and retains the same frozen scope and selection owner.

**Take the website home.** A reviewer followed the handoff without access to the preview portal. The archive now leads with the self-contained site. Its main button says **Online demo**, and the loading screen includes instructions for opening the file outside a restricted attachment viewer.

**Read only the replies.** A reviewer followed the last line of one conversation into the next. The LTX reply now carries into Generate. The Wan reply carries into Edit. You can see where each request came from, including after a jump straight to the chapter.

**Remove an element.** A reviewer asked how little it would take to give “Make them vertical” its subject. We compared the current exchange alone, a single quote, two smaller speech bubbles and two lines of dialogue. The earlier exchange earns a place beside the current one on a tall desktop. On mobile that detour made two different requests look as if they applied to one picture. Show only the current request there and keep the prior exchange in Transcript.

**Stop on a bad frame.** One phone frame still looked like an actual installation after the disclaimer had scrolled away. The setup log and results now identify themselves as examples. The same reviewer spotted a connection ending at Models and an old edit reappearing on the next loop. The wire joins Workflows to Audio analysis. History keeps the last four actions across the loop, even when only the latest two fit on screen.

**Read the phone headings together.** One reviewer caught how closely “A creative partner” echoes “A creative suite” and proposed “You trim. Astrid closes the gap.” The homepage keeps the commissioned headline. The fourth close-up uses the reviewer’s shorter line and asks you to watch the row of five lake shots while the film above it changes.

**Dispute the pixel match.** A reviewer found a radius at which two ways of measuring distance choose different pixels on the rim of the sun. That changed the opacity of 3,582 cloud pixels by one step. The renderer keeps the original distance calculation, shares its result across four layers and remembers each cloud’s outline. It now matches the previous drawing in all 5,400 checks, including that exact radius.

**Watch the first layout.** The finale used to fade out a frozen view of the editor. A reviewer asked why we were measuring it again. The same observer now follows the edit as the whole stage scrolls away. It keeps following through a turn of the phone and a return to the edit. The music row also takes its measurements before applying the waveform to avoid a second layout.

**Come back tomorrow.** One reviewer checked whether releasing old edit handlers could affect the installed editor’s permissions. The guard still asks the current owner at the moment of an edit. On the homepage, five timeline objects matched the same size and signature checks at every measurement. Only one of those objects persisted across consecutive samples. The others turned over.

**Look beyond the panel.** An editor can fit perfectly inside its panel while the whole panel is above the screen. A reviewer caught a negative Y position in the measurements. We tracked the last cut and the timeline against the window as well as against each other. The page now follows the new chapter position as soon as the layout moves.

**Read the edit aloud.** A reviewer followed the transcript and keyboard controls with the illustration set aside. “Cut on 3 downbeats” sounded like three cuts. The history now says “synced all 3 shots”. The transcript places the two cuts at 7 and 19 seconds and the end at 27. The same review caught the keyboard losing its place when the last slide removed Pause.

**Count the change in one frame.** A film reviewer looked at the cut from the five lakes to the larger timeline. On desktop, 85% of the picture changed by more than 100 levels of brightness on an eight-bit scale in 1/30 of a second. That pulled the eye away from the editor.

**Give each ink a twilight color.** A second reviewer calculated how light the sky could get under orange lettering. We tried evening colors from the original palette, a closer pair of violets and several versions that also let the editor pick up the light. The short passage through peach and indigo keeps the colors of the actual shots and waveform intact.

**Turn around halfway.** A third reviewer asked the reader to head for the next chapter, retreat, cross, then immediately cross back. The sky now uses the same thresholds as the editor to see which way the reader is going. Only the light changes on approach. The chapter, panels and lettering still switch together.

**Freeze the scroll halfway.** An Astra Max reviewer looking at the scroll as a film editor picked a frame where a sliver of the machine card was the only thing left under the timeline. We tried four different intervals between the stories on a phone. That pass let the reader see the next title sooner. In the final design the machine card cannot drift out alone. The heading turns as a whole below the example.

**Give the empty space a job.** Another reviewer asked what the sky alone was explaining in that frame. Its color was already enough to tell time. The chapter change now uses the space where you are already looking. The five lake pictures fold down to the row that holds them while the original timeline comes forward.

**Tap before the handoff.** A third reviewer tried a tall tablet, where the next transcript appeared before the timeline had changed. The pinned controls now belong exclusively to the active chapter. Its transcript is the only one available. This reviewer also spotted a blank row on narrow phones. The cloud card says “Standing by” until the job starts.

**Watch without the diagnosis.** We gave a new viewer eight production frames, out of context, in playback order. The viewer could tell that “You” shortened First light and Astrid moved the other two shots. The trouble came when History credited the trim and the message still said “Waiting for your trim…”. It made an automatic demonstration look as if it had stalled. We kept both authors’ icons.

**Read it as subtitles.** A second reviewer preferred silence through the handoff. Another status line would pull the eye away from the only place on the screen that matters at that instant. We left the request visible and kept the reply’s space. The cursor releases the first clip. The mink takes over. The reply appears after the clips meet.

**Check every credit.** A third reviewer froze the gap while the clips were moving and found that History had already credited Astrid. The same thing happened during the crossfade. We moved each credit after its action. The previous entry stays visible even on a landscape phone with room for just one line. The trim and its credit both stop on Pause.

**Let the silence play.** A reviewer saw eight frames of the revised desktop scene, without the earlier notes. The pause with the gap open made sense. Only the human’s trim had been credited and the reviewer would let Astrid take the next turn. There was a fresh question. How could the edit be 26 seconds long when the music still ran to 28? All three new viewers spotted this. The answer now says “Closed the gap. That’s 26s of video.”

**Do the arithmetic.** An editor following the action from the waveform to the end of the picture challenged the speed label. A 12-second shot stretched to 15 seconds implies 0.8×. The project keeps the first nine seconds, so 0.6× is right. That trim had been invisible. The reply now gives the source and screen durations, the small label gives the crossfade length and the transcript explains the move. The same timing values drive the editor and its labels. The reviewer also had trouble distinguishing the middle shot from the last. [The new strip](implementation.md#following-the-blue-block) shows the disc and block moving together.

**See only the phone.** The third reviewer read the handoff on a phone without needing to touch the timeline. The mink’s leap caught the eye. Both later shots moved, yet History mentioned just one. That line now reads “Astrid · moved two shots left”. The sources underneath stay still long enough to make the difference visible.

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
| Astra 13 and Max 07 | Interrupt the connection earlier, before either size of the lake posters arrives. Block all ten images and all five videos. | The original gallery showed broken-image icons. The tray and source row now share five small embedded views of the actual landscapes. All three browser engines recovered the ten full-size images and resumed video on Replay. |
| Astra 12, 14 and Max 15, 26 | Step through the edit one picture at a time. Repeat on the phone and listen to each corresponding beat. | The second close-up in the review player shows 49 consecutive frames. The readings come from the three shot edges in the editor. The first shot stops moving before the second cut begins. The third move leaves a second of music after the picture ends. |

## The pinned phone example

Sixty-six further Astra Max reviews covered the phone and the transitions. The most useful disagreement was about which part of the page should stay with the reader. Giving every control a fixed home made it hard to tell whether a button changed the tool, the edit or the story.

The new design keeps the question, demonstration and answer in one composition. In portrait you read from the orange request through the working editor to Astrid’s reply. In a short landscape window the conversation sits alongside that same editor. The explanation stays on its own sheet at the bottom, with an edge drawn like a playhead. The orange mark tracks your reading position. Pause freezes the example while you can still turn the page.

![On the left the chapter title sits between the pictures and the request. On the right the request, five lake views and Astrid’s reply sit above one fixed explanation.](frames/phone-layout.webp)

Both frames are 27 seconds and two frames into the same phone route at 30 frames per second. Read the earlier version on the left, then the current one on the right. The frame also shows why the phone uses a row of three images over a row of two. Each landscape is wide enough to recognise. The five shots stand side by side once they turn upright.

Two ways to check the distinction are to leave the editor halfway through an edit and to leave it halfway through a chapter change. The first should keep the cut in place when you pause. The second should work in reverse before the animation finishes.

| Review | Question | Decision |
| --- | --- | --- |
| M01 · Reading order | Does the message explain the product or ask the editor to do something? | Give the request, reply and tools the same backdrop. Use a separate typeface and paper for the explanation. |
| M02 · Two arrows | Can one thumb navigate without learning a menu? | Two links stay under the same thumb. Each has a destination name for a screen reader. |
| M03 · Four stops | Would named tabs for all four stops be easier? | Space is tight alongside the headline. Keep a single chapter label, two arrows and the marked rule. |
| M04 · Continuity | Can the two halves stay together during a short swipe? | One live stage and one pinned sheet share an edge. Scroll, hash links, Back and Forward use the same physical anchors. |
| M05 · App and Agent | Where does the launcher go? | Move one selection under the labels. On a phone the conversation folds back towards its own corner. |
| M06 · Tool changes | Why did the work panel jump when the tool changed? | Measure both rectangles. Withdraw the old instrument, move the same panel and open the next instrument inside it. |
| M07 · Five exposures | Can you follow an individual lake shot? | Keep each shot in its own frame. Land a copy in its measured Source cell, then update the checkmark, count and receipt. |
| M08 · Two hands | What does the pointer actually touch? | Give the pointer and mink different arcs. Land on the ruler, volume or shot edge involved in the edit. |
| M09 · Replay | Can a keyboard user lose the controls above the viewport? | Bring the whole control into view. Keep the transcript and page links active during Pause. |
| M10 · Sunset | Should the mink look up as soon as Vision enters? | Let the sky finish its journey. Give the mink time to notice it before raising a paw. |
| M11 · Replies | Who is speaking before there is an answer? | Name the work in progress, let the action happen and deliver the result after the evidence appears. |
| M12 · Short windows | Which words survive a shallow window? | Share a line between the title and arrows. In landscape put the editor beside the conversation. |
| M13 · Slow clocks | What happens when Pause precedes the editor’s update? | Stop late clip movements too. Replaying a second time restarts the entrance gesture. |
| M14 · Changing ink | A jump crossed the entire day in one frame. | Where supported, open the new palette from the waveform. Each side keeps its ink and paper together. |
| M15 · Contact prints | Is there enough room to see the wide frames? | Use two staggered rows where height permits. Preserve the left-to-right order as the shots unfold vertically. |
| M16 · Page numbers | What survives when the words change? | Hold the slash and controls still. Roll paired lines in the direction of travel. Match the mark to the finger during a drag. |
| M17 · Phone entrance | Do the tabs sit across the moving timeline? | Let the film clear the space before the controls arrive. Close the current request on return. |
| M18 · Desktop entrance | The inspector crossed the main subject. | Give the film preview a head start. Let the labels follow their panels. |
| M19 · Sound | Can you hear the distance between cuts? | Offer the choice before the explanation. Once audio loads, give the three seconds between the edits their own control. |
| M20 · Camera | Do the three cards stay distinct as the camera moves? | Spend more of a wide panel on the cards and ease back to the original camera angle at the end of the move. |
| M21 · Left margin | Two columns showed half words during the opening. | Keep one left margin. Turn the whole printed side around it. |
| M22 · Arrival | Does an image land before its name? | Aim each frame at the measured picture area, leaving the label unobstructed. Acknowledge the five clips by aspect ratio and destination. |
| M23 · Interruption | What if someone taps Pause 100ms after tapping Next? | Treat opening the controls and starting an example as separate actions. Include free scrolling, keyboard entry and a double tap in the same visit. |
| M24 · Instrument | Can one read the selected tool while the stage changes? | Keep its name in place. Align the live view and the timing graph in the same rectangle. |
| M25 · Release | Why is the pointer still holding the last cut? | Release it after contact. Let the mink answer with a single nod. |
| M26 · Edge cases | Could a notch remove the explanation? | Check the actual space above and below the inset. In a short landscape window give the explanation one row. |
| M27 · First impression | Can someone distinguish what the user asks from what the tool promises? | Keep the request and response with the example. Remove the collision between two lines of the heading on a turn. |
| M28 · Frozen taps | Could the new feedback line block the entire interface? | Isolate every moving part of the opening. A mask on the dots inside a scaling label stalled Chromium. Reveal one monospace glyph at a time by width. |
| M29 · Type in motion | Would one deliberate cut between intact lines read better? | The hard cut preserved the words but lost the sense of travel. Turn both lines together, hiding the back faces. |
| M30 · Return address | Can a swipe followed by Next take you back to the wrong page? | Mark the actual departure on deliberate navigation. Swiping alone adds no history entries. |
| M31 · Interrupted entrance | Could the film stop before its labels appeared? | Let the outside panels and question settle. Hold the action inside, including the trim and the progress marker. |
| M32 · Invitation | Would an extra Tour button help? | Keep the existing opening and full-width demo button. Reserve arrow navigation for the examples. |
| M33 · Waiting | When is a result ready? | Keep the same speaker while the reply is being made. Each timestamp arrives as a unit. Count all the way to five beside Cloud. |
| M34 · Tablets | Does the orange dot point to the right layer? | Match the five panel centres. Use short leaders across the two wider gaps. |
| M35 · Coming back | Focus could reset a half-finished edit when returning from Vision. | Give focus and scrolling the same rule for keeping the playhead. Test the remaining time down to the last millisecond. |
| M36 · Larger type | What happens when words are artificially doubled? | Separate text-only stress from a normal viewport resize and keep the transcript available. |
| M37 · Browser controls | Could retracting the toolbar count as another swipe? | Use the measured spacing of the pinned chapters for their triggers. Respect a drag between two resize frames. |
| M38 · Meaning | Which first shot gets trimmed? | Name Light study in the request. Match the volume request to the actual change throughout the score. |
| M39 · Signature | How does an extension become part of this editor? | Press the stamp onto the panel. Trace the check from short arm to long, then echo it in the reply. |
| M40 · Projection | Why did the subject look too flat when viewed from above? | Separate fitting the film to the plate from tilting the plate. Centre the legend over the same live chat panel. |
| M41 · Arrow keys | Did focus alone look like a press? | Keep focus still with an inset ring. Move one pixel on press. Retain the tap area even on a short screen. |
| M42 · Audience switch | Is Play covering the conversation? | Wait for the phone fold before showing the overlay. On wider screens separate the old and new labels as each card moves. |
| M43 · Transcript | Can the reader get back to the page underneath? | Bound the lifetime of a closing sheet by the actual transition duration. Test Escape after a touch leaves focus on the document. |
| M44 · Still frames | Could changing a motion preference lose a choice? | Preserve a pinned tool and a selected comparison. Stop a running handoff and wait for an explicit restart. |
| M45 · Camera path | Do the machine details still need a separate scroll? | Hold the two live readings beside the five finished clips. Let the next gesture lead directly into the edit. |
| M46 · Keyboard speech | Can moving focus tell you what a tool did? | Give each tab its own result as a description. Leave the automatic steps quiet. |
| M47 · Two histories | Could the previous receipt outlive the selected edit? | Keep the history with the live editor and use one source of truth for the pending reply. |
| M48 · Hidden graphics | What if you scroll away before the 3D view is ready? | Wait to allocate the graphics context until the panel is visible again. |
| M49 · Blind reading | Why am I editing the disc after generating five lake shots? | Name the project in the request and identify exactly where the five lake clips went. |
| M50 · Contact sheet | Which entrance still left an empty surface? | Carry the conversation in from the launcher corner at its finished width. Leave a direct entry still. |
| M51 · Score | Can you tap exactly 19 s when the music is at 7 s? | Turn each end of the waveform into a pause-and-seek button. Leave the selected picture alone. |
| M52 · Rapid taps | Is the previous chapter stealing taps? | Trace scroll and pointer events. Verify the actual hit point inside the sheet without the test driver scrolling a sticky layer. |
| M53 · First five seconds | Is it clear how the editor relates to the conversation? | Keep the orange disc visible in the attachment and the live preview. Preserve the existing hero words. |
| M54 · Frame advance | Is there a second sun in the arriving picture? | Wait until the print is open before revealing the still underneath it. Inspect the same moment on all five landings. |
| M55 · Enlarged text | How should the explanation behave if the whole screen cannot contain it? | Give it first place in the reading order. Keep the chapter arrows within reach. |
| M56 · Typesetting | Can each explanation change without leaving the last two words on their own? | Balance the lines at phone widths. Leave the italic second line and the arrow positions intact. |
| M57 · Away and back | What happens when a phone turns while the tab sleeps? | Keep the last reading position across deactivation. Map that spot into the new orientation before picking a chapter. |
| M58 · Small print | Where does the setup example lose a whole line on a short phone? | Pair the installation label with its log and keep the last line from doubling the status. |
| M59 · Leaving mid-fold | What happens when you change App to Agent, reverse and scroll in a single gesture? | Start the handoff at the current corner and scale. Finish the fold while the editor moves. |
| M60 · One-handed return | Would a second link at the end be easier to reach? | Preserve one clear invitation to read the vision and the existing return to the edit. |
| M61 · Follow the icon | Which of three entrances makes the origin of the chat most legible? | Let the launcher fly into the header. Land it over the mink before the request and its attachment unfold. |
| M62 · On the move | Do the chapter controls survive a change of orientation, motion preference or an interrupted exit? | Release the prior chapter’s transcript. Keep the sheet anchored to the viewport while its own controls settle. Return focus to the visible toggle. |
| M63 · The last link | Is there a tactile response when opening the vision? | Move the arrow on press. Give the underline more weight with reduced motion. |
| M64 · The returning frame | Does the very first frame back match the last frame in the stack? | Hold the current request and tools in the same frame as the change of direction. The tabs shrink continuously through the return. |
| M65 · First look at the phone film | Can a viewer distinguish a tab change from a chapter change in a short cut? | Keep the three tools in order. Let the installation finish before the chapter number turns and the first lake picture arrives. |
| M66 · Paused in a turn | Can the reply claim five finished images with only one visible? | Keep the pending line and reply attached to the same animation in both orientations. Rotate during the first print to verify the rest finish only after Resume. |
