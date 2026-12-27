import { useEffect, useRef, useState } from 'react';
import { SchemaForm, type StandardSchema } from '../SchemaForm/SchemaForm.tsx';
import {
  component, identifier, readSaved, strength, type Offer, type ReferenceComponent,
  type ReferenceEdit, type ReferenceInspector, type ReferencePreview, type SavedReferences,
} from '../../data/referenceInspector.ts';

type Input = { input: Record<string, unknown>; material?: { kind?: string } };
type Props = {
  inputs: Input[];
  controls: unknown;
  occurrenceId: string;
  revision: string;
  client?: ReferenceInspector | null;
  refresh?: () => void;
};
const schema: StandardSchema = {
  type: 'object',
  properties: { strength: { type: 'number', title: 'Strength', minimum: 0, maximum: 1, default: 1, multipleOf: 0.01 } },
};
const button = 'rounded border px-2 py-1 hover:bg-muted disabled:opacity-50';
const hardRoles = new Set(['source', 'mask', 'start', 'end', 'keyframe']);

function usePlanMediaKinds({ client, inputs, revision }: Props) {
  const lookup = client?.resolveMediaKinds;
  const key = Array.from(new Set(inputs.flatMap(({ input, material }) => (
    !material?.kind && !hardRoles.has(String(input.use)) && typeof input.media === 'string'
      && /^sha256:[a-f0-9]{64}$/.test(input.media) ? [input.media] : []
  )))).join(',');
  const [result, setResult] = useState<{
    lookup: typeof lookup; key: string; revision: string; types: ReadonlyMap<string, string>;
  }>();
  useEffect(() => {
    if (!lookup || !key || !revision) return;
    const controller = new AbortController();
    void lookup(key.split(','), controller.signal).then(types => {
      if (!controller.signal.aborted) setResult({ lookup, key, revision, types });
    }).catch(() => { /* An unknown media kind cannot authorize a new target. */ });
    return () => controller.abort();
  }, [key, lookup, revision]);
  return result && result.lookup === lookup && result.key === key && result.revision === revision
    ? result.types : undefined;
}

function targets({ inputs, occurrenceId, revision }: Props, saved: SavedReferences | null,
  types?: ReadonlyMap<string, string>) {
  const result: ReferencePreview[] = [];
  for (const { input, material } of inputs) {
    const id = input.input_id;
    if (!identifier(id) || inputs.filter((item) => item.input.input_id === id).length !== 1) continue;
    const guide = input.use === 'motion' || input.use === 'layout';
    const components = new Set<ReferenceComponent>();
    const kind = material?.kind?.split('/')[0] || (identifier(input.media) && types?.get(input.media));
    if (identifier(input.media) && !hardRoles.has(String(input.use)) && component(kind) && (!guide || kind === 'video')) {
      components.add(kind);
      if (kind === 'video') components.add('soundtrack');
    }
    // A saved setting can be reset even if its media or provider was removed.
    for (const row of saved?.values ?? []) if (row.input_id === id) components.add(row.component);
    for (const part of components) {
      result.push({ shot_occurrence: occurrenceId, expected_revision: revision, input_id: id,
        component: part, ...(guide ? { as_reference: true } : {}) });
    }
  }
  return result;
}

const valueFor = (saved: SavedReferences | null, target: ReferencePreview) =>
  saved?.values.find((row) => row.input_id === target.input_id && row.component === target.component)?.value;

export function ReferenceControls(props: Props) {
  const { client, refresh } = props;
  const saved = Array.isArray(props.controls) ? readSaved(props.controls[0]) : null;
  const available = targets(props, saved, usePlanMediaKinds(props));
  const [selected, setSelected] = useState<ReferencePreview>();
  const [locked, setLocked] = useState(false);
  if (!available.length) return null;
  const connected = !!(client && refresh && props.revision);
  return (
    <section aria-label="Reference strengths" className="space-y-2 border-t pt-2">
      <h4 className="font-medium">Reference strengths</h4>
      <div className="flex flex-wrap gap-1">
        {available.map((target) => (
          <button type="button" className={button} key={JSON.stringify([target.input_id, target.component])}
            disabled={locked || !connected}
            aria-pressed={selected?.input_id === target.input_id && selected?.component === target.component}
            onClick={() => setSelected(target)}>
            {target.as_reference ? 'Use as reference · ' : ''}{target.input_id} · {target.component}
            {' · '}{valueFor(saved, target) ?? 'Default'}
          </button>
        ))}
      </div>
      {!connected && <p className="text-muted-foreground">Open an editable shot with the reference service to change strengths.</p>}
      {selected && client && refresh && <Editor key={JSON.stringify(selected)}
        target={selected} client={client} saved={saved} refresh={refresh} lock={setLocked} />}
    </section>
  );
}

