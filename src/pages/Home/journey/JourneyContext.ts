import { createContext, useContext } from 'react';

export type Chapter = 2 | 3 | 4;
export type Section = 1 | Chapter | 5;
export interface JourneyFrame {
  section: Section;
  step: number;
  paused: boolean;
  reduced: boolean;
  prepareRequest?: (link: HTMLAnchorElement, keyboard: boolean) => void;
}

export const JourneyContext = createContext<JourneyFrame>({
  section: 1,
  step: 0,
  paused: false,
  reduced: false,
});
export const useJourney = () => useContext(JourneyContext);
