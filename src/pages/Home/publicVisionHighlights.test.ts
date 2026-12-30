import { describe, expect, it } from 'vitest';
import { roadmapVisionFixture } from '../../../tests/fixtures/public-vision';
import { parsePublicVisionContent } from './publicVisionContent';
import { visionHighlights } from './publicVisionHighlights';

describe('the Vision overview', () => {
  it('keeps the artwork subjects and the underlying explanations tied to their IDs', () => {
    const source = roadmapVisionFixture();
    const ids = ['artistic-ambition', 'liquid-software', 'compounding-intelligence', 'shared-endeavour'];
    source.pillars.forEach((p, index) => { p.id = ids[index]; });
    const display = visionHighlights(source);
    expect(display.pillars.map(p => p.title)).toEqual([
      'A tool for artistic ambition', 'Agent-powered molten software',
      'Unlocking collective intelligence', 'A tool we shape together',
    ]);
    display.pillars.forEach((p, index) => {
      expect(p.id).toBe(ids[index]);
      expect(p.explanationMarkdown).toBe(source.pillars[index].explanationMarkdown);
      expect(p.descriptor).not.toBe(source.pillars[index].descriptor);
    });
  });
  it('uses the same introduction for each guiding principle and its detail view', () => {
    const source = roadmapVisionFixture();
    const [open, control, local, technical] = visionHighlights(source).principles;
    expect(control.title).toBe('Creators in control');
    expect(control.statement).toBe('Creators have the final say over absolutely everything.');
    expect(technical.statement).toBe('Your agents handle technical work so you can focus on making stuff.');
    expect(control.characteristics).toBe(source.principles[1].characteristics);
    expect(technical.explanationMarkdown).toBe(source.principles[3].explanationMarkdown);
    expect(open).toEqual(source.principles[0]);
    expect(local).toEqual(source.principles[2]);
    const legacy = source.principles[1];
    delete legacy.statement;
    legacy.bodyMarkdown = 'Old opening.\n\nKeep this explanation.';
    expect(visionHighlights(source).principles[1].bodyMarkdown).toBe(control.statement + '\n\nKeep this explanation.');
  });
  it('shows the shipped release even if the cached brief is a draft and leaves the feed untouched', () => {
    const source = roadmapVisionFixture();
    const release = source.roadmap![1].releases[1];
    release.kind = 'patch';
    const display = visionHighlights(source);
    expect(display.roadmap![1].releases[1]).toMatchObject({ state: 'Released', version: '0.1.2' });
    expect(release.state).toBe('Draft');
    expect(parsePublicVisionContent(display).roadmap![1].releases[1].version).toBe('0.1.2');
  });
  it('retains future or legacy subjects and does not invent a patch for an unrelated milestone', () => {
    const source = roadmapVisionFixture();
    const future = { ...source, principles: source.principles.map((p, i) => ({ ...p, id: 'future-' + i })) };
    expect(visionHighlights(future)).toEqual(future);
    source.roadmap![1].releases[1].version = '0.2 probably';
    expect(() => parsePublicVisionContent(source)).toThrow(/roadmap/);
  });
});