function Editor({ target, client, saved, refresh, lock }: {
  target: ReferencePreview; client: ReferenceInspector; saved: SavedReferences | null;
  refresh: () => void; lock: (busy: boolean) => void;
}) {
  const [offer, setOffer] = useState<Offer>();
  const [provider, setProvider] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const savedValue = valueFor(saved, target) ?? 1;
  const [draft, setDraft] = useState(() => String(savedValue));
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<ReferenceEdit>();
  const [submitting, setSubmitting] = useState(false);
  const [finished, setFinished] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);
  const current = useRef(true);
  const active = offer ? offer.saved : saved;
  const initial = valueFor(active, target);
  const chosen = offer?.choices.find((choice) => choice.provider === provider);
  const switching = !!(active && chosen && (chosen.provider !== active.binding.provider
    || chosen.digest !== active.binding.digest));
  const disabled = !chosen || (switching && !confirmed) || submitting || !!pending || finished;
  const label = target.input_id + ' · ' + target.component;

  useEffect(() => {
    let disposed = false;
    current.current = true;
    setMessage('Checking available providers…');
    setFinished(false);
    setConfirmed(false);
    setOffer(undefined);
    setProvider('');
    setDraft(String(savedValue));
    void client.preview(target).then((result) => {
      if (disposed) return;
      if (result.kind !== 'preview') {
        setMessage(result.message);
        if (result.kind === 'moved') { setFinished(true); refresh(); }
        return;
      }
      const next = result.offer;
      setOffer(next);
      setMessage(next.remedy);
      setDraft(String(valueFor(next.saved, target) ?? 1));
      const bound = next.choices.find((option) => option.provider === next.saved?.binding.provider
        && option.digest === next.saved.binding.digest);
      setProvider(bound?.provider ?? (next.choices.length === 1 ? next.choices[0].provider : ''));
    }).catch(() => { if (!disposed) setMessage('Reference preview unavailable.'); });
    return () => { disposed = true; current.current = false; };
  }, [target, client, refresh, attempt, savedValue]);

  async function submit(request: ReferenceEdit) {
    if (busy.current || finished) return;
    busy.current = true;
    lock(true);
    setSubmitting(true);
    setMessage('Saving…');
    const outcome = await client.edit(request).catch(() => ({ kind: 'unknown' } as const));
    if (!current.current) return;
    setSubmitting(false);
    if (outcome.kind === 'unknown') {
      setPending(request);
      setMessage('The result is unknown. Check the same request before making another edit.');
      busy.current = false;
      return;
    }
    setPending(undefined);
    if (outcome.kind === 'refused' || outcome.kind === 'unchanged') {
      setMessage(outcome.kind === 'refused' ? outcome.message : 'Already saved.');
      setDraft(String(initial ?? 1));
      setConfirmed(false);
      lock(false);
      busy.current = false;
      return;
    }
    setFinished(true);
    setMessage(outcome.kind === 'accepted' ? 'Saved. Refreshing the timeline.'
      : outcome.kind === 'moved' ? outcome.message : 'Could not verify the saved edit. Refresh the timeline before editing.');
    // Wait for the authoritative composition. Never substitute the draft.
    refresh();
  }

  function commit(value: number) {
    if (disabled || busy.current || !chosen || !offer || !strength(value)) return;
    if (value === (initial ?? 1) && !switching) return;
    void submit({ ...target, request_id: crypto.randomUUID(), value, provider: chosen.provider,
      selection_revision: offer.selection, ...(switching ? { replace_provider: true } : {}) });
  }
  function reset() {
    if (initial === undefined || busy.current || pending || finished) return;
    const { input_id, component, shot_occurrence, expected_revision } = target;
    void submit({ input_id, component, shot_occurrence, expected_revision, request_id: crypto.randomUUID(), reset: true });
  }

  const numeric = draft.trim() ? Number(draft) : NaN;
  return (
    <fieldset className="space-y-2 rounded border p-2" aria-label={label}>
      <legend className="px-1">{label}</legend>
      {target.as_reference && <p>This edits the reference strength. Your guide stays unchanged.</p>}
      {offer && offer.choices.length > 0 && (
        <label className="block">Provider
          <select className="mt-1 w-full rounded border bg-background p-1" value={provider}
            disabled={submitting || !!pending || finished}
            onChange={(event) => {
              setProvider(event.target.value);
              setConfirmed(false);
              setDraft(String(initial ?? 1));
            }}>
            <option value="">Choose a provider</option>
            {offer.choices.map((option) => (
              <option key={option.provider} value={option.provider}>{option.provider} · {option.digest}</option>
            ))}
          </select>
        </label>
      )}
      {switching && active && (
        <div className="rounded border p-2">
          <p>Changing {active.binding.provider} · {active.binding.digest} affects these saved strengths</p>
          <ul>{active.values.map((row) => (
            <li key={JSON.stringify([row.input_id, row.component])}>{row.input_id} · {row.component} · {row.value}</li>
          ))}</ul>
          <label><input type="checkbox" checked={confirmed} disabled={submitting || !!pending || finished}
            onChange={(event) => setConfirmed(event.target.checked)} /> Use this provider for all listed inputs</label>
        </div>
      )}
      {(offer || initial !== undefined) && (
        <>
          <SchemaForm schema={schema} values={{ strength: strength(numeric) ? numeric : initial ?? 1 }}
            disabled={disabled}
            onChange={(_, value) => { if (strength(value)) setDraft(String(value)); }}
            onSliderCommit={(_, value) => commit(value)} />
          <div className="flex flex-wrap items-center gap-1">
            <input type="number" step="any" min={0} max={1} aria-label="Numeric strength"
              className="w-16 rounded border bg-background p-1" disabled={disabled} value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); commit(numeric); }
                if (event.key === 'Escape') setDraft(String(initial ?? 1));
              }} />
            <button type="button" className={button} onClick={() => commit(numeric)}
              disabled={disabled || !strength(numeric) || (numeric === (initial ?? 1) && !switching)}>Apply</button>
            {initial !== undefined && <button type="button" className={button}
              disabled={submitting || !!pending || finished} onClick={reset}>Reset</button>}
          </div>
        </>
      )}
      {message && <p role="status" className="break-words text-muted-foreground">{message}</p>}
      {pending && <button type="button" disabled={submitting} className={button}
        onClick={() => void submit(pending)}>Check saved edit</button>}
      {!pending && !submitting && (finished || (!offer && message) || offer?.remedy) && (
        <button type="button" className={button} onClick={() => {
          refresh();
          busy.current = false;
          lock(false);
          setAttempt((n) => n + 1);
        }}>Refresh controls</button>
      )}
    </fieldset>
  );
}
