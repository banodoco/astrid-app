import { createContext, useContext } from 'react';

// Section numbers describe position in the document. Use the named
// chapters for scene-specific motion, requests and editor operations.
export const GENERATE = 2;
export const EDIT = 3;
export const EXTEND = 4;
export type Chapter = typeof GENERATE | typeof EDIT | typeof EXTEND;
export type Section = 1 | Chapter | 5;
export interface JourneyFrame {
  section: Section;
  active?: boolean;
  step: number;
  paused: boolean;
  reduced: boolean;
  settled?: boolean;
  playing?: boolean;
  goToChapter?: (chapter: Chapter, keyboard?: boolean) => void;
  prepareRequest?: (link: HTMLAnchorElement, keyboard: boolean) => void;
}

export const JourneyContext = createContext<JourneyFrame>({
  section: 1,
  step: 0,
  paused: false,
  reduced: false,
});
export const useJourney = () => useContext(JourneyContext);
