# Astrid homepage implementation

The work is on `feat/home-journey` in `banodoco/astrid-app`. It extends the existing public homepage at `/home` and keeps the App / Agent switch, download actions and Vision route. The project brief came from `banodoco/astrid-dev/plans/21-astrid-website`. The [design review](design-review.md) records the first 30 concept reviews, 30 critiques of the build, 30 follow-ups and a final [66 reviews of movement and the phone layout](design-review.md#the-pinned-phone-example).

![The original editor separates into five layers while the panel displays the three cuts in space.](frames/desktop-structure.jpg)

The desktop walkthrough starts with App at night. The phone walkthrough starts with Agent by day. Both use the same project. These frames come from the production build with the clock set to 20:30 UTC and 10:30 UTC on 20 October 2026.

Chromium produced a picture every 1/30 of a second on a controlled clock, including quiet holds. The desktop film runs for 72.63 seconds at 1440 × 900. On the phone, a 390 × 844 viewport at double resolution gives 780 × 1688 pixels over 75.67 seconds. Both recordings use the supported main-thread 3D renderer. The site can also run the same scene in a worker. For real-time measurements see [performance](performance.md).

The extracted kit opens with **Start.html**. **Open the website** goes straight to the editor. The five pixel illustrations below the film hold five individual frames. The note beside each picture links to the website, the sketch and a pair of reviewers. **30 follow-ups** opens the visual test for the selected detail. **The score** is a useful first stop. Start with the three marks in the waveform, compare them with the sketch, then follow Max 26 to the cut.

Each button picks a frame in the same 28-second film. Its two pictures can be inspected separately on small screens. All three views keep the same clock, so you can pause on the mink in the phone recording and check where the shot landed on desktop. The waveform uses the 280 peaks in the product. Tagged descriptions appear on request. The transcript is available even when video playback is blocked. With the optional local preview server the same guide is at `/start`.

The longer questions used to push the links down by as much as 54 pixels on a 320-pixel phone. The five texts now share a grid cell. Only one is visible or exposed to assistive technology. In Chromium, WebKit and Firefox I stepped through all five questions at 38 widths, from 256 to 2,560 pixels. The controls stayed in place across the 570 views. Automated accessibility checks at five widths found no violations in those samples.

**Astrid in 28 seconds** is the short film in the review kit. Eight excerpts put the desktop and phone takes on one screen. Five questions come directly from the paired reviews. The question and the two reviewer numbers change together. The waveform underneath uses the same 280 measured peaks as the editor. The first switch comes at 7 seconds. At 19 seconds the second clip on each screen reaches its downbeat. After the last accent, the mink looks up at two different skies.

The short film uses the complete original score. It has a selectable English description track, a separate WebVTT file and a cut list. All excerpts play at their original speed. The kit includes a script to compare the sound in the film with the score and to check nineteen frames against the original compositions. At 19 seconds the desktop is on frame 1,540 and the phone on frame 1,651 of their respective takes, counting from zero. On each screen this is the first frame where the second cut is within 20 ms of that beat. The decoded track had a correlation of 0.99991 with the original after mixing to mono. The largest mean absolute color difference across those nineteen comparisons was 2.49 levels on a scale of 0 to 255.

**Astrid on a phone** takes eleven excerpts from that phone route and plays them at 30 frames per second for 28 seconds. Follow the orange request through 3D view, Beat-sync and New model. The setup runs straight into Generate. The cloud clips then settle into Source, the timeline rises and the middle cut lands at 19 seconds. The accompanying checker compared every one of the 840 frames with the source pictures. The largest mean absolute channel difference after reduction to 195 × 422 was 0.688 on a 0 to 255 scale.

**The full journey** keeps both recordings intact, with 231 extra screen frames held across the two takes so the actions line up. Both start on the editor. The original 28-second score starts at 0:37 and the second cut in both recordings lands at 0:56. A variation on the score carries the beginning and the end. The track is optional on the site. The 78-second film has five chapter markers and eighteen selectable descriptions. Each of the 2,340 decoded frames on each side was compared with its original screen image. The largest mean channel differences at the comparison resolution were 2.945 on desktop and 3.764 on the phone.

The accompanying review room places the two silent recordings side by side. Start with **All 60** for a tour by reviewer, or select a chapter and use **This scene** to compare the critiques of a particular moment. The phone recording spends longer with the completed source row in Generate. The desktop picture slows to about 44% of its usual speed through that passage, then returns to normal speed as the editor rises on both screens. Listen to the score in the Edit transcript on the site.

For a first impression without the reviewers’ conclusions, choose **Try five visual tests with 30 follow-up reviews**. Follow the blue block along two versions of the same strip. Select **A** or **B** for a closer look. **Show the decision** reveals the captions and six notes. The five questions cover the motion in the strip, the shift off the beat, the space between chapters, whose turn it is and how the sky changes. The first opens at `/review/#change-01`. Use the left and right arrows to move between tests.

Choose **5 close-ups** to compare a concept review with a review of the build. Each pairing follows one detail across the recordings. The second follows the beat markers from the tool on the phone to the exact cuts on desktop. **See review** opens the corresponding moment and critique.

In the second close-up, select **Scrub the three beats**. Use the arrow keys to advance one frame at a time. The 49 pictures cover 1.6 seconds of an edit in progress. Each of the three numbers is the actual end of a shot in the editor, measured against the 28-second music lane. Each **Hear** button plays a short passage from the original score. The study also opens directly at `/review/#cuts`.

The fifth close-up also opens **Compare the sky at dawn**. Drag the divider over “deep tools” or choose Before and After. Concept notes 07 and 28 and build note 09 offer the same comparison. The online version has a direct link at `/review/#dawn`. See [Reading at dawn](#reading-at-dawn) for the measurements.

Choose **Step through twilight** in that same close-up or from the dawn comparison. Select the phone or the desktop, then dawn or dusk. **Jump to the ink change** takes you to the frame where the text changes color. Use the arrow keys to inspect the frames before and after it. The player has 164 matched pairs across all four passages. Open `/review/#twilight` directly or see [A change of light](#a-change-of-light) for the measurements.

The review room is a separate preview and an offline HTML file. The homepage build ships neither the review player nor the recordings. The review kit also includes the player source, timings and a recorder for the two walkthroughs. The recorder can produce a new pair of films, close-ups and cut studies when the sample artwork changes. Its builder takes 60 notes from the two tables in the design review, then divides the 30 follow-ups among the five tests. It reproduced both players byte for byte.

Concept note 26 locates the Beat-sync tool on the phone. Build note 26 shows the first cut at 50.95 seconds on desktop and 54.65 seconds on the phone. The player lines up the two clocks at 17 moments, including the first frame of the realignment. Links such as `#build-26` work in the linked player and the single-file player.

The offline review includes the same ten close-ups, five visual tests, two dawn images, four twilight sequences, two recordings, two sets of cut frames and the score. The desktop and phone films contain 4,449 frames in total. WebKit and Firefox can open the file directly on this test machine. Chromium’s local file restriction requires a one-file loopback server for the equivalent test.

Selecting one critique seeks immediately. When someone drags the time control, only the most recent request in a display frame is applied. I followed all 60 notes in each browser in both the online and offline players, checked the decoded picture on each screen against the corresponding movie frame and made another 40 jumps per browser at phone width. The comparisons included the change of speed with both machine readouts in view and the return to normal speed.

| Moment | Desktop | Phone |
| --- | --- | --- |
| Follow the three original shots through the new view | [The live editor](frames/desktop-structure.jpg) | [Stack and view](frames/phone-structure.jpg) |
| Check that the five lake shots land on their own row | [The source row](frames/desktop-lakes.jpg) | [The two machines](frames/phone-readouts.jpg) |
| Compare the cursor with the last two history entries | [The retime](frames/desktop-retime.jpg) | [The retime](frames/phone-retime.jpg) |
| Find the mink under the opposite sky | [Day](frames/desktop-vision.jpg) | [Night](frames/phone-vision.jpg) |

## How to review

1. Open `/home` with your usual motion preference. Play the original project, switch to Agent and scroll normally. At the first chapter the four editor surfaces separate and the Runtime layer comes into view. Select one of the three tabs to hold it. Replay starts the sequence again.
2. At [Generate](#generate), let the five stills reframe and land in the editor. Each remains on the source row. The three Light study clips above them are the material being edited.
3. At [Edit](#edit), follow the cursor and the mink. Open **Transcript & score**. Choose **Beat-sync** to see the cuts at 7 and 19 seconds and the ending at 27. Play the 19 s cue and pause on the accent. Choose **Slowed**. The second boundary moves to 22 s while the needle stays on the score. The picture now runs to 28 s. The two versions use the same music level. You can compare them without loading any audio.
4. Open Vision from the final frame and use Back. Scroll up to compare each finished chapter and return to the original project. The links `/home#extend`, `/home#generate`, `/home#edit` and `/home#vision` also work directly. Add `?experience=agent` before the fragment to enter as Agent.
5. On a phone, start with the orange request. Look through the editor to the reply. Try the three tools above the explanation. The two arrows below them change chapters. Replay, Pause and Transcript control the example. With reduced motion, each chapter shows its final frame immediately. Choose **Show the steps** for a slideshow you can pause.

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

The chapter controller reads cached boundaries in one animation frame. A flick goes directly to its destination. On a return, complete snapshots replace intermediate steps. The first demonstration starts after the editor is ready and the panels have settled. The active exchange stays legible at large text sizes, with the full conversation and edit history available in Transcript. The [phone layout](#the-example-and-its-explanation) gives the editor, explanation and navigation their own places.

The brief had two different endings for the examples. The later direction in §10.1 asks for life at rest. In a first visit with motion enabled, the 3D view, Beat-sync and New model take 6.5 seconds each and repeat until the visitor chooses one. Keyboard focus also stops the rotation. Returning to the chapter shows the finished New model example. In the next two chapters, one movie plays at a time and the scripted cuts give way to a sequence of six changes to volume and transition length. Reduced motion keeps all three chapters still until the reader asks for the steps.

The stack uses transforms on the real panels. Its labels, waveform marks, human cursor and pixel character are in a flat overlay for legibility. The live Three view uses the three actual thumbnails and the same measured waveform as the timeline. It loads after scrolling settles. A matching SVG stays underneath until the first frame and serves as fallback for reduced motion, a failed import or a lost context.

The Beat-sync example traces a line between the right edges of Workflows and Audio analysis. The LTX example connects Runtime to the inspector. Both use the measured positions of their ports on the tilted layers. Short windows leave a gutter between the wire and the tool. A compact screen still gives credit to the community workflow and labels the install log as an example.

On tall desktops, two lines carry the previous request and reply into the next chapter. On a phone, a second request in the same space made it hard to tell which example was playing. Only the current request appears there now. The transcript keeps the earlier exchange in every layout.

The opening transition has two different starting points. In Agent the composer folds into the stack. In App the picture and inspector already sit in front. Both keep the three original shots visible. On the way back, the hero uses the positions where the panels landed instead of replaying the entrance. The outgoing illustration has a brief exit after its video or 3D camera has stopped. A rapid change of direction cancels that exit.

Selecting the active audience again used to take another snapshot of the entire screen. The invisible transition could intercept the next click. The switch now leaves the page alone if both the address and the visible audience already match. If an earlier change is in progress, a quick reversal still cancels it.

Slow-motion review exposed a reading problem between Generate and Edit. The background could lag several frames behind the text, making the dark heading almost disappear against a dark sky. The new transition moves the paper and the lettering on the same clock, skipping the middle tones where neither text color has enough contrast. A browser test samples the computed colors of the paper, heading and orange chapter label in each animation frame, going forward and back.

The palette could also reach the old editor before the new chapter arrived. At a chapter boundary the controller now applies both changes together. The color transition runs on the story and its labels, leaving the editor panels to manage their own colors. A test checks which chapter is visible in the first sampled frame with the new theme. In the [comparison of two production builds](performance.md#synchronizing-the-palette-and-panels), the median gap between the two document updates fell from 145 ms to zero at normal CPU speed. Slow frames still occur, especially under CPU throttling.

Before the phone redesign I recorded 16 round trips through the editor with native browser timing. Both audiences and both palettes ran at 320 × 693, 390 × 844, 1440 × 700 and 1440 × 900. Each went from the hero to Extend, Generate and Edit, then back through all three changes. Across 6,804 samples the four original panels and the first film clip stayed connected. The clip never restarted its entrance fade. The lowest computed contrast against the changing paper was about 10.4 to 1 for the heading and 5.71 to 1 for the orange label. An earlier run caught the orange label at 4.86 to 1. Both runs passed the 4.5 minimum. These are CSS measurements, separate from visual inspection of the rendered sky.

### The example and its explanation

![Earlier and current mobile layouts. On the right the request, five lake views and reply share the top of the screen. The chapter heading and arrows have their own paper at the bottom.](frames/phone-layout.webp)

A first-time reader should be able to follow a single example, understand what it demonstrates and reach the next one with one thumb. At the same instant on a 390 × 844 phone, the earlier layout on the left puts the explanation between the image and the request. The design on the right keeps the explanation at the bottom of the screen.

On a tall phone, start at the orange request and read down to the picture and reply. The tools, machine status or edit history sit with the reply. In a short landscape window the editor and exchange sit side by side. In either orientation, the lower sheet holds the chapter number, title and explanation. Its orange line marks the reader’s progress. The two links are real fragment links and have 44-pixel targets. A swipe updates the reading position. Following a link remembers the chapter the reader actually left, even after a swipe changed the view without changing the address.

The chapter anchors still take up real space on the page. A shared sticky area holds both the editor and the chapter in view. Only the current controls are interactive. Transcript opens in that same area, with the close button in reach. At large text sizes or when there is too little space for every line, the controls stay available while the text gets its own scrollable area. The layout measures a line outside that area to avoid measuring the effect of its own reflow.

### How the parts move

- **From the hero.** On desktop, the launcher travels into the chat header. The request and attachment unfold from their own corners. The chapter heading turns on the column’s left edge. On the phone, the callout lines retract, the title and switch travel together, and the still-live panels separate. The first tabs arrive after the timeline has cleared their space.
- **Changing tools.** The active selection moves under the tab names. The reply starts with a single speaker. The line in progress gives up its place to the answer without moving the mink. A tap during an automatic change chooses the completed example.
- **Generating the shots.** Three landscape prints above two become five upright prints. The source copy stays covered until the matching print has almost reached its slot. The counter, reply and pictures stop at the same instant when paused.
- **Changing the light.** The chapter number turns first, then the heading and description turn together. At the day and night boundary, supporting browsers open the new scene from the music row. The paper and the lettering stay together. A reversal can return to the live strip immediately. The transition does not intercept a tap.
- **Leaving the edit.** The earlier down arrow jumped 1,519 CSS pixels in one step on a 390 × 844 phone. The fragment change handler had been correcting the browser’s own scroll. The final arrow now uses that native scroll so the stage lifts with the sheet. A direct load, a keyboard jump to the beginning and reduced motion still go straight to their destinations. Back restores a paused cut. The editor stays mounted during the change to Vision.
- **Going home.** The active request and selected tool close in place, even when the direction changes before the first movement finishes. The brand row and switch come back with their heading. A test checks whether the switch can receive a hit from its first fully visible frame.

### Following the first message

Select Agent and tap **Add a 3D view of the edit**. The orange arrow fills the example request. Its words travel into the editor and stay above the same project as it opens into layers. This is a scripted message. The visitor can try the example without signing in or sending any text to a service. Scrolling past it also works.

The previous phone field looked ready for a message but could not accept one. On short screens, starting the animation before the top section had finished moving put the message up to 160 CSS pixels away from the words the visitor tapped. The new handoff measures the words after the browser lines up that section. At 640 × 360 the initial error dropped to 0.15 px. Reduced motion goes straight to the example.

Back returns to the card. Forward remembers the 3D example even when a previous visit had reached a different tool. Changing back to App during the scroll cancels the unsent request. Keyboard activation carries focus to the selected tool. The ordinary desktop editor keeps its own example conversation.

In the review kit, watch `film/Astrid-request.mp4` at four seconds. The phone uses a 390 × 844 viewport at twice the pixel density. The browser received two touch gestures. All 270 recorded frames are present in order.

I tested 100 sizes in each of three browser engines. Earlier, 39 of the 300 layouts clipped part of a line, and 20 more could scroll through spare padding. The line from the lower label crossed the result or request in 102 layouts. With larger, more tightly spaced type and a different route down the side of the card, all 300 showed the exchange without an inner scroll or an intersection. The request keeps a 44 px tap target. See `measurements/phone-opening.csv` in the kit.

### When the finger changes direction

Try the App and Agent switch, then press the other side before the first movement finishes. The editor stays live. The whole sentence rolls into its new position. The plus signs stay still while the callout names move. On a phone, the preview controls draw into the picture as the conversation opens. The editor remembers the angle it had when you pressed the corner mascot.

On desktop and tablet a page snapshot used to take over during this change. In tests with a mouse and touch, 13 of 54 presses reached an element behind the switch. With the movement on the live page, all 54 reached a button. The phone already stayed live. Each series covered the same six presses on three sizes in Chromium, WebKit and Firefox. The intervals varied. In a separate check, activating the mascot snapped the editor back by as much as 3.905 degrees. The revised editor kept both measured angles at the switch in each browser.

Watch the last letter in App. The two labels used to change color together at 140 ms, briefly losing strokes when the rounded selection was only halfway across a word. Each button now paints the part of the selection inside its own bounds. The lettering changes at the same edge as the fill, including on the way back. The two labels still have one accessible name each.

In the kit, open `measurements/Astrid-lettering.html` to compare the same 14 moments on three screens in each browser, in daylight and after dark. The moving edge has its own margin in this test. Of 161,629 points sampled on the rest of the lettering, 17,114 fell below a contrast ratio of 3 to 1 in the earlier frames. None did in the revised set. The test method and the individual samples are in `measurements/README.md`, `selector.csv`, `second-press.csv` and `tilt.csv`.

The bottom label points to the right in App and to the left in Agent. The orange line used to disappear as it passed through the words. It now draws back along its own curve, follows the lower edge with a short tail and extends beside the conversation. Reversing the switch starts at the visible part of that curve. In landscape the label leaves space for the launcher at the actual edge of the timeline.

Watch `film/Astrid-switch.mp4` at 0.8 seconds and look at the same frames in `measurements/lower-label.csv`. The previous line lost opacity in 48 of the 96 moving frames. The new one stayed opaque. Checks on each frame also covered a 320 × 568 phone, a 640 × 360 phone, an interruption and four taps to open or close the explanations. None of the sampled paths crossed the text area of the lower label, the result or the request.

### Opening a note on a phone

In `film/Astrid-notes.mp4`, the same four taps hit the same points on two 320 × 568 screens. The small rings show the touch positions. I held each result a little longer so you can read both sides. On the right, the list opens above the lower label. The request makes room for the note while both speakers stay on screen. Tap the same spot again to close it. If you have tabbed into a tool link, Escape returns you to the button that opened the list.

The old close button moved as much as 111 CSS pixels. A second tap at the same point missed it in all 39 layouts in `measurements/disclosures.csv`. The open note also left a strip of the request exposed in 33. The revised button stayed put and closed the note in all 39. No strip of the action remained.

Try changing from Agent to App with the list still open. The title now stays on the lower edge as the tools fold behind it. The conversation starts from its shortened height. You can tap again partway through and follow both pieces back.

A touch in the middle of a paragraph used to close the note. In 67 of 117 cases it also switched the page to App. The first fix stopped that switch but left 25 touches redirected to the nearby button. I gave the text a place to receive focus without adding a Tab stop. All 117 taps now stay on the words. See `measurements/note-taps.csv`. The first tap on the editor background closes an open note. A second brings App forward.

If the touch becomes a scroll, keep the note open. I swiped from the edge of the editor in Chromium on three simulated phones. Previously the conversation grew by 80 to 92 CSS pixels on the way out. Now it starts moving at its existing height, without revealing the request again, and the same note is still open when you scroll back.

### Returning from Vision

Open Vision, scroll down until the header shrinks, then tap the mascot. The earlier 220 ms dissolve put both pages of text in the same place. Now the top edge of Home comes down over the old page while its saved reading position stays fixed. The mascot moves once. On phones the section names tuck away, the wordmark opens beside the mascot and the social links come in after the old menu clears. Returning to the final chapter keeps the lift of the page and the focus on its Vision link.

### When the phone turns

At seven seconds in the first recording of the live phone view, an orange strip briefly crossed the toolbar. On the way back at nineteen seconds, the opening headline covered the edit. The displaced text belonged to the homepage. Its resting place was below a tall screen and above a short, wide one. Changing orientation set off a transition between those two points, right through the editor.

The existing resize pass now places the opening title, buttons and backdrop at the new edge while it fits the panels. The ordinary entrance and return still travel. In three browsers, the opening elements entered the visible area during 27 of 60 changes in the first build. They stayed clear on the same 60 changes after the fix and in 300 further checks. These are measurements of boxes within the visible part of the grid. A second element could cover part of a box. The browser test pauses before the fifth picture appears, turns the screen both ways and checks that the reply waits for that last picture.

In the review kit, watch `film/Astrid-turn.mp4` or open `Astrid-pocket.html` and turn the example yourself. The film follows one editor through two turns without a cut. The phone switches orientation at frames 210 and 569. The request, strip and reply are within one CSS pixel of their new positions on the first frame of each orientation. All 840 frames were compared at reduced size, with 33 additional comparisons at full size. The original score accompanies the film. On the site you choose when to play the music.

The phone viewer’s own chapter list also follows the scroll path between Edit and Vision. Every one of the 18 outward and return trips recorded an intermediate position. The 18 reduced motion trips went straight there. See `measurements/rotation.csv` and `measurements/vision-link.csv` in the kit.

### An earlier experiment with spacing

We asked three more Astra Max reviewers to stop between chapters. One chose the last sliver of “Your machine” disappearing behind the editor. On a 390 × 844 phone, 470 pixels separated the bottom of the readouts and the top of the next chapter label. That is more than the height left below the pinned stage. It was possible to stop on a nearly empty screen.

![The left phone shows only a sliver of the outgoing card and empty sky below the editor. On the right phone, both machine readouts and the entire next title are in view.](frames/phone-handoff.webp)

Both images show frame 81 of the same scroll gesture during the earlier spacing study. The first attempt is on the left. The two chapter anchors are closer together in the revision on the right, so the same gesture moves fewer pixels.

We tried four intervals and gave both chapters the same space behind the pinned editor. The gap fell to 137 pixels. That let the reader see the next title sooner but left open the question of which message went with which picture.

A reviewer could tap the next transcript before its scene had taken over. The final design keeps one set of controls active. Turning to landscape keeps the selected control visible. The comparison above documents the intermediate experiment.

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

The first 24 scroll positions I sampled passed in all three engines. Checking the 25 I had skipped caught a different problem one step into Extend. At 17:45 UTC the 11-pixel “Scripted demo” label crossed the rim of a cloud. Three sampled pixels in WebKit and six in Firefox fell below 4.5 to 1. The minimum was 4.494 to 1 in both engines.

The small orange labels now borrow more of their highlight color as the page approaches dusk. The sky at the weakest point stayed at RGB (81, 80, 106). The letters changed from RGB (255, 181, 125) to (255, 209, 171). At that same point both engines now measure 5.53 to 1.

I checked the production build in Chromium, WebKit and Firefox at the same four hours. At 1440 × 900 and 390 × 844, I sampled all 49 positions from Extend to Vision. Those 1,176 views covered 10,417 regions of visible text. With reduced motion, I also checked each of the four chapters at five sizes. Those 240 views added 1,724 regions. The lowest ratio was 4.63 to 1 for small type and 5.21 to 1 for large type. These measurements cover selected text over the sky, including headings, descriptions, labels, controls and the caption below the edit.

Two browser tests now check the Edit paragraph at dawn and the Extend label at dusk. Each hides the text without changing its layout, captures the composited sky and compares the text color against every pixel of the rectangle. Both require at least 4.5 to 1. Before the color change the new test reproduced the 4.494 reading twice in WebKit. These checks cover selected conditions. A different hour, position or device can give a different result.

### A change of light

At the boundary between Generate and Edit, the page used to change most of its brightness in one frame. The revised sky passes through peach and indigo as you approach the next title. The orange type gets darker against peach and lighter against indigo. The text changes from dark to light or back again as the editor changes chapters. The clips keep their original colors.

I recorded the same gesture twice at 30 frames per second in Chromium. I applied the lighting from `319f5c688` to the current layout for the first take so the two recordings would agree on all 344 screen positions. I sampled every fourth pixel along each axis and averaged the relative luminance of the whole picture. These are the largest changes between consecutive frames from 16 frames before to 24 frames after the lettering changes. Relative luminance runs from zero to one.

| View | Direction | Earlier | Revised | Reduction |
| --- | --- | ---: | ---: | ---: |
| Desktop at 20:30 | Into Edit | 0.6504 | 0.3622 | 44% |
| Desktop at 20:30 | Back to Generate | 0.7420 | 0.3614 | 51% |
| Phone at 10:30 | Into Edit | 0.6629 | 0.3316 | 50% |
| Phone at 10:30 | Back to Generate | 0.5734 | 0.3133 | 45% |

Pausing the light at six positions on each side of the change exposed a caption that reached only 3.30 to 1. I adjusted its ink and repeated the screenshot comparison against the rendered background. Across 2,160 text regions in Chromium, WebKit and Firefox, the minimum was 4.71 to 1. The caption stayed at or above 5.17 to 1.

I also tried stopping short of the boundary, crossing, turning back and returning to the same title from lower in the chapter. In all six original 390 × 844 phone trials the sky stopped halfway on that return. The controller now waits for the current heading to pass before anticipating the previous one. All twelve desktop and phone trials finished in the right palette. The computed contrast of the heading and chapter label against the page stayed above 4.98 to 1 in 2,092 samples.

### The first visit and the way back

The hero could finish loading with a WebKit resize warning. I traced the first two layout notifications. On the first one the page, the grid and all four chapters measured zero by zero. Reading the grid height at that moment forced another layout within the same delivery. The observer now waits for an actual box before it takes its first measurement. Later resizes still fit the panels before the next paint.

The earlier build raised the warning on all four WebKit visits in the side-by-side comparison. Removing the page itself from observation also raised the warning in both trials. Waiting for the first real measurement passed twice, as did waiting another frame. I chose the first so that a measurable page never has to wait for the next frame. The revised build and its single-file export passed twelve fresh starts across a 1440 × 900 desktop with reduced motion and a 390 × 844 phone with motion. The keyboard test also checks for page errors as the hero opens.

The hero already had a way to soften the sky behind the title. Comparing the painted layers on first arrival and on return exposed a timing issue. The sky had tried to locate the heading before React attached its reference. On first entry the moon and clouds kept their full detail behind the text. On return they softened. In one 1440 × 900 Chromium sample that changed 2,898 of the 39,184 cells in the moon layer.

The hero copy now mounts before the sky registers its reading area. The drawing stays behind the text. Only changes in the copy need to update the reading area. Playing a clip in the editor no longer triggers those checks.

I saved the sun or moon layer and both cloud layers from the original return position. I compared the new first visit with those images at 20:30 on desktop App and 10:30 on phone Agent. I checked the worker, a browser refusing to create it and a failed download of its script. All 18 combinations in Chromium, WebKit and Firefox gave identical images. I excluded the twinkling stars from that comparison. The unit test holds their tick constant and compares all four layers.

With motion enabled, each browser kept the same worker while moving between Home and the chapters. After the mink’s full-day replay on desktop, after scrolling back on both screens and after turning on reduced motion, the same three layers matched again once the last update was visible. A timed WebKit screenshot caught one update in flight when returning to the top. I repeated the check after that update and sampled five times over the next 2.4 seconds. All five images matched. Turning on reduced motion retired the worker. There were no soundtrack requests or uncaught page errors.

### The sky after a resize

After resizing a wide window and returning to Extend, Linux WebKit sometimes drew a stretched film thumbnail behind the headline. Reading the sky canvas confirmed that its pixels differed from the ones the renderer had supplied. The film and the timeline could both be hidden and the error remained.

The sky consists of four small pixel grids. Both the main renderer and the worker now request software storage for those grids on first use. The change is confined to the sky. Across ten window sizes, the brightness check flagged 21 of 80 screenshots with the original settings and none of 80 with the new setting. A browser test also checks that the wide sky retains transparent pixels after the reader visits Vision, resizes and returns to the model tab.

The drawing cache now remembers the 20 cloud outlines for one position of the sky. Each cloud keeps its own shading and can still thin out independently where text appears. The disc coverage is shared across the four layers. The cache also tracks whether the sun, moon and surroundings are visible. Before that correction, turning off the active moon in a cached frame left it on screen. The [drawing and scrolling measurements](performance.md#drawing-the-sky-once-per-position) separate the time spent drawing pixels from the time the browser takes to show a frame.

### System colors and focus

On the opening preview the white jump icon could disappear against a pale frame. Both controls now have a dark backing. The keyboard ring follows the button and stays clear of the picture. The jump and play targets are 44 and 48 CSS pixels square. Their centres stay on the preview even as it tilts.

Under reduced motion, moving focus to Agent could turn it orange while App was still selected. Focus now draws a ring. When system colors replace the fill, the underline stays on the selected word until activation. The new keyboard check caught the earlier problem in all three engines. The fix passed across eight browser layouts. I also checked 80 states with reduced motion, system colors, larger lettering and extra spacing.

A frame-by-frame check with system colors exposed a second transition inside the player. The outer controls were already hidden and inert. The inner bar inherited that visibility change and animated it, so its original play button could stay on top of the rearranged editor for a few frames. The bar now skips that transition outside the hero. An end-to-end test checks its visibility on the first frame of Extend and verifies that the controls still work on return.

When the browser replaces the orange fill in a high-contrast palette, an underline identifies the selected example. A separate ring shows keyboard focus. The decorative sky steps out of the way while the chapters are being read. The original hero keeps its sky control.

The hero keeps its original heading in the accessibility tree when the other controls are offscreen. Each chapter has a level-two heading. Keyboard users can move through the examples, step through an edit, visit the transcript and return to the hero. An empty sticky footer in the read-only editor used to cover part of the source row at tablet widths. The close-up hides that footer and uses actual 68px rows above 640px. The hero keeps its 52px rows.

A visitor using reduced motion can play each demonstration as a slideshow. In all three browsers, resuming with Enter used to leave keyboard focus on the document body when the final slide removed Pause. Focus now returns to **Show the steps** only if it was still on the disappearing button.

I tested that sequence in the three chapters on desktop and phone with Chromium, Firefox and WebKit. All 18 runs returned focus to the visible replay button. I also moved on to the transcript during the first slideshow on each screen. All six runs left focus there. These are keyboard checks and a review of what the page exposes to assistive technology. I have not listened to a live screen reader.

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

Rotation used to turn a paused edit into a different chapter. The controller now remembers the reader’s progress in the current chapter and maps it to the new layout. When only the height changes, it follows a chapter anchor only if the reader was already there. A moving address bar is otherwise free to scroll. Rotating during an edit also used to animate all the panels again. During a resize the panels now take their new positions immediately. A resizing timeline fits its 28 seconds before the browser paints the row. This keeps the fifth source clip and the mink inside the panel. On returning to the hero the original zoom and scroll position are restored.

A narrow phone can receive its width before the editor replaces the desktop labels. The ordinary minimum zoom left the last cut 28.46 CSS pixels outside a 320 × 568 phone. On expanding back to 1440 × 900 the cut briefly stopped 503 pixels short. Both happened on all eight WebKit round trips. The read-only presentation can now zoom out further during that one layout. It fits again when the label column changes. On the next eight round trips the cut stayed between 4.24 and 5.86 pixels inside the row across all 453 samples. The installed editor keeps its original zoom limits.

A second rotation check caught a timing issue. The illustration had measured its panels while the sticky grid still used the previous orientation’s origin. Turning from 844 × 390 back to 390 × 844 put 12.69 pixels of the timeline below the stage. Turning the other way could place the entire timeline above it. The controller now updates the pinned edge before the panels measure. It still waits for the viewport to settle before selecting a chapter.

The test now checks all four edges. Its two shortest landscape sizes also move the illustration without resizing any of its panels. A window resize listener handles that case. Ordinary panel resizes stay with the existing ResizeObserver so the clip boxes and their markers can finish fitting together.

I repeated a 20-size sequence twice in App and twice in Agent in each browser engine. All 240 changes kept the paused chapter and edit step. I checked the next five rendered frames after each change. In those 1,200 samples the greatest overhang of the timeline or last lake clip was 0.10 CSS pixels. The cursor and mink reference for the last clip stayed within 0.50 pixels of its edge. The panel’s top stayed within 1.74 pixels of the intended position.

A change from a wide laptop to a landscape phone can move the text even though the orientation stays the same. In the first Chromium run, eight of 72 changes took the visitor out of Edit. Tracking the width fixed the chapter, but WebKit lost 23 pixels of reading position as it rounded down on each trip. The controller now remembers the requested fraction until the visitor scrolls away from that pixel.

I repeated the sequence at the chapter heading and 65 pixels below it in each engine. A fixed delay could expire before WebKit delivered the resize event, so the final check also waited for four animation frames. All 216 changes kept Edit selected. The largest error at the heading was half a CSS pixel. Every return to the desktop in the second run put the text back at its original offset of 65 pixels.

The panel bounds hid one more problem. During 71 of 72 changes from desktop to phone the entire timeline briefly left the window. Its contents still fit. I put an IntersectionObserver on the timeline and the last cut, then repeated the same 144 changes in both directions. Neither left the window. The page now restores the reading position as soon as the chapter moves, then checks it once more when the viewport settles.

The timer, animation frame, resize event and layout observer agreed on the window size in 7,443 of 7,495 samples. The timeline, last cut and fifth source stayed within bounds in all 7,491 samples that matched the latest animation frame. One of the four other samples reported overflow. In that Firefox reading the timer saw the new 844-pixel window while all three rendering signals still described the 1440-pixel view. The next frame fit. These are browser geometry checks. They cannot establish exactly what appeared on a physical display.

The five lake clips fill 25 of the 28 seconds. The extra three seconds on the music lane are intentional. The unused scrollbar on the right was a different matter. During the demonstration, Chromium reserved a 15-pixel gutter. WebKit showed a horizontal bar in landscape. The tour now gives that area to the score. At 1440 × 900 the right margin after the music fell from 23.41 to 5.86 CSS pixels in Chromium. I checked the strip at all three sizes across all three engines. The hero and the writable editor keep their original scrolling behavior.

A rapid reversal exposed another edge case. When a 320 × 568 phone expanded to 390 × 844, an immediate jump to Edit reached the right anchor at 2,208 px. The next layout pass incorrectly restored Vision at 3,277 px. The controller now respects a jump to another anchor or to the top during the two resize frames. It still restores the original position if the browser simply reached the bottom of a shorter document. The unit tests reproduce both missed jumps and the shorter page.

I then ran 24 routes across Chromium, WebKit and Firefox, combining direct finale entry and a full visit, phone and desktop, and both motion preferences. The same mounted editor survived all 96 returns to Edit. The waveform was present every time. The largest panel overhang was 0.1 CSS pixels across the 96 returns and 144 observations during the finale. The observer measuring the stage stayed connected throughout the reversals. In the 12 visits starting from the hero, its timeline returned to its original scale and position.

## Generate

The five dawn scenes are original illustrative artwork with animated water and atmosphere. Each has a wide and a portrait WebP plus a five-second, silent, 360×640 H.264 file at 24 fps. Each new destination is measured on the adopted timeline itself. A dashed line and a pulse connect the card to that slot. The ambient sequence plays one muted video at a time. Broken video keeps its poster. A skipped chapter adopts all five sources at once.

The phone puts Replay, Pause and Transcript at the top of the example. In the first design the cloud results moved the playback controls by 39.6 CSS pixels at 390 × 844 and 149.8 at 320 × 568. The controls now precede the request. Local and cloud status sit together below the reply. The disclosure stays in the same row as the controls throughout.

Before the first cloud request, the readout says “Standing by”. The cloud side counts completed clips while they land. The final reply waits for the last arrival. Rotating a paused phone preserves both the animation and that same reply. A test pauses on the fifth picture, turns the phone twice and samples the visible frames before allowing the exchange to finish.

The accompanying review kit includes the artwork generator and the five scene settings. A second render reproduced all ten stills and five movies byte for byte.

A network interruption during recording exposed a separate failure. When the stills were also unavailable, four cards showed broken-image symbols after the first video resumed. Five small versions of the wide originals now travel with the editor stylesheet. Each is 160 × 90 and the files total 9,006 bytes. A slow or missing file leaves the correct skyline on each shot in both the tray and the source row. With all ten WebP and five movie requests returning 503, the three browser engines kept the pictures. Restoring the connection and replaying loaded all ten full-size stills and resumed the movies.

Returning from Edit exposed a different failure. In a Firefox trace, five landscapes stayed at preview resolution after the connection recovered. The browser reported image errors without making fresh requests for the files that the timeline also referenced. Each visit to the page now remembers which images failed. Replay or a return to Generate requests a new URL for just those images. Pausing, changing steps and rotating the videos leave the URLs alone. The portrait and its video poster use the same file.

The regression test brings back nine of ten files and keeps the second landscape offline. On the next visit, only that image gets a second retry. All ten originals decode. The test passed three times on each of the eight production browser profiles below.

WebKit downloaded the same files on every pass through the five movies. The tray now fetches each movie when it first plays and keeps the five short files only for the current demonstration. The largest is 375,608 bytes. The browser has to receive the whole short clip before playing it, so a slow connection can show the poster for longer. Pausing leaves the current frame in place. Leaving, replaying or switching to reduced motion cancels the requests and releases the temporary URLs.

In one run the browser reached 4.999999999 seconds of a five-second clip, then stopped without reporting the end. The tray now sets a timer for the remaining playback time plus 150 ms. Usually the native event arrives first. Either way only one clip plays. A separate limit of eight seconds covers the case where playback never starts.

## Edit

The example is intentionally read-only. No model is downloaded, no upload starts and the site makes no claim to have measured the visitor’s GPU. The demonstration uses the approved model names and labels the results as simulated. The source track stays unchanged while the first three clips and the music level change. As the pointer approaches, the mink lands on the fifth lake source. The next request names Beat-sync and the three Light study clips. The two authors share a visible history separate from the editor's undo stack. Extra mixes vary the level and fade, then restore the finished edit.

Sound generated the example score. A three-second pickup from the same recording precedes the first 25 seconds. The finished file is a 28-second stereo MP3. All waveform views share its 100 ms peak envelope. The registered hashes are checked against the shipped files. The paused hero keeps its previous player configuration during the edit. The public host supplies the measured envelope only for matching audio bytes. Loading the score requires an explicit playback gesture. Leaving the edit, closing the transcript or hiding the tab stops playback.

The sound follows the native audio clock, independent of the demonstration clock. On WebKit, pressing Space again after a seek could produce a waiting event while the clock continued to advance. No further playing event arrived. All three accents disappeared after that sequence. The indicator now checks the following frame and, if the clock has stopped, waits for media progress without polling. A regression test covers each path. I repeated six cues on a phone and six on desktop in each of the three browsers. All 36 reached the right marker, including 18 keyboard pauses and resumptions.

The short excerpts in the review room had a related problem. WebKit could play an excerpt without resolving the promise returned by the play command. The first attempt marked 9 of 27 beats. Reading the playback time independently marked all 27 and stopped each excerpt about 850 ms after the accent.

The Beat-sync exchange was checked when the two-second thinking interval ended and its reply had come into view. In Chromium and WebKit, the request, reply and controls stayed in order at ten sizes from 320 × 568 to 1920 × 1080. The settled bubbles had at least ten CSS pixels of clearance. On short screens they scroll in the page.

The editor, original hero footage, palette, typography, pixel art and Vision content come from the existing product. The examples and proposed timing are illustrative. No live Flux, Wan, LTX or rented GPU job was used to make the readouts.

### When an edit becomes history

Pause as the cursor leaves the first shot. You can see the gap you made. The earlier version sometimes credited Astrid for closing it while the clips were still sliding into place. It could also ask you to trim the opening after you had already done so.

The request now stays in place. The reply waits for the two clips to meet. History holds the preceding entry for 600 ms on a hand edit, 820 ms when Astrid slides a clip or adds a crossfade, and two seconds on the three beats. Pausing or hiding the page stops the countdown. On a phone with space for just one line, the next entry replaces the earlier one without fading through blank space. Reduced motion and visits to a finished edit show the result immediately.

I followed the first six edits in Chromium, WebKit and Firefox at 1440 × 900, 390 × 844 and 844 × 390. Each build had nine visits. The kit includes the samples in `measurements/history.csv` and the checks in `measurements/check.py`.

| Observed during playback | Earlier | Revised |
| --- | ---: | ---: |
| Animation frames sampled from the first trim onward | 6,762 | 6,693 |
| Credit before a cut reached its position | 554 | 0 |
| “Waiting for your trim…” after the trim was credited | 849 | 0 |
| No visible History entry | 310 | 0 |
| Confirmation of closure with a gap still open | 0 | 0 |

Counts can overlap. The position check allows 40 ms on the timeline and skips the volume change, which has no moving cut. The request and controls kept the same vertical position through the trim and the slide in all nine revised visits.

The longer answers we tried first pushed the controls down roughly 17 pixels on 54 of 396 layouts. Seven phrasings for each of the two answers went through 44 window sizes in each engine. “That’s 26s of video” distinguishes the last frame from the end of the music. “I stretched 9s of footage to 15s” explains why the middle shot grows by just three seconds. The speed and transition length fit together on the line beneath it.

At 230 and 231 pixels of available column width, the word “retime” still forced the transition label onto a second line. The more precise “0.6×” fits. I measured all three conversations at every whole column width from 230 through 524 pixels in each engine. All 2,655 sets of exchanges kept the same height as their messages changed. This check varied the column inside a phone layout. The full window tests also cover the desktop view with a previous exchange visible.

### Following the blue block

In the hero, two of the original thumbnails show nearly the same thing. The orange disc already covers one end of the blue block. A reviewer could read the crossfade length but had trouble imagining the dissolve.

The 3D panel now shows Passing shapes two seconds into the original Light study clip, when the two objects are still apart. There is room for the same frame on a narrow strip. When a second frame fits, the blue block meets the disc on the right. Wider strips fill in the approach. At the end of the cut the objects overlap, just as they do in A quiet finish. The hero keeps its original media and thumbnails.

These stills come from `public/astrid/light-study/passing-shapes.mp4` at 2, 5 and 8 seconds, all inside the retained nine seconds. The 360 × 203 WebP files match the original thumbnail dimensions. Their names in `src/pages/Home/journey` give the source times. The strip takes the last whole multiple of a frame that fits, using CSS rounding. Browsers without that function keep the opening view.

I used the production stylesheet to draw 132 strips at four row heights and eleven widths in each browser. The widths include both sides of the two and three frame thresholds. The middle three rows of pixels in each strip showed the expected number of discs and blocks. Whenever two images fit, the shapes began apart and finished together.

### Changing the sample

The clip names, shots, timing and edit instructions are written for Light study. A different public example retains its own provider and registered assets. A future project that replaces Light study will need its own chapter script, edit points, thumbnails and camera composition.

## Verification

The production build passed the repository’s JavaScript budget and the check for remote fonts and scripts. All 1,140 tests in 90 selected files passed under Node 20.19.4 with two workers. They cover startup, Home, the journey, public entry classification, preview playback, waveform selection, media policy, provider adoption and timeline persistence. A recovery timing assertion had failed in an earlier run during a simultaneous build and under load on the original branch. The current run included a simultaneous build. A separate set of 61 tests passed for the Vite configuration, bundle budget and audio analysis. The six Time of Day control checks and 10 Node package integration checks also passed.

The app’s TypeScript check reported the same 12 diagnostics as the source pin. ESLint on changed files reported seven existing issues, six in `useTimelineSave.ts` and one in `useTimelineState.ts`. The new capture scripts and journey browser spec passed their separate lint and TypeScript checks. Stylelint 16.23.1 found no violations in the new chapter styles. It reported the same attribute selector in `PublicAstridShell.css` at line 813 in the original and line 829 in this revision.

See the [performance report](performance.md) for the comparison with the starting build, animation measurements and remaining constraints.

### Browser checks

The repository’s default Playwright configuration passed all 64 checks with the local Chromium executable. That run started Vite in test mode and the repository’s fake Runtime on fresh ports. It included the editor warm-up and 21 cases each for desktop, tablet and phone.

The production run passed 168 cases. Each profile ran nineteen journey tests and both Home and Vision round-trip tests. Chromium covered 1440 × 900, iPad Mini, iPhone 13 and 375 × 667. WebKit covered iPhone 13 and iPad Mini. Firefox covered 1440 × 900 and a touch-enabled 390 × 844. These are emulated layouts in Linux browsers. The journey tests also set specific viewports for returning to a 390 × 844 phone hero, scrolling through an 844 × 390 landscape hero and rotating during a paused edit.

The tests cover editor identity, playback continuity, changing motion preferences, keyboard traversal in both directions, jumps, pause, replay, browser history and audio loading. They match the five source IDs on the timeline to the actual posters inside their clip boxes. They also check the restoration of the original project after leaving the last chapter.

A keyboard test originally counted buttons inside the closed transcript as well as the visible control. It now checks the expanded state and actual focus separately. On a narrow Firefox page, a long transcript introduced a second tab stop before Close. Five consecutive attempts missed the button. The button now provides keyboard entry to the scrollable transcript. All five retests reached it on the next Tab. Page Down moved the transcript alone. Escape returned focus to the disclosure at the original page position. The same test passed on a Chromium phone and a WebKit tablet.

On the emulated WebKit phone, a color test that opened `/home#generate` occasionally timed out. In one of seven instrumented runs, the browser scrolled from 1195 to 2301 CSS pixels and returned to the starting anchor before the first sampled frame. The page stayed on Generate. The color test now enters through Home and scrolls through Generate to Edit and back. Seven consecutive runs passed with the same 20-second limit per direction and minimum contrast of 4.5 to 1. Failures report the chapter, frame count, scroll position and colors.

I separately tested direct links with Page Down and Page Up on that WebKit profile. All nine visits reached the neighboring chapter and stayed there. Those visits covered all four anchors and included six trips from Generate to Edit, split evenly between App and Agent.

Another WebKit run showed why keyboard and pointer input need to be tested together. Opening `/home#extend`, clicking the 3D tab and immediately requesting Generate could bring the page back to Extend. In a trace, the scroll position went from 146 to 1,214 and back to 146 before the next animation frame. The page made only one scroll request. With the pointer focus still on the tab, WebKit could also ignore the first Page Down. Both WebKit profiles reproduced that last issue.

I compared the same button on a plain page, an entry through Home and a direct chapter link. The last case was sensitive to when the editor appeared. Once the editor is visible, the page confirms the browser’s current scroll position if the opening chapter is still aligned to the viewport within one pixel. This leaves the address and native key behavior intact. It does nothing if the visitor has moved on.

The browser suite now tests the first Page Down after a pointer click and checks that the original address survives. The failure test follows the links from Extend to Generate and Edit. It checks each new address and all five failed requests. Both tests and the expanded rotation check passed in all eight development profiles. Other tests still use immediate programmatic scrolls, including a fast reversal during generation.

On the production build the first Page Down on the WebKit phone moved 531 CSS pixels after a click, a keyboard activation and a focus change. The plain page and an entry through Home moved the same distance. The wider layout moved 576 pixels on the first press. In six further runs I repeated the fast jump from a focused 3D tab without changing the address. All six stayed in Generate and reached all five failing video requests.

An additional 16 production cases passed. They covered mobile capability cards, desktop player geometry, landscape tablet height, direct entries, retained state, example loading, headline wrapping, repeated Vision trips and the scrolled header. The editor loading and wordmark tests also passed against the development server.

The integration test now recognizes both the source modules served by Vite and the filenames emitted by the production build. It still checks that a direct Vision entry fetches neither the full editor nor the example project and that Home fetches both. The return test waits until the Vision link receives pointer events after an audience switch. It checks that Home starts at the top and that the mink, wordmark and beta badge return together from a partially or fully scrolled Vision page.

The capture harness fixes only the wall clock so that the sky is repeatable. Browser animation frames, media playback, scrolling and timers retain their native timing. The harness takes its 2× stills before and after the recording. A device-scale screenshot during a screencast could enlarge the last frame on a phone. The default development server is probed at its root because Vite can treat a request to `/home` without an HTML Accept header as a Linux directory read. Browser navigation still exercises `/home`.

Three tests deliberately break part of the demo. When WebGL is unavailable and all five MP4 requests fail, the three Light study images remain visible in the diagram and all five lake posters stay in place. When the score returns a 503, the transcript shows the three beats as text. Restoring the connection and selecting a beat plays the track without leaving the transcript.

![Generate while waiting for the editor. On the left all five spaces are empty. On the right each space shows the correct small image.](frames/phone-slow-connection.png)

The third case combines two failures. The editor is still loading when all ten requests for the full-size lake pictures fail. The little previews used to arrive in the editor’s stylesheet. The gallery now owns the five 160 × 90 previews, so they appear even if the editor never arrives. On a return visit the gallery retries just the failed images. The test fetches and decodes each preview while the editor request is still on hold. It then restores nine images on one visit and the last on the next.

A missed click in WebKit once left the transcript closed. The playback checks wait for the real editor, open the transcript and verify the Play control. Five consecutive attempts on the phone passed the recovery test.

I also tested Enter at the instant the 19-second cue appeared. WebKit could still mark the open paper as hidden for one frame. It left focus on the disclosure, so pressing Enter closed the transcript. The paper now delays hiding only when it slides out. I saw the failure on both phone and tablet before the change. After it, the first available cue accepted focus and Enter handed playback to the native controls. The 24 checks covering this sequence, the return to chapter controls and changes of motion preference passed across all eight browser profiles.

I checked the live Vision feed independently of the page shell. The default headless Firefox profile did not recognize the cloud proxy's certificate on either build. I repeated the test with a temporary profile using the machine's existing trusted certificates. Chromium, WebKit and Firefox each received HTTP 200 on the original and new sites. All six visits displayed the published title and attribution after loading, without warnings. The product's network code and certificate verification are unchanged.

### The cuts on screen

Astra Max 29 noticed that the original editor could finish trimming while the pointer was paused. The browser test now pauses at the start of the actual width transition, waits for the pause to take effect and compares positions 720 ms apart. The whole trim takes 520 ms. Hiding the tab uses the same mechanism.

Even a perfectly still pointer can be in the wrong place. A 0.064-pixel change in the pressed cursor on WebKit led to a closer check of the point where it touches the clip. In four trials on a busy emulated tablet the two animations had stopped on different frames. The largest gap measured 35.88 CSS pixels. The cursor now follows the visible clip edge with a ResizeObserver during both trims. There is no separate animation clock for its horizontal position.

The test also seeks the paused clip to 48 and 260 ms, leaving the pointer untouched. It allows half a CSS pixel between the clip edge and the pointer anchor. Before the fix the first seek left gaps of 17.89 pixels on Chromium desktop and 3.60 on WebKit tablet. The corrected test passed across four Chromium profiles, two Firefox widths and three runs on each of the two WebKit profiles during development. These are deliberately selected frames. The preceding 720 ms check uses real time.

I also measured both trims during uninterrupted playback at 1440 × 900, 768 × 1024 and 390 × 844 in all three engines. Of 4,962 measurements after rendering during those steps, 411 captured a width transition in progress. The largest distance from the cursor anchor to the clip edge was 0.0155 CSS pixels. I measured both elements on the same frame. Sampling was sparse in software WebKit, with five to eleven moving frames per trim. The separate paused test checks intermediate positions even when a machine misses those frames.

The trim test uses a 1× device scale. At 3×, Linux WebKit sometimes delivered the first transition event after the trim had finished. See [the rendering limits](performance.md#webkit-at-phone-resolution) for the separate performance issue.

The renderer’s frame math and the physical clip boxes were checked separately. I measured both ends of all three film clips relative to the 28-second music lane. Across seven states on Chromium desktop, Chromium phone and WebKit phone, the largest error was 0.019 CSS pixels. The cursor and mink targets were within 0.45 CSS pixels of the corresponding clip edges. The five lake clips stayed fixed.

| Action | First light | Passing shapes | A quiet finish |
| --- | --- | --- | --- |
| Open the original project | 0–8 s | 8–20 s | 20–28 s |
| Shorten the opening | 0–6 s | 8–20 s | 20–28 s |
| Close the gap | 0–6 s | 6–18 s | 18–26 s |
| Snap to the score | 0–7 s | 7–19 s | 19–27 s |
| Lower the music | 0–7 s | 7–19 s | 19–27 s |
| Keep the first 9 s of the middle shot and play them at 0.6× | 0–7 s | 7–22 s | 22–27 s |
| Extend the ending | 0–7 s | 7–22 s | 22–28 s |

The last shot ends at 26 seconds when Astrid closes the gap. The music runs to 28 throughout. For the later retime, the middle shot uses the first 9 of its 12 source seconds. At 0.6× those 9 seconds occupy 15 seconds on screen, from 7 to 22. The 1.5-second crossfade uses a 45-frame pre-roll. Subtracting it again from the last shot’s start would move the cut off its target. The retime changes the picture only. The score keeps its two internal accents and its final accent at 7, 19 and 27 seconds.

### Layout and accessibility

The table includes tests made during development. The early phone layout put the conversation below the explanation. Its spacing, wrapping and first-entry measurements describe that version. See the [phone reviews](design-review.md#the-pinned-phone-example) for the later changes.

Two checks target the handoff itself. I delayed the film strip’s transform to 3.2 seconds and moved to each next chapter as soon as the page marked the previous one settled. A timer alone missed the start of seven of twelve moves, with a worst jump of 17.805 CSS pixels. The controls now wait for the actual transform as well. Across the same twelve changes in Chromium, Firefox and WebKit, the first box matched the preceding one in position and size. The kit includes all 24 readings in `measurements/strip-positions.csv`.

The other check watches the zoom applied to the footage. On an immediate jump to Edit at 390 × 844, the last box used to extend to 954 pixels in a 377-pixel row. The same measurement in the first layout after the fix put that edge at 377 pixels. Across all six returns to the opening project on desktop and phone, the first clip regained its original width in the first layout. The Tools and Generate chapters still ease their clips into place.

| Check | Result |
| --- | --- |
| Workflows → Audio analysis and Runtime → inspector | A second sweep checked both paths at 44 sizes in Chromium, Firefox and WebKit. All 264 routes cleared the card. Even at 279 pixels wide, the community credit and the illustrative install label remained visible. The largest endpoint error was 0.8 CSS pixels. |
| Enter Generate and Edit, then replay each twice | I sampled 6,065 frames across 36 handoffs, including a pause during each second pass. All 12 pauses held the earlier exchange. No earlier line obscured a new request. |
| Wrapping a conversation | At 44 sizes per browser I substituted each scripted exchange into the corresponding live layout. In all 396 chapter layouts the controls stayed at the same offset across the requests and replies. |
| Playback controls during generation | Nine full sequences at 320, 390 and 768 pixels showed zero movement of the controls or the next chapter anchor between steps. This covers all eight states from the first request to the finished clips. |
| Endpoints of the orange route between Runtime and the inspector | I checked 24 sizes and five changes of orientation in each engine, from 279 to 2560 CSS pixels. In all 87 samples, the route began at the measured port and ended 2.43–3.77 pixels under the label. The nearest tab had 6.83 pixels of clearance or more at widths of 320 and above. |
| Shape of the filmstrip at fourteen sizes in all three engines | All 42 samples preserved the proportions of the image. The ratio of displayed to original aspect ranged from 0.996 to 1.005. |
| Chapter spacing on small screens | At 22 sizes in each engine I measured both handoffs. The previous controls cleared the editor in all 132 samples. At 390 × 844 the next heading fit entirely on the screen when the previous readouts disappeared. |
| Touching a control before its chapter takes over | All 30 taps selected the right editor. I tried Pause, Resume, Replay and Transcript for Generate and Edit, then a different version of the cut and the soundtrack. |
| Rotating with a keyboard control selected | All 72 checks kept the selected control in view. The closest clearance was 11.3 pixels. The controls were an example tab, two transcript buttons and the audio player. |
| Switching between cuts | In Chromium at widths of 320, 390, 844, 1250 and 1440 pixels, eight swaps per layout held the paused time at 19 seconds. Two swaps during playback kept the score running. |
| Layout at 320 × 693, 390 × 844, 844 × 390, 820 × 1180, 1024 × 768, 1180 × 700, 1440 × 900 and 1920 × 1080 | Five stops in each of the eight layouts passed in Chromium, WebKit and Firefox. All 120 samples met the applicable bounds, overlap and overflow checks. |
| Short pages at 320 × 256, 568 × 320, 640 × 360, 844 × 390 and 390 × 462 | Seven positions at each of the five sizes in each engine gave 105 views. All passed the checks for the pinned stage. |
| Wide windows from 1100 to 2560 CSS pixels across, including a height of just 256 pixels | Eight screenshots at each of 18 sizes in Chromium, WebKit and Firefox gave 432 views. All passed the layout and sky checks. In the previous build the same check flagged 34 of the 144 WebKit screenshots. |
| Reduced-motion hero in both audiences, across 11 phone sizes and two engines | All 44 samples kept the primary panel centered within one CSS pixel, with no horizontal document overflow. |
| Touch input in both engines, at 390 × 844, 320 × 568, 844 × 390 and 768 × 1024 | All 144 taps reached the intended controls. The sequence covered every tab, replay, pause, resume, transcripts and all three score cues. It checked the actual hit target and a minimum height of 44 CSS pixels. |
| Changing the viewport at each of the four chapters in Agent | Chromium and WebKit kept the same chapter through 32 changes. Each sequence started at 390 × 844, shortened to 390 × 720, restored the height, turned to 844 × 390 and returned to portrait. The same editor remained mounted. In landscape the closing screen shows both the Vision link and the mink. |
| Resizing a paused, normal-motion edit from a phone to landscape, narrow phone, desktop and back | 98 samples taken after rendering in Chromium and WebKit kept the timeline, last source and mink inside the frame. An additional 182 samples during repeated phone resizes verified the same fix in development. |
| axe-core on the complete page, with the three transcripts and both edit comparisons | No reported violations in 21 samples at 1440, 390 and 320 CSS pixels. The selected tags covered WCAG 2 A and AA, 2.1 A and AA, 2.2 AA and best practices. Automated checks cover a subset of accessibility requirements. |
| Reading settings at 1440 × 900, 960 × 540, 640 × 360, 390 × 844, 320 × 568 and 320 × 256 | All 42 combinations passed. The checks covered default and expanded spacing in all three engines, plus forced colors in Chromium. The three chapter transcripts opened and closed with Enter. Their controls were unobstructed when focused, and no chapter copy or visible controls overflowed horizontally. |
| Keyboard and accessibility tree | The original heading stays available. Offscreen audience controls reject focus and leave Chromium’s accessibility tree. The keyboard can reach and open every transcript, travel back through the controls and use Back to Astrid. |

The spacing check applied 1.5 line spacing, 0.12 em tracking, 0.16 em word spacing and 2 em after paragraphs to the chapter copy and the finale. WebKit could report a wide text range for a whole control group that included a closed transcript. The check therefore measured the visible summary, each control and the group box independently. It also checked the copy with each transcript open. All six forced-color layouts showed an underline on the selected tab.

The five visual tests give both pictures equal space so a difference in scale won’t give away the answer. I tested each pair at 16 window sizes, first with the decisions hidden and then with all the notes open. Both the single file and the linked player passed in Chromium, WebKit and Firefox. Across those 960 layouts, no pair differed in width by more than one CSS pixel. Each player reached all 30 follow-up notes.

The separate phone comparison has 66 notes. Forty point to short moving passages. Twenty-six use still frames for cases such as enlarged type and keyboard focus. I opened the notes at ten sizes in each of the three browsers and checked the two panes, frame controls and selected captions. The comparison has 2,536 paired frames. Its four sequences follow a complete visit, a switch between App and Agent, a switch interrupted by scrolling and a return to the opening screen.

The comparison viewer can recover from a failed first attempt to start the movie in WebKit. It switches from an in-memory object URL to the embedded data directly. I also made both attempts fail and verified that Play could retry from the selected position. Opening a chapter on a browser that requires a tap does not start the score.

### Recorded playback

The long takes follow the Agent journey in the pinned layout from `ec875f1bf`. Each starts with the editor ready. They cover all three tools, local and cloud generation, the edit and the move into Vision. Later changes to startup, focus, manual Replay, tapping the last arrow, the App switch, short tablet windows, the first zoom and completion of the film strip’s move are tested separately. The short phone comparison includes separate touch recordings of a full switch and an interrupted one.

All 2,179 desktop and 2,270 phone frames decoded with a visible picture. I compared 144 desktop and 148 phone frames against the original browser pixels. On a scale from 0 to 255, the largest mean absolute color difference was 1.199. The ten close-ups and all 98 individual pictures in the two cut studies matched the corresponding browser crops pixel for pixel.

The long takes use controlled browser time and encode 30 frames per second. During a scroll the animation clock can advance by a different amount. Its value changed by less than a millisecond on 31 desktop frames and six phone frames. The page advanced by at least 12 CSS pixels on each of those 37 frames. See [performance](performance.md) for measurements of the site at its own speed.

Early exports looked washed out in WebKit. Sampling playback at the 60 review times showed a maximum mean difference of 16 levels from the reference decoder. Adding the missing BT.709 color information brought it below three levels. I compared the decoded frames before and after the metadata repair. All 4,449 frames of that earlier export were identical. The new films carry the same color information.

The following times are the first frame with more than 40 ms of visible travel and the first frame within 20 ms of the destination. They show how the editor updates one boundary at a time. The greatest gap between adjacent clips during the sequence was 0.017 CSS pixels on desktop and 0.015 on phone. The five sources held their positions throughout.

| Shot boundary on the timeline | Desktop film | Phone film |
| --- | --- | --- |
| First cut, 6 to 7 seconds | 50.600–50.833 s | 54.300–54.533 s |
| Second cut, 18 to 19 seconds | 51.100–51.333 s | 54.800–55.033 s |
| End, 26 to 27 seconds | 51.600–51.833 s | 55.300–55.533 s |

In an earlier pass I captured all 16 sequences on desktop and phone with both motion preferences. The 64 recordings passed the size and duration checks. Each has a pair of stills taken before and after the recording at twice the viewport resolution. These test captures can be regenerated with the commands below. The two longer walkthroughs are separate.

I sampled the recordings five times per second, giving 3,070 frames. I checked for blank images by measuring the spread of luminance levels and for unexpected freezes by comparing individual pixels across each clip. Every normal-motion recording showed movement. In all six reduced-motion resting clips, no pixel in the sampled images changed by more than 32 levels on a scale from 0 to 255.

I also compared the first and last frames with the 128 stills. The largest initial difference occurred when the phone began scrolling from Extend to Generate before the recorder delivered its first frame. The panel stack stayed in place while the text moved up. The largest final difference came from the live example returning from New model to 3D view between the two exposures. Neither comparison showed a cropped frame.

## Reproduce the review

Run the following commands from the product repository after installing the project's dependencies and Playwright's Chromium browser and FFmpeg.

```sh
npm run build
npx vitest run --config config/testing/vitest.config.ts --maxWorkers=2 --testTimeout=25000 \
  src/app/bootLayer.test.ts src/pages/Home src/tools/video-editor/hooks/useTimelineSave \
  src/tools/video-editor/components/TimelineEditor/TimelineCanvas.test.tsx \
  src/tools/video-editor/components/TimelineEditor/ClipAction.test.tsx \
  src/tools/video-editor/components/TimelineEditor/TimelineEditorCore.readiness.test.tsx \
  src/tools/video-editor/hooks/useClipResize.test.tsx \
  src/tools/video-editor/hooks/useTimelineCommit.test.tsx \
  src/tools/video-editor/lib/timeline-editability.test.ts \
  src/tools/video-editor/contexts src/tools/video-editor/browser \
  src/tools/video-editor/public-browser.acceptance.test.tsx \
  src/app/onboarding/BrowserTourEditor.integration.test.tsx \
  src/tools/video-editor/components/TimelineEditor/TimelineExtensionOverlayHost.integration.test.tsx \
  src/app/demo \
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
npx vitest run --config config/testing/vitest.config.ts src/shared/components/TimeOfDay/TimeOfDayControl.test.ts
node --test config/vite/timelineCompositionPackage.test.mjs
npx playwright test public-astrid-journey.spec.ts public-astrid-roundtrip.spec.ts --workers=1
npx playwright test -c playwright.capture.config.ts --project=P -g 'pull-interrupt|rest-4'
npx playwright test -c playwright.capture.config.ts
```

The capture configuration starts a local dev server on port 2222 by default. To review a production build, point `PLAYWRIGHT_BASE_URL` at its origin. Use `CAPTURE_TIME=2026-10-20T10:30:00Z` for the morning palette. The default is 20:30 UTC on the same day. The test freezes the date and leaves media time running.

The full capture list covers 16 moments at desktop and phone sizes with both motion preferences. Recordings and 2× stills go to `h0/`. The three scroll speeds are 400, 600 and 3000 CSS pixels per second for forward, reverse and fast scrolls. A resting capture watches 20 seconds after the first demonstration. With reduced motion, resting captures hold the finished illustration and the demo captures explicitly request the steps. The blink animation follows a fixed CSS cycle. The decoded video frame and live 3D pose can vary slightly with rendering speed, so use the stills for visual inspection.

### Comparing the offline homepage

The first comparison found a difference that the screenshots concealed. With a normal URL the editor reads a name like `lake-01.mp4` from the asset path. The file export uses blob URLs. The same picture had become “Video 2” in the text layer. The export now assigns the original filename as the clip label. I also compared the positions on both pages because a missing font can change a line break without changing the words.

I paired all five chapters on four screens in Chromium, WebKit and Firefox with reduced motion and a fixed clock. Firefox and WebKit opened **Astrid.html** directly. On this Chromium installation I served just that file at a loopback address. The production preview used the kit’s snapshot of the Vision feed. Each view was captured twice. The second picture matched the first every time.

All 738 measured elements agreed in size and position to a hundredth of a CSS pixel. Fonts, scroll positions and text matched in all 60 pairs, allowing for **Online demo** in place of **Visit demo**. That deliberate change accounts for all twelve differences on the hero. In the remaining 48 pairs, 44 matched pixel for pixel. In one WebKit frame, nine pixels changed by one level. In three Chromium frames, every changed pixel lay along the edge of a lake thumbnail.

One of these views, Generate at 1440 × 700, exceeded the initial inspection thresholds. Across the image the mean channel difference was 0.01214 on a 0–255 scale. Of 1,008,000 pixels, 634 differed by at least 12 levels. I kept that result in the kit. The 16 media files in the chapter sequence matched the production assets byte for byte.

I rendered the five thumbnails in black and then white to locate their curved outlines. In the first comparison all 2,989 changed pixels in the three Chromium frames were on those outlines. Then I made another four pairs of visits at each affected size, alternating which version opened first. Separate launches of the served site also differed along those edges. Returning through Edit to Generate gave eleven exact matches in twelve pairs. In the remaining pair, a single horizontal line below the ruler differed by one level.

The kit includes `measurements/offline.csv`, `poster-visits.csv` and `poster-edges.csv`. The checker prints the original inspection flag and recalculates the pixel counts from the color readings.

The rounded edges were sensitive to image timing. I rotated five ways of drawing a corner through the shots. Then I timed the arrival of the wide images. The default tiled background could leave slightly different pixels when the larger landscape replaced its preview. Since both pictures already cover the frame, I turned off background tiling.

I checked the result in Chromium at 390 × 844, 1440 × 700 and 1440 × 900. On each screen I opened Generate twice with normal loading, twice with the images already decoded and twice with a 412 ms delay on every wide image. After each capture I hid and restored the posters so the browser painted them again. The original row changed on repaint in eight of 18 visits. The revised row matched every time. All 12 captures at each size produced one byte-identical PNG, including the delayed visits. The kit includes the original strips and their hashes in `measurements/poster-loading.csv`.

After the change I repeated the 60 comparisons. The production site and download matched in text, font, scroll position and all 738 measurements, with the same deliberate change to the demo link. **Every picture of Generate matched pixel for pixel**, including the three views that had shown the edge issue. Across all chapters after the hero, 45 of 48 pictures matched exactly. In the other three, a total of 33 pixels differed by at most two levels on a scale of 0 to 255. No frame reached either inspection threshold. See `measurements/offline-final.csv` for the final readings.

## Review and release

- The private preview host denied access. The companion `Astrid.html` file carries the homepage, fonts, editor, score, clips and published Vision data in one document. Open the saved file in a current desktop browser. **Online demo** and the outbound social links need internet access.
- `Astrid-pocket.html` puts that same homepage inside a resizable phone frame. The five questions in `Start.html` link to the corresponding chapter and motion note. I checked the frame at 54 window sizes in each browser. A separate set of 30 entries tested the five chapter links and the last of several choices made during startup. The frame reports CSS dimensions and cannot reproduce the device’s speed or browser chrome.
- The review kit includes a private, loopback-only server for the built public pages. The supplied Python script uses only the standard library. It serves a verified copy of the public Vision feed from revision `8a32370f7027e02d7f798b8645f4026bb0df3858`. The offline site and the kit use that snapshot. With external requests blocked, Chromium, WebKit and Firefox each opened a critique, followed it into the editor, played the music, read Vision and returned to the original project. Each engine also opened the three-shot view, played a lake film and read the Vision page from a direct link. No browser reported a missing file, an external request or an uncaught error. A separate online check confirmed that the regular website still loads the published feed.
- The owner still needs to decide whether the illustrative assets should ship and whether to merge the branch into main.
- No changes were made to the project catalog, delivery infrastructure or deployment.
