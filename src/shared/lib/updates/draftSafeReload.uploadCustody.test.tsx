// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDocumentNavigationForTests } from '@/shared/lib/navigation/documentNavigation';
import {
  captureDraftReloadWitness,
  flushDraftsBeforeReload,
  registerPendingUpload,
  resetDraftReloadGuardsForTest,
  useGuardedReload,
} from './draftSafeReload';

function browserWarns(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('pending upload custody in the shared reload guard', () => {
  beforeEach(() => { resetDocumentNavigationForTests(); resetDraftReloadGuardsForTest(); });
  afterEach(() => { resetDocumentNavigationForTests(); resetDraftReloadGuardsForTest(); });

  it('holds browser unload, update admission and App reload until the last upload settles', async () => {
    const reloadImpl = vi.fn();
    const { result } = renderHook(() => useGuardedReload(reloadImpl));
    expect(browserWarns()).toBe(false);
    const first = registerPendingUpload('same file name');
    const second = registerPendingUpload('same file name');

    async function expectHeld() {
      expect(browserWarns()).toBe(true);
      expect(captureDraftReloadWitness('update')()).toBe(false);
      expect(captureDraftReloadWitness('reload')()).toBe(false);
      await act(async () => { expect(await result.current.flush()).toBe(false); });
      await act(() => result.current.reload());
      expect(result.current.error).toContain('Upload in progress');
      expect(reloadImpl).not.toHaveBeenCalled();
    }

    await expectHeld();
    first();
    first(); // Idempotent: must not release the other upload.
    await expectHeld();
    second();
    expect(browserWarns()).toBe(false);
    await act(async () => {
      const witness = await result.current.flush();
      expect(witness && witness()).toBe(true);
    });
    await act(() => result.current.reload());
    expect(reloadImpl).toHaveBeenCalledOnce();
    expect(result.current.error).toBeNull();
  });

  it('invalidates earlier admissions even if the new upload settles before validation', async () => {
    const update = await flushDraftsBeforeReload('update');
    const reload = await flushDraftsBeforeReload('reload');
    const release = registerPendingUpload('new work');
    expect(update()).toBe(false);
    expect(reload()).toBe(false);
    release();
    expect(update()).toBe(false);
    expect(reload()).toBe(false);
    expect((await flushDraftsBeforeReload('update'))()).toBe(true);
    expect((await flushDraftsBeforeReload('reload'))()).toBe(true);
  });
});
