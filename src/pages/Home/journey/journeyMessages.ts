import { editResultDelay, pocketResultAt, stillsReady, stillTiming } from './journeyMotion';
import { GENERATE, EDIT, EXTEND, type Chapter } from './JourneyContext';
import { conversations, exchangeAt, layers } from './journeyScript';

export type Message = {
  chapter: number;
  request: string;
  reply: string;
  pending?: string;
  waiting?: boolean;
};
export type Delivery = { message: Message; delay: number | null };

// A reply describes a visible result. Keep the question in place while the
// last print, cursor or beat is still travelling to its destination.
export function delivery(
  chapter: Chapter,
  step: number,
  live: boolean,
  waiting: false | 'loading' | 'failed',
): Delivery {
  const index = exchangeAt(chapter, step);
  const [request, reply] = conversations[chapter][index];
  const message: Message = { chapter, request, reply };
  if (waiting)
    return {
      message: {
        ...message,
        waiting: true,
        pending: waiting === 'loading' ? 'Preparing the editor' : 'Waiting for the editor',
      },
      delay: null,
    };
  if (chapter === EDIT && index === 0 && step < 2)
    return { message: { ...message, pending: 'Closing the gap' }, delay: null };
  if (chapter === GENERATE && step >= 2 && step < 7)
    return {
      message: { ...message, pending: 'Animating the five shots' },
      delay: null,
    };
  if (!live) return { message, delay: 0 };
  if (chapter === EXTEND) {
    const { pending } = layers[index];
    return {
      message: { ...message, pending },
      delay: pocketResultAt[index],
    };
  }
  if (chapter === GENERATE && step < 2)
    return {
      message: {
        ...message,
        pending: step ? 'Reframing' : 'Making five stills',
      },
      delay: step ? stillTiming.crop : stillsReady,
    };
  if (chapter === EDIT) {
    // The user finishes the trim before Astrid slides the four later
    // shots together. A pause must hold the acknowledgement as well.
    if (step === 2) return { message: { ...message, pending: 'Closing the gap' }, delay: editResultDelay(step) };
    if (step === 3)
      return {
        message: { ...message, pending: 'Lining up the cuts' },
        delay: editResultDelay(step),
      };
    if (step === 5) return { message: { ...message, pending: 'Editing' }, delay: editResultDelay(step) };
  }
  return { message, delay: 0 };
}

// One turn per request. Astrid’s first acknowledgement is already part
// of the conversation. A quick scroll can leave it without a result.
// Delivery updates the existing row. Only a new foreground cue may move it.
// An editor loading or failing is only a placeholder, never a reply.
export function addMessage(thread: Message[], next: Message): Message[] {
  const last = thread.at(-1);
  const rows = last?.waiting && last.request !== next.request ? thread.slice(0, -1) : thread;
  const previous = rows.find((item) => item.request === next.request);
  if (!previous) return [...rows, next];
  if (!previous.pending || previous.pending === next.pending || (next.waiting && !previous.waiting))
    return rows;
  return rows.map((item) => (item === previous ? next : item));
}
