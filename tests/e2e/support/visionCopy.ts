// The site gives these subjects shorter introductions. The raw feed stays
// pinned in each browser test, including all goals, projects and source IDs.
const editorialCopy = new Map<string, { title?: string; descriptor?: string; statement?: string }>([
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
  ['in-the-creators-control', {
    title: 'Creators in control',
    statement: 'Creators have the final say over absolutely everything.',
  }],
  ['eliminate-needless-technical-wrangling', {
    statement: 'Your agents handle technical work so you can focus on making stuff.',
  }],
]);

export function displayedSubject<T extends { id: string; title: string }>(subject: T) {
  return { ...subject, ...editorialCopy.get(subject.id) };
}

export function displayedHeadline(title: string) {
  return title === 'A tool to unlock the artistic potential of the open-source AI community'
    ? 'Unlock the artistic potential of open-source AI'
    : title;
}
