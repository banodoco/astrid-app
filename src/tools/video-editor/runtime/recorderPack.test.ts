// @vitest-environment jsdom
// Run the Recorder pack's own tests against the selected banodoco/poms_packs checkout (ASTRID_POMS_CHECKOUT).
//
// The pack is installed, not bundled: it lives with its tests in its own repository, which has no JavaScript runner,
// so this wrapper is the only place its tests execute. Adding a test file to the pack is the only change needed here.
//
// A glob import through an alias that is not defined fails the transform, so `@poms` is always defined (see
// config/vite/pomsSource.ts): when nothing is selected it points at a directory holding no pack, the glob finds
// nothing, and the check below reports it as the declared `poms-checkout` skip rather than a green run of nothing.
import { describe, expect, it } from 'vitest';
import { skipWhen } from '@/test/declaredSkip';

const packTests = import.meta.glob('@poms/tests/recorder/*.test.{ts,tsx}', { eager: true });

describe('the Recorder pack, from the repository that owns it', () => {
  it('ran every test the selected poms_packs checkout carries', (ctx) => {
    skipWhen('poms-checkout', ctx);
    expect(
      Object.keys(packTests),
      'ASTRID_POMS_CHECKOUT carries no tests/recorder/*.test.ts',
    ).not.toHaveLength(0);
  });
});
