/**
 * The state each screenshot is taken of, reached the way the panel is used.
 *
 * The script is invented for the shots: four cards, long and short lines, points
 * with the words to land, direction, and the note about what is on screen, plus
 * three pickups in the three states a pickup can be in. Nothing here is a pack
 * sample, so a shot cannot be mistaken for a stored fixture.
 *
 * Every state is reached by driving the panel from the outside — seeding the
 * project's documents, then clicking, typing and choosing files — so a shot
 * shows the pack's own answer to those events.
 */
import { SCRIPT_KIND, type Script } from '@astrid/packs/recorder/ui/recorder/script';
import type { FakeDocuments } from '@astrid-tests/packs/recorder/documentsFake';
import cueFile from '@astrid-tests/packs/recorder/cue-import/example-cues.json';
import pickupsFile from '@astrid-tests/packs/recorder/cue-import/example-pickups.json';
import { chooseFile, click, findText, press, settle, typeInto, waitFor } from './dom';
import { shotDocuments } from './surface';

/** The one script the shots are of. */
export const SCRIPT_DOCUMENT_ID = 'document:bench-build';

const START = '[data-testid="astrid-recorder-start"]';
const SCRIPT_VIEW = '[data-testid="astrid-recorder-script"]';
const REHEARSE = '[data-testid="astrid-recorder-rehearse"]';
const PICKUPS = '[data-testid="astrid-recorder-pickups"]';
const CONFLICT = '[data-testid="astrid-recorder-conflict"]';
const PROBLEM = '[data-testid="astrid-recorder-problem"]';
const IMPORT_PREVIEW = '[data-testid="astrid-recorder-import-preview"]';
const CUE_INPUT = '[aria-label="Cue file"]';
const PICKUPS_INPUT = '[aria-label="Pickups file"]';
/** The line the conflict shot edits: one long line, so both versions are worth reading. */
const CONFLICT_LINE = '[aria-label="Line 2a"]';

/** Four cards of a workshop script, with long and short lines and everything beside them. */
export function benchBuildScript(): Script {
  return {
    schema: 'recorder.script/v1',
    subject: { kind: 'project', id: 'project-1' },
    title: 'Bench build — first pass',
    cards: [
      {
        id: 'c1',
        label: '1',
        title: 'The bench',
        lines: [
          {
            id: 'l1a',
            label: '1a',
            text: 'This bench is the one thing in the workshop I have never once thought about replacing.',
          },
          { id: 'l1b', label: '1b', text: 'It is older than I am.' },
        ],
        points: [{ id: 'p1a', text: 'Land the word never.', emphasis: 'never' }],
        direction: 'Steady. No hurry — let the room settle before you start.',
        target_seconds: 11,
        visual: { note: 'Wide, from the door: the bench, and the window behind it', media: null, from: null, to: null },
      },
      {
        id: 'c2',
        label: '2',
        title: 'The vice',
        lines: [
          {
            id: 'l2a',
            label: '2a',
            text: 'The vice came with the bench, out of a school that was closing down, and it has been bolted to this same corner of the top for thirty years.',
          },
          { id: 'l2b', label: '2b', text: 'It opens wider than it looks.' },
        ],
        points: [
          { id: 'p2a', text: 'The vice is the only thing here I did not choose.', emphasis: 'did not choose' },
        ],
        direction: 'Quieter on the second line: it is the aside, not the point.',
        target_seconds: 14,
        visual: {
          note: 'Closer: hands on the handle, nothing else in frame',
          media: { kind: 'media', id: 'sha256:9b1f4c2a' },
          from: 12.5,
          to: 18,
        },
      },
      {
        id: 'c3',
        label: '3',
        title: 'The clamp rack',
        lines: [
          {
            id: 'l3a',
            label: '3a',
            text: 'Four of these clamps are the cheap ones I bought first, and the two at the end are the ones I should have bought instead.',
          },
          { id: 'l3b', label: '3b', text: 'Nothing on this rack was expensive.' },
        ],
        points: [],
        direction: null,
        target_seconds: 9,
        visual: { note: 'Tight on the rack, then pull focus to the two on the end', media: null, from: null, to: null },
      },
      {
        id: 'c4',
        label: '4',
        title: 'The first cut',
        lines: [
          { id: 'l4a', label: '4a', text: 'Every project starts the same way: mark the line twice, then cut once.' },
          { id: 'l4b', label: '4b', text: 'This is the part I still get wrong.' },
        ],
        points: [{ id: 'p4a', text: 'Slow down on “twice”.', emphasis: 'twice' }],
        direction: 'Look at the saw, not the camera, for the whole card.',
        target_seconds: 12,
        visual: { note: 'Over the shoulder, wide enough to see both hands', media: null, from: null, to: null },
      },
    ],
    pickups: [
      {
        id: 'pk1',
        line_id: 'l2b',
        title: 'Slower read',
        text_override: 'It opens a great deal wider than it looks.',
        points: null,
        direction: 'Half the pace, same volume.',
        target_seconds: 6,
        status: 'open',
      },
      {
        id: 'pk2',
        line_id: 'l3a',
        title: 'Shortened',
        text_override: 'Four of these are the cheap ones.',
        points: [{ id: 'pk2a', text: 'Land the word cheap.', emphasis: 'cheap' }],
        direction: null,
        target_seconds: 5,
        status: 'recorded',
      },
      {
        id: 'pk3',
        line_id: 'l1b',
        title: 'Warmer',
        text_override: null,
        points: null,
        direction: null,
        target_seconds: 4,
        status: 'dismissed',
      },
    ],
    archived_at: null,
  };
}

