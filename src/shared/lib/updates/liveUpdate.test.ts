// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { activeTransition, noteRelease, resetLiveUpdateForTest, UPDATED_NOTICE_MS, updatedLine } from './liveUpdate.ts';

import renderedManifest from './__fixtures__/rendered-install-manifest.json';

beforeEach(() => resetLiveUpdateForTest());

describe('live update transition', () => {
  it('a new instance on a higher release is an update, and it survives the page reloading itself', () => {
    expect(noteRelease('a', 10, 1000)).toBeNull();
    const transition = noteRelease('b', 11, 2000);
    expect(transition).toEqual({ from: 10, to: 11, until: 2000 + UPDATED_NOTICE_MS });
    expect(updatedLine(transition!, renderedManifest.versions)).toBe('Astrid updated: 0.0.10 → 0.0.11');
    expect(updatedLine(transition!)).toBe('Astrid updated: an earlier version → an earlier version');
    // After the reload the same tab still shows it, until it expires.
    expect(activeTransition(2001)).toEqual(transition);
    expect(activeTransition(2000 + UPDATED_NOTICE_MS)).toBeNull();
  });

  it('names the released versions, including a missing historical label', () => {
    const transition = { from: 15, to: 16 };
    expect(updatedLine(transition, renderedManifest.versions)).toBe('Astrid updated: 0.0.15 → 0.1.0');
    expect(updatedLine(transition, { '16': '0.1.0' })).toBe('Astrid updated: an earlier version → 0.1.0');
  });

  it('the same instance, the same release or a lower one is not an update', () => {
    noteRelease('a', 10);
    expect(noteRelease('a', 11)).toBeNull();
    expect(noteRelease('b', 11)).toBeNull();
    expect(noteRelease('c', 9)).toBeNull();
    expect(noteRelease(undefined, 12)).toBeNull();
  });
});
