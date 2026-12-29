import { Box, AudioLines, Cpu, Aperture, Clapperboard } from 'lucide-react';
import { ARRANGED_SECONDS, MIDDLE_RETIME, mixAt } from './journeyTiming';
import { GENERATE, EDIT, EXTEND, type Chapter } from './JourneyContext';

// A single editorial source for the left column and the pinned phone note.
export const chapters = [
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
  {
    tag: 'Make it yours',
    title: 'A creative tool',
    accent: 'that adapts live.',
    description: 'Pick a layer to see what your agent can build as you edit.',
  },
];
// The demo climbs from the local runtime to the picture on screen.
// This is also the message order, including the opening Agent suggestion.
export const layers = [
  {
    name: 'Runtime',
    tool: 'Image to video',
    source: 'ComfyUI · First frame',
    result: '120 frames · 24 fps · Local GPU',
    icon: Cpu,
    pending: 'Animating the lake',
  },
  {
    name: 'Agent',
    tool: 'Beat-sync',
    source: 'Scanning for downbeats',
    result: 'Beat-sync saved to Tools',
    icon: AudioLines,
    pending: 'Finding downbeats',
  },
  {
    name: 'Timeline',
    tool: 'Beat markers',
    source: 'Beat-sync · 3 downbeats',
    result: '3 markers · Cuts unchanged',
    icon: Clapperboard,
    pending: 'Placing markers',
  },
  {
    name: 'Panels',
    tool: '3D timeline',
    source: '3 clips · 3 beat markers',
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
const { sourceSeconds, speed } = MIDDLE_RETIME;
export const conversations = {
  [GENERATE]: [
    [
      'Use Flux on my GPU for five views of the lake at dawn. Low mist, warm light.',
      'Here are five wide shots.',
      'Local · Flux · ComfyUI',
    ],
    ['Make them vertical. Keep the waterline in place.', 'Reframed to 9:16.', 'Local · Center crop'],
    [
      'Use Wan in the cloud. Let the water ripple for 5s in each shot.',
      'Five 9:16 clips added to Source.',
      'Cloud · Wan · Wan2GP',
    ],
  ],
  [EDIT]: [
    [
      'I’ll trim Light study’s first shot. Close the gap.',
      `Closed the gap. That’s ${ARRANGED_SECONDS}s of video.`,
      'arrange · 3 clips',
    ],
    [
      'Use Beat-sync to cut all three shots on the beat.',
      'Done. Every cut lands on a beat.',
      'beat-sync · 3 downbeats',
    ],
    [
      'Slow the shapes as they meet. Dissolve into the last shot.',
      `I stretched ${sourceSeconds}s of footage to ${sourceSeconds / speed}s. The shots overlap for ${mixAt(5).fade}s.`,
      `${speed}× · ${mixAt(5).fade}s crossfade`,
    ],
  ],
  [EXTEND]: [
    ['Animate this lake with Wan2GP.', 'Here’s a five-second clip.', 'Runtime'],
    ['Save this beat finder as a tool.', 'Saved Beat-sync. It found beats at 7, 19 and 27s.', 'Agent'],
    ['Mark those beats on my timeline.', 'I added three markers to the edit.', 'Timeline'],
    ['Show the shots and beats in 3D.', 'I added a 3D timeline to Panels.', 'Panels'],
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
