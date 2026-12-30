import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp } from 'lucide-react';
import { EXTEND, useJourney } from './JourneyContext';
import { conversations } from './journeyScript';

/**
 * A real-looking composer for the example. The exchange above is scripted, so sending doesn't post a
 * message; it explains how to talk to the agent for real instead.
 */
const COMPOSER_NOTE_MS = 3_500;

function SuggestedRequest() {
  const { prepareRequest } = useJourney();
  if (!prepareRequest) return null;
  return (
    <a
      className="astrid-next"
      href="#extend"
      aria-description="Continue to the animation example"
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        )
          return;
        // Firefox can send a click count of one for Enter after a mouse click.
        const { nativeEvent } = event;
        const keyboard = !event.detail || ('pointerType' in nativeEvent && nativeEvent.pointerType === '');
        event.preventDefault();
        prepareRequest(event.currentTarget, keyboard);
      }}
    >
      <span>{conversations[EXTEND][0][0]}</span>
      <span aria-hidden="true">
        <ArrowUp />
      </span>
    </a>
  );
}

// The input keeps the visitor's draft while the scripted example writes
// into the same field. Nothing typed here is sent to a service.
export function ConversationComposer({
  active,
  home,
  keepSuggestion,
  children,
}: {
  active: boolean;
  home: boolean;
  keepSuggestion?: boolean;
  children: ReactNode;
}) {
  const [draft, setDraft] = useState('');
  const [explained, setExplained] = useState(false);
  const [noteVisible, setNoteVisible] = useState(false);
  const hideNoteRef = useRef<number | null>(null);
  useEffect(() => {
    if (!active) setNoteVisible(false);
    return () => {
      if (hideNoteRef.current !== null) window.clearTimeout(hideNoteRef.current);
    };
  }, [active]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!active || !draft.trim()) return;
    setDraft('');
    setExplained(true);
    setNoteVisible(true);
    // A second submission restarts the time available to read the note.
    if (hideNoteRef.current !== null) window.clearTimeout(hideNoteRef.current);
    hideNoteRef.current = window.setTimeout(() => setNoteVisible(false), COMPOSER_NOTE_MS);
  };
  return (
    <form className="astrid-composer" onSubmit={submit} {...(keepSuggestion ? { inert: '' } : {})}>
      {(home || keepSuggestion) && <SuggestedRequest />}
      <div className="astrid-composer-field">
        <input
          type="text"
          readOnly={!home}
          tabIndex={home ? 0 : -1}
          value={home ? draft : ''}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={home || keepSuggestion ? 'Ask Astrid to edit your project…' : undefined}
          aria-label="Message Astrid"
        />
        {children}
        <button
          className="j-draft-send"
          type="submit"
          aria-label="Send message"
          disabled={!home || !draft.trim()}
        >
          <ArrowUp size={15} aria-hidden="true" />
        </button>
      </div>
      <p className="astrid-composer-note" role="status" data-visible={noteVisible}>
        {explained ? 'Install the agent to send your own requests.' : ''}
      </p>
    </form>
  );
}
