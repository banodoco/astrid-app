import { Box, AudioLines, Cpu } from 'lucide-react';
import { lastStep } from './journeyMotion';
import { ARRANGED_SECONDS, MIDDLE_RETIME, mixAt } from './journeyTiming';
import type { Chapter } from './JourneyContext';

export const chapters = [
  [
    'Make it yours',
    'A creative suite your agent can extend.',
    'Any view, tool or model, from the canvas down to the runtime.',
  ],
  [
    'Generate anywhere',
    'Open models, without the setup pain.',
    'Your agent installs and runs them, on your machine or in the cloud.',
  ],
  [
    'Create together',
    'A creative partner with deep tools.',
    'It edits beside you, with tools you build and workflows the community shares.',
  ],
];
export const examples = ['3D view', 'Beat-sync', 'New model'];
export const icons = [Box, AudioLines, Cpu];
const { sourceSeconds, speed } = MIDDLE_RETIME;
export const conversations = {
  2: [
    ['Add a 3D view of the edit.', 'I added a view that shows each cut in space.', 'Panels'],
    ['Build me a beat-sync tool.', 'I marked the downbeats at 7, 19 and 27 seconds.', 'Agent'],
    ['Run LTX-Video locally on my GPU.', 'LTX-Video is ready on your GPU.', 'Runtime'],
  ],
  3: [
    [
      'Make five stills of the lake at dawn with Flux, on my GPU.',
      'Five stills, ready to frame.',
      'Local · Flux · ComfyUI',
    ],
    ['Make them vertical.', 'Reframed to 9:16.', 'Local · Flux Fill'],
    [
      'Animate them in the cloud with Wan.',
      'Five stills, reframed and set in motion.',
      'Cloud · Wan · Wan2GP',
    ],
  ],
  4: [
    [
      "I'll shorten the opening. Close the gap behind me.",
      `Closed the gap. That’s ${ARRANGED_SECONDS}s of video.`,
      'arrange · 3 clips',
    ],
    [
      'Use Beat-sync on the three Light study clips.',
      'Done. Every cut lands on a beat.',
      'beat-sync · 3 downbeats',
    ],
    [
      'Slow the middle scene and crossfade into the last frame.',
      `I stretched ${sourceSeconds}s of footage to ${sourceSeconds / speed}s.`,
      `${speed}× · ${mixAt(5).fade}s crossfade`,
    ],
    ['Leave a little more room for the scene.', 'I brought the music down to 40%.', 'volume · 40%'],
    ['Bring the music back up.', 'Back to 60%.', 'volume · 60%'],
    ['Give the ending more weight.', 'I lifted the music to 75%.', 'volume · 75%'],
    ['Try a quicker transition.', 'I halved the crossfade to 0.75 seconds.', 'crossfade · 0.75 s'],
    ['Let the two images linger together.', 'They overlap for two seconds now.', 'crossfade · 2 s'],
    ['Go back to the original mix.', 'Restored the 1.5 second fade and the music at 60%.', 'restore · mix'],
  ],
};
export const historyRows = [
  'You · trimmed First light',
  'Astrid · moved two shots left',
  'Astrid · synced all 3 shots',
  'You · lowered the music',
  'Astrid · slowed Passing shapes',
  'You · extended A quiet finish',
  'Astrid · lowered the music',
  'Astrid · restored the level',
  'Astrid · lifted the music',
  'Astrid · shortened the fade',
  'Astrid · extended the fade',
  'Astrid · restored the mix',
];

// Several editing events can occur during one conversation turn.
export function exchangeAt(chapter: Chapter, step: number) {
  if (chapter === 2) return step;
  if (chapter === 3) return Math.min(step, 2);
  if (step < 3) return 0;
  if (step < 5) return 1;
  return step > 6 ? step - 4 : 2;
}

export function recentHistory(step: number, repeatingMix: boolean) {
  // At the loop point the preceding edits are the end of the last pass,
  // even when a narrow layout shows only one or two of the four events.
  if (repeatingMix) return [...historyRows.slice(-3), ...historyRows.slice(lastStep[4], step)].slice(-4);
  return historyRows.slice(Math.max(0, step - 4), step);
}

export function previousExchange(chapter: Chapter, index: number, repeatingMix = false) {
  if (chapter === 2) return;
  if (index === 0) {
    // Bridge chapters with the canonical endpoint, also on a deep link.
    const prior = chapter === 3 ? 2 : 3;
    return conversations[prior][exchangeAt(prior, lastStep[prior])];
  }
  if (chapter === 4 && repeatingMix && index === exchangeAt(4, lastStep[4] + 1)) {
    return conversations[4].at(-1);
  }
  return conversations[chapter][index - 1];
}
