import { Box, Pipette, Cpu, Aperture, Clapperboard } from 'lucide-react';
import { ARRANGED_SECONDS, ENDING_RETIME, mixAt } from './journeyTiming';
import { GENERATE, EDIT, EXTEND, type Chapter } from './JourneyContext';

// A single editorial source for the left column and the pinned phone note.
export const chapters = [
  {
    tag: 'Unlock Open Models',
    title: 'Every local model,',
    accent: 'live in your editor.',
    description: 'Your agents figure out how to get local models to do what you need.',
  },
  {
    tag: 'Create with agents',
    title: 'Work hands-on',
    accent: 'with your agent.',
    description: 'You and your agent work hand in hand on the same timeline.',
  },
  {
    tag: 'Customize everything',
    title: 'A creative tool',
    accent: 'you adapt live.',
    description: 'You can adapt every layer of Astrid as you work, from runtime to preview.',
  },
];

export const chapterNames = ['Introduction', ...chapters.map(({ tag }) => tag), 'The vision'];

// The demo climbs from the local runtime to the picture on screen.
// This is also the message order, including the opening Agent suggestion.
export const layers = [
  {
    name: 'Runtime',
    tool: 'Image to video',
    source: 'Preparing the first frame',
    result: '120 frames · 24 fps · Minimax H3',
    icon: Cpu,
    pending: 'Animating the lake',
  },
  {
    name: 'Agent',
    tool: 'Color picker',
    source: 'Sampling the lake',
    result: 'Color picker saved to Tools',
    icon: Pipette,
    pending: 'Sampling colors',
  },
  {
    name: 'Timeline',
    tool: 'Beat markers',
    source: 'Music · 3 downbeats',
    result: '3 markers · Cuts unchanged',
    icon: Clapperboard,
    pending: 'Placing markers',
  },
  {
    name: 'Panels',
    tool: '3D timeline',
    source: '5 clips · 3 beat markers',
    result: '3D timeline added to Panels',
    icon: Box,
    pending: 'Building the view',
  },
  {
    name: 'Preview',
    tool: 'Amber orbit',
    source: 'Beat markers → Bead size',
    result: 'Orbit pulses on each beat',
    icon: Aperture,
    pending: 'Rendering the orbit',
  },
] as const;
const { sourceSeconds, speed } = ENDING_RETIME;
export const conversations = {
  [GENERATE]: [
    [
      'Give me five views of the lake at dawn with Ideogram. Low mist, warm light.',
      'Here are five wide shots.',
      'Ideogram · ComfyUI',
    ],
    ['Make them vertical. Keep the waterline in place.', 'Reframed to 9:16.', 'Local · Center crop'],
    [
      'Use Minimax H3 to ripple the water for five seconds in each shot.',
      'Your gallery has 5 stills and 5 vertical clips.',
      'Wan2GP · Minimax H3',
    ],
  ],
  [EDIT]: [
    [
      'I’ll trim two seconds off the first lake shot. Close the gap.',
      `Closed the gap. That’s ${ARRANGED_SECONDS}s of video.`,
      'arrange · 5 clips',
    ],
    [
      'Keep my first cut. Sync the next three to the beat.',
      'Your cut stays at 3s. I cut at 7, 11 and 15s.',
      'beat-sync · 3 downbeats',
    ],
    [
      'Slow the last two lake shots and dissolve between them.',
      `Each ${sourceSeconds}s shot now lasts ${sourceSeconds / speed}s. I added a ${mixAt(5).fade}s dissolve.`,
      `${speed}× · ${mixAt(5).fade}s crossfade`,
    ],
  ],
  [EXTEND]: [
    ['Animate this lake with Minimax H3.', 'Here’s a five-second clip.', 'Runtime'],
    ['Save a tool that finds a shot’s colors.', 'Saved Color picker. Try it on any shot.', 'Agent'],
    ['Mark the downbeats on my timeline.', 'I added three markers to the edit.', 'Timeline'],
    ['Render the shots and beats in 3D.', 'I added a 3D timeline to Panels. The canoe follows your cut.', 'Panels'],
    ['Pulse amber beads over the lake.', 'The orbit follows your three markers in Preview.', 'Preview'],
  ],
};

// Several editing events can occur during one conversation turn.
export function exchangeAt(chapter: Chapter, step: number) {
  if (chapter === EXTEND) return step;
  if (chapter === GENERATE) return Math.min(step, 2);
  if (step < 3) return 0;
  if (step < 5) return 1;
  return 2;
}