/** The same script as another writer leaves it: line 2a is no longer the words the panel holds. */
function scriptChangedElsewhere(): Script {
  const script = benchBuildScript();
  return {
    ...script,
    cards: script.cards.map((card) =>
      card.id !== 'c2'
        ? card
        : {
            ...card,
            lines: card.lines.map((line) =>
              line.id === 'l2a'
                ? { ...line, text: 'The vice came with the bench, out of a school that closed.' }
                : line,
            ),
          },
    ),
  };
}

export interface Scenario {
  /** True when the pack runs as it does in the editor, with its real engine and the browser's own devices. */
  readonly live?: boolean;
  /** Put the project in the state this shot starts from, before the panel is mounted. */
  readonly seed?: (documents: FakeDocuments) => void;
  /** Drive the panel to the state this shot is of. */
  readonly drive: () => Promise<void>;
}

function seeded(documents: FakeDocuments): void {
  documents.seed(SCRIPT_DOCUMENT_ID, SCRIPT_KIND, benchBuildScript());
}

export const SCENARIOS: Readonly<Record<string, Scenario>> = {
  /**
   * The panel as the editor runs it, with the pack's real recording engine, IndexedDB,
   * Web Locks and MediaRecorder. Only the documents surface and the editor's Stop bar are
   * stand-ins. The proof script drives it with Chromium's own fake camera and microphone.
   */
  live: {
    live: true,
    seed: seeded,
    async drive() {
      await waitFor(SCRIPT_VIEW);
    },
  },

  /** Nothing written down yet: the two ways to write a script. */
  empty: {
    async drive() {
      await waitFor(START);
    },
  },

  /** The cue files read, with what cannot come across listed before anything is created. */
  import: {
    async drive() {
      await waitFor(START);
      chooseFile(CUE_INPUT, 'example-cues.json', JSON.stringify(cueFile));
      await settle();
      chooseFile(PICKUPS_INPUT, 'example-pickups.json', JSON.stringify(pickupsFile));
      await waitFor(IMPORT_PREVIEW);
      await settle();
    },
  },

  /** The whole script, read as it will be spoken. */
  script: {
    seed: seeded,
    async drive() {
      await waitFor(SCRIPT_VIEW);
      await settle();
    },
  },

  /** One line open for editing, with words typed into it and nothing committed yet. */
  editing: {
    seed: seeded,
    async drive() {
      await waitFor(SCRIPT_VIEW);
      click(CONFLICT_LINE);
      await settle(80);
      typeInto(CONFLICT_LINE, 'The vice came with the bench, out of a school that was closing down in 2004.');
      await settle(80);
    },
  },

  /** A save that found the stored script changed under the edit: both versions, and the choice. */
  conflict: {
    seed: seeded,
    async drive() {
      await waitFor(SCRIPT_VIEW);
      // Another surface writes the line this panel is about to edit.
      shotDocuments().write(SCRIPT_DOCUMENT_ID, scriptChangedElsewhere());
      click(CONFLICT_LINE);
      await settle(80);
      typeInto(CONFLICT_LINE, 'The vice came with the bench, out of a school closing down.');
      press('Enter', { meta: true });
      await waitFor(CONFLICT);
      await settle();
    },
  },

  /** The rehearsal: one thing to read at a time, with the clock beside it. */
  rehearse: {
    seed: seeded,
    async drive() {
      await waitFor(SCRIPT_VIEW);
      click(findText('button', 'Rehearse'));
      await waitFor(REHEARSE);
      await settle(400);
    },
  },

  /** The pickups: one open, one recorded, one set aside. */
  pickups: {
    seed: seeded,
    async drive() {
      await waitFor(SCRIPT_VIEW);
      click(findText('button', 'Pickups'));
      await waitFor(PICKUPS);
      await settle();
    },
  },

  /** The project could not be read: the panel says so and offers to try again. */
  'load-error': {
    seed: (documents) => {
      documents.list = async () => {
        throw Object.assign(new Error('the runtime could not be reached (no answer from 127.0.0.1:7341)'), {
          status: 503,
        });
      };
    },
    async drive() {
      await waitFor(PROBLEM);
      await settle();
    },
  },
};
