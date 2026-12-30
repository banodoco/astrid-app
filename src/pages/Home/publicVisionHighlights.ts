import type { PublicVisionContent } from './publicVisionContent';

// Editorial introductions for the website. Keep the published explanations,
// goals and project links attached to their stable subject IDs.
const introductions = new Map([
  ['artistic-ambition', {
    title: 'A tool for artistic ambition',
    descriptor: 'Astrid is for people who want to push themselves and their work further.',
  }],
  ['liquid-software', {
    title: 'Agent-powered molten software',
    descriptor: 'Solid software feels old-school. Your agent can reshape your tools without starting from scratch.',
  }],
  ['compounding-intelligence', {
    title: 'Unlocking collective intelligence',
    descriptor: 'A technique one artist discovers can become the starting point for everyone else.',
  }],
  ['shared-endeavour', {
    title: 'A tool we shape together',
    descriptor: 'Artists and developers shape Astrid together, from the first sketch of an idea to the tools we release.',
  }],
]);

// The roadmap snapshot can predate the release record. Never infer a
// shipped patch by counting briefs, which may be drafts or cancelled.
// https://github.com/banodoco/astrid-dev/blob/main/releases/18.md
export function visionHighlights(source: PublicVisionContent): PublicVisionContent {
  return {
    ...source,
    pillars: source.pillars.map(pillar => ({ ...pillar, ...introductions.get(pillar.id) })),
    roadmap: source.roadmap?.map(milestone => ({
      ...milestone,
      releases: milestone.releases.map(release => {
        if (release.number !== 18 || release.kind !== 'patch' || milestone.version !== '0.2') return release;
        return { ...release, state: 'Released' as const, version: '0.1.2' };
      }),
    })),
  };
}
