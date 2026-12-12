import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PublicVisionMilestone } from './publicVisionContent';
import { VisionRoadmap } from './VisionRoadmap';

const milestone: PublicVisionMilestone = {
  version: '0.1', title: 'Dependable foundations',
  aimMarkdown: 'Start here.', proofMarkdown: 'Read through to the last line.',
  githubUrl: 'https://example.com/strategy', targetedProjectIds: [],
  releases: [1, 2].map(number => ({
    number, title: 'Release ' + number, kind: 'minor', state: 'Draft',
    highlightMarkdown: 'Release notes', projectIds: [], githubUrl: 'https://example.com/release',
  })),
};

function openCard(phone: boolean, contentHeight: number) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query.includes('max-width') }));
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(contentHeight);
  const view = render(<VisionRoadmap milestones={[milestone]} projects={[]} />);
  fireEvent.click(view.getByRole('button', { name: /Version 0.1/ }), { detail: 1 });
  const card = view.getByRole('region', { name: 'Roadmap details' });
  const body = card.querySelector<HTMLElement>('.astrid-roadmap-detail-body')!;
  return { view, card, body };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Roadmap detail overflow', () => {
  it('leaves a short milestone clear', () => {
    const { card } = openCard(false, 200);
    expect(card.hasAttribute('data-more-below')).toBe(false);
  });

  it.each([false, true])('clears the fade at the last line and keeps Strategy outside the scroll area (phone %s)', phone => {
    const { card, body } = openCard(phone, 500);
    const strategy = within(card).getByRole('link', { name: /read milestone/i });
    expect(body.contains(strategy)).toBe(false);
    expect(card.hasAttribute('data-more-below')).toBe(true);
    fireEvent.scroll(body, { target: { scrollTop: 286 } });
    expect(card.style.getPropertyValue('--detail-fade')).toBe('0.5');
    fireEvent.scroll(body, { target: { scrollTop: 299.8 } });
    expect(card.hasAttribute('data-more-below')).toBe(false);
    fireEvent.scroll(body, { target: { scrollTop: 50 } });
    expect(card.hasAttribute('data-more-below')).toBe(true);
    expect(strategy.getAttribute('href')).toBe(milestone.githubUrl);
  });

  it.each([false, true])('measures a release separately and starts each new release at the top (phone %s)', phone => {
    const { view, card, body } = openCard(phone, 500);
    fireEvent.scroll(body, { target: { scrollTop: 110 } });
    const releases = within(card).getAllByRole('button', { name: /^R[12]/ });
    fireEvent.click(releases[0], { detail: 1 });
    const secondary = view.getByRole('region', { name: 'Release details' });
    const pane = secondary.querySelector<HTMLElement>('.astrid-roadmap-detail-body')!;
    fireEvent.scroll(pane, { target: { scrollTop: 300 } });
    expect(secondary.hasAttribute('data-more-below')).toBe(false);
    expect(card.hasAttribute('data-more-below')).toBe(true);
    fireEvent.click(releases[1], { detail: 1 });
    expect(pane.scrollTop).toBe(0);
    expect(secondary.hasAttribute('data-more-below')).toBe(true);
    expect(body.scrollTop).toBe(110);
  });
});
