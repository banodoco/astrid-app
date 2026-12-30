import { describe, it, expect } from 'vitest';
import { STORAGE_KEYS } from '../storage/storageKeys';

describe('STORAGE_KEYS', () => {
  it('exposes only the keys production still reads', () => {
    // S35-2dL: the migrated last-used settings keys are retired. Their choices live in the
    // Runtime app-state seam now, so a new key in this object is a regression, not a rename.
    expect(Object.keys(STORAGE_KEYS)).toEqual([
      'EDITOR_TOUR_SEEN',
      'APPLY_PROJECT_DEFAULTS',
      'APPLY_JOIN_SEGMENTS_DEFAULTS',
    ]);
  });

  describe('APPLY_PROJECT_DEFAULTS', () => {
    it('returns shot-scoped key', () => {
      expect(STORAGE_KEYS.APPLY_PROJECT_DEFAULTS('shot-abc')).toBe('apply-project-defaults-shot-abc');
    });
  });

  describe('join segments keys', () => {
    it('APPLY_JOIN_SEGMENTS_DEFAULTS returns shot-scoped key', () => {
      expect(STORAGE_KEYS.APPLY_JOIN_SEGMENTS_DEFAULTS('shot-def')).toBe('apply-join-segments-defaults-shot-def');
    });
  });
});
