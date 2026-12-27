import { afterEach, expect, it, vi } from 'vitest';
import { setRuntimeOrigin } from './connection.ts';
import { RuntimeDataProvider } from './dataProvider.ts';
import { createElement, StrictMode, type PropsWithChildren } from 'react';
import { renderHook } from '@testing-library/react';
import { mountLocalReferenceProvider, useLocalReferenceProvider } from './localReferenceMount.ts';

const selection = {
  expectedIdentity: { actorId: 'editor', realmId: 'realm-1', runtimeInstanceId: 'local-1' },
  localReferenceScope: { origin: 'http://127.0.0.1:51390', mountId: '0123456789abcdef0123456789abcdef', projectId: 'p', timelineId: 't' },
};
const start = () => {
  const send = vi.fn(() => { throw new Error('offline'); });
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('location', { origin: selection.localReferenceScope.origin });
  return send;
};
afterEach(() => vi.unstubAllGlobals());

it('stock App editor provider has no reference authority from project alone', () => {
  const send = start();
  const provider = new RuntimeDataProvider({ projectId: 'p' });
  expect(provider.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
it('verified local mount enables only its selection and revokes captured controls before network access', async () => {
  const send = start();
  const mount = mountLocalReferenceProvider(selection);
  if (!mount) throw new Error('scope unavailable');
  const get = mount.dataProvider.shotComposition.referenceInspector!;
  const port = get('p', 't');
  expect(port).toBeTruthy();
  expect(get('p', 'other')).toBeNull();
  expect(get('wrong', 't')).toBeNull();
  mount.unmount();
  expect(get('p', 't')).toBeNull();
  await expect(port!.preview({shot_occurrence:'occ-film',input_id:'street', component:'image', expected_revision:'r12'})).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it('missing expected identity and foreign page cannot acquire controls', () => {
  const send = start();
  expect(mountLocalReferenceProvider({...selection, expectedIdentity: {...selection.expectedIdentity, realmId: ' '}})).toBeNull();
  vi.stubGlobal('location', {origin: 'https://astrid.haus'});
  expect(mountLocalReferenceProvider(selection)).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
it('revokes old selection on project or timeline change, replacement, and Strict Mode teardown', () => {
  const send = start();
  const wrapper = ({ children }: PropsWithChildren) => createElement(StrictMode, {}, children);
  const initialProps = { project: 'p', timeline: 't', grant: selection };
  const page = renderHook(({ project, timeline, grant }) =>
    useLocalReferenceProvider(grant, project, timeline), { initialProps, wrapper });
  const first = page.result.current!;
  expect(first.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
  page.rerender({ ...initialProps, project: 'q' });
  expect(page.result.current).toBeNull();
  expect(first.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  page.rerender(initialProps);
  const second = page.result.current!;
  page.rerender({ ...initialProps, timeline: 'u' });
  expect(second.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  page.rerender(initialProps);
  const third = page.result.current!;
  const renewed = { ...selection, localReferenceScope: { ...selection.localReferenceScope, mountId: '1'.repeat(32) } };
  page.rerender({ ...initialProps, grant: renewed });
  expect(third.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  const final = page.result.current!;
  expect(final.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
  page.unmount();
  expect(final.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
it('refuses invalid generations and a worker selection', () => {
  const send = start();
  for (const mountId of ['', 'bad', 'f'.repeat(31), 'x'.repeat(32)]) {
    expect(mountLocalReferenceProvider({ ...selection, localReferenceScope: { ...selection.localReferenceScope, mountId } })).toBeNull();
  }
  for (const actorId of ['owner', 'admin', 'astrid-pack-host', 'worker']) {
    expect(mountLocalReferenceProvider({ ...selection, expectedIdentity: { ...selection.expectedIdentity, actorId } })).toBeNull();
  }
  expect(send).not.toHaveBeenCalled();
});
it('a compiled gateway refuses even a local host selection', () => {
  const send = start();
  setRuntimeOrigin({VITE_RUNTIME_ORIGIN: 'http://127.0.0.1:17340'});
  expect(mountLocalReferenceProvider(selection)).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
