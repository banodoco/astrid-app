# Craft decisions for the implementation

The filename follows the original handoff. This pass used Astra and Astra Max. See [the review ledger](../reports/design-review.md) for all 60 perspectives.

## Principles

A visitor chooses the chapter with ordinary scrolling. Each example plays in time, so that a fast scroll never forces anyone to watch a transition. A return visit shows a composed endpoint. Manual selections hold their place. One restrained family of cues ties the work together.

* The real Light study footage, warm orange system marks, mixed serif and Departure Mono, and the original pixel character connect the hero to the new chapters.
* The structure view uses the three actual thumbnail assets on textured planes. Its source excerpt comes from the same module. The SVG stays underneath until the first WebGL frame is ready.
* Every waveform uses the same measured envelope of the registered soundtrack. The audio plays only when requested from the transcript. Positions 7, 19 and 27 seconds mark the two internal cuts and the final outpoint. Afterward the retime stretches nine seconds of source to fifteen seconds. The final shot starts at 22 and ends at 28.
* Each animated lake scene has a wide opening view and a matching narrow poster. The first movement establishes framing. The five shots then enter the source lane one at a time. A single video element plays during the ambient loop.
* Human edits use a vector cursor. Astrid’s responses use the existing pixel assets. The two authors share one history. The final image uses an existing 47×77 pose sheet against the original sky.
* A natural scroll past the last chapter releases the stage. There is one forward action, the existing Vision page.

## Implementation choices

A sticky landing grid keeps the hero in its original DOM tree. The first heading enters alongside the opening movement. The illustration gets a separate coordinate system on small screens. The director caches chapter bounds, listens passively and schedules one scroll read per frame. React updates at chapter, selection, timing and lifecycle boundaries.

The chapter owner supplies a full read-only configuration for each beat to the same editor provider. The display scales the existing timeline and restores the previous zoom on exit. The registry pins each example file by its SHA-256 digest. No account, local runtime, visitor media or model download is needed.

The controls remain in document order. The short-screen design keeps the text in flow, with space after the last control to avoid changing chapters while it is being centered. A complete transcript remains available when motion is reduced.
