import { Box, AudioLines, Cpu } from 'lucide-react';
import { ARRANGED_SECONDS, MIDDLE_RETIME, mixAt } from './journeyTiming';
import type { Chapter } from './JourneyContext';

// The pinned mobile note names the capability. The editor above it shows
// the example. Keep both lines and the accessible heading in sync.
export const chapters = [
  {
    tag: 'Make it yours',
    title: 'Ask for a tool.',
    accent: 'Keep it.',
    description: 'See your edit in 3D, save a beat-sync tool or add a new model.',
    pocket: {
      title: 'A creative tool',
      accent: 'that adapts live.',
      description: 'Ask for a 3D timeline or a beat-sync tool as you edit.',
    },
  },
  {
    tag: 'Generate anywhere',
    title: 'One scene.',
    accent: 'Five takes.',
    description: 'Make alternate shots on your computer. Animate them in the cloud.',
    pocket: {
      title: 'Every local model,',
      accent: 'live in your editor.',
      description: 'Run Flux on your GPU. Animate the shots with Wan in the cloud.',
    },
  },
  {
    tag: 'Create together',
    title: 'The final cut',
    accent: 'is yours.',
    description: 'Astrid cuts to the beat. You hold the last shot one second longer.',
    pocket: {
      title: 'Work hands-on',
      accent: 'with your agent.',
      description: 'You trim the first shot. Astrid closes the gap and cuts to the beat.',
    },
  },
];
export const examples = ['3D view', 'Beat-sync', 'New model'];
export const icons = [Box, AudioLines, Cpu];
const { sourceSeconds, speed } = MIDDLE_RETIME;
export const conversations = {
  2: [
    ['Add a 3D view of the edit.', 'Here are all three shots in timeline order.', 'Panels'],
    ['Build me a beat-sync tool.', 'Saved Beat-sync. It found beats at 7, 19 and 27s.', 'Agent'],
    ['Set up LTX-Video on my GPU.', 'LTX-Video is ready on your GPU.', 'Runtime'],
  ],
  3: [
    [
      'Use Flux on my GPU for five dawn shots of the lake.',
      'Here are five wide shots.',
      'Local · Flux · ComfyUI',
    ],
    ['Make them vertical.', 'Reframed to 9:16.', 'Local · Flux Fill'],
    [
      'Animate these five lake shots in the cloud with Wan.',
      'Five 9:16 clips added to Source.',
      'Cloud · Wan · Wan2GP',
    ],
  ],
  4: [
    [
      'I’ll trim Light study’s first shot. Close the gap.',
      `Closed the gap. That’s ${ARRANGED_SECONDS}s of video.`,
      'arrange · 3 clips',
    ],
    [
      'Use Beat-sync on the three Light study clips.',
      'Done. Every cut lands on a beat.',
      'beat-sync · 3 downbeats',
    ],
    [
      'Slow the middle shot. Crossfade into the last one.',
      `I stretched ${sourceSeconds}s of footage to ${sourceSeconds / speed}s.`,
      `${speed}× · ${mixAt(5).fade}s crossfade`,
    ],
  ],
};
export const historyRows = [
  'You · trimmed First light',
  'Astrid · moved two shots left',
  'Astrid · synced all 3 shots',
  'You · lowered the music',
  'Astrid · slowed Passing shapes',
  'You · extended A quiet finish',
];

// Several editing events can occur during one conversation turn.
export function exchangeAt(chapter: Chapter, step: number) {
  if (chapter === 2) return step;
  if (chapter === 3) return Math.min(step, 2);
  if (step < 3) return 0;
  if (step < 5) return 1;
  return 2;
}

export function recentHistory(step: number) {
  return historyRows.slice(Math.max(0, step - 4), step);
}
