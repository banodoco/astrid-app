import { describe, expect, it } from 'vitest';
import { lastRunFromReport, lastRunNotice } from './lastRun.ts';
import renderedManifest from './__fixtures__/rendered-install-manifest.json';

describe('last terminal rollback receipt version attribution', () => {
  const versions = renderedManifest.versions;
  const receipt = (still: unknown) => lastRunFromReport(
    'Astrid diagnostics\nLast installer run (last-run.json): ' + JSON.stringify({
      format: 'astrid-last-run/v1', kind: 'rolled-back', start: 15, target: 16, still, reason: 'error',
    }),
  );

  it.each([
    { still: 15, health: 15, expected: '0.0.15' },
    { still: 15, health: 14, expected: '0.0.15' },
    { still: undefined, health: 14, expected: 'an earlier version' },
    { still: '15', health: 14, expected: 'an earlier version' },
  ])('uses the receipt still=$still rather than health=$health', ({ still, health, expected }) => {
    const parsed = receipt(still);
    expect(parsed).not.toBeNull();
    expect(lastRunNotice(parsed, health, 16, versions)).toEqual({
      title: "The update to 0.1.0 didn't finish",
      body: "Astrid went back to " + expected + " and your projects are unchanged. Reason: the new version didn't start.",
      command: 'update',
    });
  });

  it('keeps the recorded target when a newer release is served', () => {
    expect(lastRunNotice(receipt(15), 14, 17, { ...versions, '17': '0.1.1' })).toEqual({
      title: "The update to 0.1.0 didn't finish",
      body: "Astrid went back to 0.0.15 and your projects are unchanged. Reason: the new version didn't start.",
      command: 'update',
    });
  });

  it('does not show the old rollback once health is current', () => {
    expect(lastRunNotice(receipt(15), 16, 16, versions)).toBeNull();
  });
});
