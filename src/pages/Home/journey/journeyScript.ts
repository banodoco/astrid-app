import { Box, AudioLines, Cpu, Aperture, Clapperboard } from 'lucide-react';
import { ARRANGED_SECONDS, MIDDLE_RETIME, mixAt } from './journeyTiming';
import type { Chapter } from './JourneyContext';

// A single editorial source for the left column and the pinned phone note.
export const chapters = [
  {
    tag: 'Make it yours',
    title: 'A creative tool',
    accent: 'that adapts live.',
    description: 'Pick a layer to see what your agent can build as you edit.',
  },
  {
    tag: 'Generate anywhere',
    title: 'Every local model,',
    accent: 'live in your editor.',
    description: 'Run Flux on your GPU. Animate the shots with Wan in the cloud.',
  },
  {
    tag: 'Create together',
    title: 'Work hands-on',
    accent: 'with your agent.',
    description: 'You trim the first shot. Astrid closes the gap and cuts to the beat.',
  },
];
// The demo climbs from the local runtime to the picture on screen.
// This is also the message order, including the opening Agent suggestion.
export const layers = [
  {
    name: 'Runtime',
    tool: 'Image to video',
    source: 'Preparing the lake still',
    result: '5s clip · Local GPU',
    icon: Cpu,
    pending: 'Animating the lake',
  },
  {
    name: 'Agent',
    tool: 'Beat-sync',
    source: 'Light study · Audio track',
    result: 'Beat-sync saved to Tools',
    icon: AudioLines,
    pending: 'Finding downbeats',
  },
  {
    name: 'Timeline',
    tool: 'Beat markers',
    source: 'Three clips · 28 seconds',
    result: 'Three markers on the timeline',
    icon: Clapperboard,
    pending: 'Placing markers',
  },
  {
    name: 'Panels',
    tool: '3D timeline',
    source: 'Light study · Picture and sound',
    result: '3D view added to Panels',
    icon: Box,
    pending: 'Building the view',
  },
  {
    name: 'Preview',
    tool: 'Amber orbit',
    source: 'Building the wireframe',
    result: 'Playing in Preview',
    icon: Aperture,
    pending: 'Rendering the orbit',
  },
] as const;
const { sourceSeconds, speed } = MIDDLE_RETIME;
export const conversations = {
  2: [
    ['Animate this lake with Wan2GP.', 'Here’s a five-second clip.', 'Runtime'],
    ['Build me a beat-sync tool.', 'Saved Beat-sync. It found beats at 7, 19 and 27s.', 'Agent'],
    ['Mark those beats on my timeline.', 'I added three markers to the edit.', 'Timeline'],
    ['Add a 3D view of the edit.', 'Here are all three shots in timeline order.', 'Panels'],
    ['Render a loop of amber beads.', 'The orbit is rendering live in Preview.', 'Preview'],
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

// Several editing events can occur during one conversation turn.
export function exchangeAt(chapter: Chapter, step: number) {
  if (chapter === 2) return step;
  if (chapter === 3) return Math.min(step, 2);
  if (step < 3) return 0;
  if (step < 5) return 1;
  return 2;
}
