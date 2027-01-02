import type { PublicVisionContent, PublicVisionMilestone } from './publicVisionContent';

// Last verified publication for offline starts and older roadmap snapshots.
// https://github.com/banodoco/astrid-dev/blob/main/releases/18.md
export const verifiedRelease = { number: 18, version: '0.1.2' } as const;

export function latestPublishedRelease(milestones?: PublicVisionMilestone[]) {
  // The feed validator requires increasing release numbers across milestones.
  return milestones?.flatMap(milestone => milestone.releases)
    .filter(release => release.state === 'Released' && release.version).at(-1);
}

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

const guidance = new Map([
  ['in-the-creators-control', {
    title: 'Creators in control',
    statement: 'Creators have the final say over absolutely everything.',
  }],
  ['eliminate-needless-technical-wrangling', {
    statement: 'Your agents handle technical work so you can focus on making stuff.',
  }],
]);

// The roadmap snapshot can predate the release record. Never infer a
// shipped patch by counting briefs, which may be drafts or cancelled.
export function visionHighlights(source: PublicVisionContent): PublicVisionContent {
  return {
    ...source,
    pillars: source.pillars.map(pillar => ({ ...pillar, ...introductions.get(pillar.id) })),
    principles: source.principles.map(principle => {
      const copy = guidance.get(principle.id);
      if (!copy) return principle;
      // The legacy feed puts the short statement in the first paragraph.
      const bodyMarkdown = principle.bodyMarkdown.replace(/^[\s\S]*?(?=\n\s*\n|$)/, copy.statement);
      if (!principle.statement) return { ...principle, title: copy.title ?? principle.title, bodyMarkdown };
      return { ...principle, ...copy, bodyMarkdown };
    }),
    roadmap: source.roadmap?.map(milestone => ({
      ...milestone,
      releases: milestone.releases.map(release => {
        if (release.number !== verifiedRelease.number || release.kind !== 'patch' || milestone.version !== '0.2' ||
            (release.state === 'Released' && release.version)) return release;
        return { ...release, state: 'Released' as const, version: verifiedRelease.version };
      }),
    })),
  };
}
