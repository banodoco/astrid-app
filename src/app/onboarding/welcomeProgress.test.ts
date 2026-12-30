import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.resetModules(); window.history.replaceState(null, '', '/'); });
afterEach(() => vi.restoreAllMocks());

describe('welcome entry', () => {
  it.each([
    ['/tools/video-editor', null, 'tour'],
    ['/tools/video-editor?foo=1', 'choose', 'choose'],
    ['/tools/video-editor?connect=1', 'tour', 'connection'],
    ['/tools/video-editor?connect=1', 'complete', 'connection'],
    ['/tools/video-editor?connect=1', null, 'connection'],
    ['/tools/video-editor?connect=1', 'choose', 'connection'],
    ['/tools/video-editor?connect=1', 'local', 'local'],
    // A work link opens the editor (its Runtime gate connects, or says to use a computer) whatever the welcome phase.
    ['/tools/video-editor?project=p', 'tour', 'editor'],
    ['/tools/video-editor?timeline=t', 'choose', 'editor'],
    ['/tools/video-editor?localProject=p', null, 'editor'],
    ['/tools/video-editor?localTimeline=t', 'connection', 'editor'],
    ['/tools/video-editor?project=p&connect=1', 'tour', 'editor'],
    ['/tools/video-editor?project=p&timeline=t&connect=1#edit', 'tour', 'editor'],
    ['/tools/video-editor?entry=editor', null, 'editor'],
    ['/tools/video-editor?entry=editor', 'tour', 'editor'],
    ['/tools/video-editor?entry=editor', 'local', 'editor'],
    ['/tools/video-editor?connect=0', 'local', 'local'],
    ['/tools/video-editor?connect=1', 'local', 'local', true],
    ['/tools/video-editor?connect=1', 'tour', 'local', true],
    ['/tools/video-editor?connect=1', 'connection', 'connection', true],
    ['/tools/video-editor', 'connection', 'connection', true],
    ['/tools/video-editor', 'tour', 'tour', true],
    ['/tools/video-editor', 'choose', 'local', true],
    ['/tools/video-editor', 'local', 'local', true],
    ['/tools/video-editor?project=p', 'choose', 'editor', true],
    ['/tools/video-editor', 'complete', 'editor'],
    ['/tools/other', 'tour', 'editor'],
  ] as const)('routes %s at %s to %s', async (path, phase, expected, localBuild = false) => {
    const { entryFor } = await import('./welcomeProgress');
    expect(entryFor(new URL(`https://astrid.haus${path}`), phase, localBuild)).toBe(expected);
  });

  it.each([
    ['/tools/video-editor', 'connection'],
    ['/tools/video-editor?connect=1', 'connection'],
    ['/tools/video-editor?settings=updates#frame', 'connection'],
    ['/tools/video-editor?project=p&timeline=t', 'editor'],
    ['/tools/video-editor?timeline=t', 'editor'],
    ['/tools/video-editor?localProject=p&connect=1', 'editor'],
    ['/tools/video-editor?entry=editor', 'editor'],
    ['/tools/other', 'editor'],
  ] as const)('on a launched local workspace routes %s to %s without reading browser storage', async (path, expected) => {
    const { localWorkspaceEntryFor } = await import('./welcomeProgress');
    const read = vi.spyOn(Storage.prototype, 'getItem');
    expect(localWorkspaceEntryFor(new URL(path, 'http://127.0.0.1:5180'))).toBe(expected);
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['/tools/video-editor', '/tools/video-editor?connect=1#continue'])('on a launched local workspace treats a remembered destination %s as terminal once', async target => {
    const progress = await import('./welcomeProgress');
    const url = new URL(target, 'http://127.0.0.1:5180');
    progress.rememberSetupDestination(url);
    expect(progress.localWorkspaceEntryFor(url)).toBe('editor');
    expect(progress.localWorkspaceEntryFor(url)).toBe('connection');
  });

  it('a hosted browser that chose fully local never drifts into the hosted connection, but an installer link still connects', async () => {
    const progress = await import('./welcomeProgress');
    progress.writeWelcomeRunMode('local');
    expect(progress.entryFor(new URL('https://astrid.haus/tools/video-editor'), 'connection')).toBe('local');
    expect(progress.entryFor(new URL('https://astrid.haus/tools/video-editor?connect=1'), 'connection')).toBe('connection');
    // The gate removes `connect` from the address; the reload must stay on the connection the link asked for.
    expect(progress.entryFor(new URL('https://astrid.haus/tools/video-editor'), 'connection')).toBe('connection');
  });

  it.each(['/tools/video-editor?project=p&timeline=t#edit', '/tools/video-editor?entry=editor'])('a work link %s marks welcome complete so it is never answered with the demo', async target => {
    const progress = await import('./welcomeProgress');
    expect(progress.entryFor(new URL(target, 'https://astrid.haus'), 'tour')).toBe('editor');
    expect(progress.readWelcomePhase()).toBe('complete');
    expect(progress.entryFor(new URL('/tools/video-editor', 'https://astrid.haus'), progress.readWelcomePhase())).toBe('editor');
  });

  it.each([
    ['hosted', false, null, 'connection'],
    ['local build', true, null, 'local'],
    ['hosted with the local run mode chosen', false, 'local', 'local'],
  ] as const)('migrates a stored retired setup phase (%s) to %s once', async (_name, localBuild, runMode, expected) => {
    localStorage.setItem('astrid:welcome-v1', 'setup');
    if (runMode) localStorage.setItem('astrid:welcome-run-mode-v1', runMode);
    const { readWelcomePhase } = await import('./welcomeProgress');
    expect(readWelcomePhase(localBuild)).toBe(expected);
    expect(localStorage.getItem('astrid:welcome-v1')).toBe(expected);
  });

  it.each(['astrid.runtime.connectedBefore', 'astrid-setup-complete', 'astrid-editor-tour-v1', 'astrid:lastOpenedLocalProjectSlug'])('normalizes legacy marker %s once', async key => {
    localStorage.setItem(key, 'present');
    const { readWelcomePhase } = await import('./welcomeProgress');
    expect(readWelcomePhase()).toBe('complete');
    expect(localStorage.getItem('astrid:welcome-v1')).toBe('complete');
  });

  it('advances the phase record and only writes that record on completion', async () => {
    const progress = await import('./welcomeProgress');
    for (const phase of ['tour', 'choose', 'connection', 'local'] as const) {
      progress.writeWelcomePhase(phase);
      expect(progress.readWelcomePhase()).toBe(phase);
    }
    progress.writeWelcomePhase(null);
    expect(progress.readWelcomePhase()).toBeNull();
    expect(localStorage.getItem('astrid:welcome-v1')).toBeNull();
    progress.writeWelcomePhase('local');
    expect(progress.completeWelcome({ projectId: 'p', timelineId: 't' })).toBe('/tools/video-editor?project=p&timeline=t');
    expect(localStorage.getItem('astrid:welcome-v1')).toBe('complete');
    expect(localStorage.getItem('astrid-setup-complete')).toBeNull();
    expect(localStorage.getItem('astrid-editor-tour-v1')).toBeNull();
  });

  it('keeps complete over every later write, including a write that interleaves with completion, until an explicit reset', async () => {
    const staleTab = await import('./welcomeProgress');
    staleTab.writeWelcomePhase('choose');
    const previousPhase = staleTab.readWelcomePhase();
    staleTab.writeWelcomePhase('connection'); // an install prompt is now open in this tab
    vi.resetModules();
    const otherTab = await import('./welcomeProgress');
    otherTab.completeWelcome();
    staleTab.writeWelcomePhase(previousPhase); // the prompt is dismissed afterwards
    for (const phase of ['tour', 'choose', 'connection', 'local', null] as const) staleTab.writeWelcomePhase(phase);
    expect(localStorage.getItem('astrid:welcome-v1')).toBe('complete');
    expect(staleTab.readWelcomePhase()).toBe('complete');

    staleTab.resetWelcomePhase();
    expect(localStorage.getItem('astrid:welcome-v1')).toBeNull();
    staleTab.writeWelcomePhase('tour');
    expect(staleTab.readWelcomePhase()).toBe('tour');
  });

  it.each([
    ['a normal phase write', 'choose', (tab: typeof import('./welcomeProgress')) => { tab.writeWelcomePhase('connection'); }],
    ['the retired setup migration', 'setup', (tab: typeof import('./welcomeProgress')) => { tab.readWelcomePhase(); }],
    ['a null restoration', 'choose', (tab: typeof import('./welcomeProgress')) => { tab.writeWelcomePhase(null); }],
  ] as const)('keeps a completion that another tab stores between the read and the write of %s', async (_name, stored, act) => {
    localStorage.setItem('astrid:welcome-v1', stored);
    const tabA = await import('./welcomeProgress');
    vi.resetModules();
    const tabB = await import('./welcomeProgress');
    let interleaved = false;
    const { setItem, removeItem } = Storage.prototype;
    // Tab A has done all its reading by the time it mutates; tab B completes right there, ahead of that mutation.
    const interleave = () => {
      if (interleaved) return;
      interleaved = true;
      tabB.completeWelcome();
    };
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      interleave();
      setItem.call(this, key, value);
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) {
      interleave();
      removeItem.call(this, key);
    });

    act(tabA);
    expect(interleaved).toBe(true);
    // The stale tab did win the mutable record...
    expect(localStorage.getItem('astrid:welcome-v1')).not.toBe('complete');
    // ...and a fresh page load still knows the welcome is finished.
    vi.resetModules();
    const fresh = await import('./welcomeProgress');
    expect(fresh.readWelcomePhase()).toBe('complete');
  });

  it.each(['read', 'write'] as const)('adds the write-once marker to a complete record that predates it on %s', async first => {
    localStorage.setItem('astrid:welcome-v1', 'complete');
    const progress = await import('./welcomeProgress');
    if (first === 'read') expect(progress.readWelcomePhase()).toBe('complete');
    else progress.writeWelcomePhase('tour');
    expect(localStorage.getItem('astrid:welcome-v1')).toBe('complete');
    localStorage.setItem('astrid:welcome-v1', 'choose'); // a tab still running the previous release
    vi.resetModules();
    const fresh = await import('./welcomeProgress');
    expect(fresh.readWelcomePhase()).toBe('complete');

    fresh.resetWelcomePhase();
    expect(fresh.readWelcomePhase()).toBeNull();
  });

  it('does not read the legacy connected-before marker as completion again after an explicit reset, and leaves the marker alone', async () => {
    localStorage.setItem('astrid.runtime.connectedBefore', '1');
    const progress = await import('./welcomeProgress');
    expect(progress.readWelcomePhase()).toBe('complete');

    progress.resetWelcomePhase();
    expect(progress.readWelcomePhase()).toBeNull();
    // The hosted gate's own connection memory is not onboarding progress and survives the reset.
    expect(localStorage.getItem('astrid.runtime.connectedBefore')).toBe('1');
    // A later page load in the same browser still starts the tour.
    vi.resetModules();
    const reload = await import('./welcomeProgress');
    expect(reload.readWelcomePhase()).toBeNull();
    reload.writeWelcomePhase('tour');
    expect(reload.readWelcomePhase()).toBe('tour');
  });

  it('keeps an explicit reset in force for the visit when storage cannot record it', async () => {
    localStorage.setItem('astrid.runtime.connectedBefore', '1');
    const progress = await import('./welcomeProgress');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    progress.resetWelcomePhase();
    expect(progress.readWelcomePhase()).toBeNull();
  });

  it.each([
    '/tools/video-editor?runtime=1&runtimeProject=p&runtimeTimeline=t',
    '/tools/video-editor?runtimeProject=p',
    '/tools/video-editor?runtimeTimeline=t',
  ])('treats the legacy Runtime selector link %s as a work link', async path => {
    const { isWorkLink, entryFor } = await import('./welcomeProgress');
    const url = new URL(path, 'https://astrid.haus');
    expect(isWorkLink(url)).toBe(true);
    expect(entryFor(url, 'tour')).toBe('editor');
    expect(localStorage.getItem('astrid:welcome-v1')).toBe('complete');
  });

  it('replaces a legacy Runtime selection instead of leaving it to select another document', async () => {
    const { completeWelcome } = await import('./welcomeProgress');
    window.history.replaceState(null, '', '/tools/video-editor?connect=1&runtime=1&runtimeProject=other&runtimeTimeline=other-t&source=a');

    const selected = new URL(completeWelcome({ projectId: 'p', timelineId: null }), window.location.origin);
    expect([...selected.searchParams]).toEqual([['source', 'a'], ['project', 'p']]);
  });

  it('keeps unrelated parameters and the hash, consumes connect and replaces other document selectors', async () => {
    const { completeWelcome } = await import('./welcomeProgress');
    window.history.replaceState(null, '', '/tools/video-editor?connect=1&source=a&project=old&timeline=old&entry=editor&localProject=x&localTimeline=y&source=b&settings=updates#frame-20');

    const selected = new URL(completeWelcome({ projectId: 'p', timelineId: null }), window.location.origin);
    expect([...selected.searchParams]).toEqual([['source', 'a'], ['source', 'b'], ['settings', 'updates'], ['project', 'p']]);
    expect(selected.hash).toBe('#frame-20');

    const unselected = new URL(completeWelcome(), window.location.origin);
    expect([...unselected.searchParams]).toEqual([['source', 'a'], ['source', 'b'], ['settings', 'updates'], ['entry', 'editor']]);
    expect(unselected.hash).toBe('#frame-20');
  });

  it('continues in memory when browser storage is blocked', async () => {
    const progress = await import('./welcomeProgress');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    progress.writeWelcomePhase('local');
    expect(progress.readWelcomePhase()).toBe('local');
    expect(progress.entryFor(new URL('https://astrid.haus/tools/video-editor'), progress.readWelcomePhase())).toBe('local');
  });

  it('opens the editor from its explicit URL when storage is unavailable in a fresh module', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const progress = await import('./welcomeProgress');
    const target = progress.completeWelcome();
    vi.resetModules();
    const freshProgress = await import('./welcomeProgress');

    expect(target).toBe('/tools/video-editor?entry=editor');
    expect(freshProgress.readWelcomePhase()).toBeNull();
    expect(freshProgress.entryFor(new URL(`https://astrid.haus${target}`), freshProgress.readWelcomePhase())).toBe('editor');
  });

  it.each(['/tools/video-editor?connect=1#continue'])('resumes the installer route for %s after a completed welcome', async target => {
    const progress = await import('./welcomeProgress');
    const url = new URL(target, 'https://astrid.haus');
    expect(progress.entryFor(url, null)).toBe('connection');
    progress.writeWelcomePhase('complete');
    progress.rememberSetupDestination(url);
    expect(progress.entryFor(url, progress.readWelcomePhase())).toBe('connection');
  });

  it('persists the local run-mode choice for a reload and installer handoff', async () => {
    const progress = await import('./welcomeProgress');
    progress.writeWelcomeRunMode('local');
    progress.writeWelcomePhase('local');
    expect(localStorage.getItem('astrid:welcome-run-mode-v1')).toBe('local');
    expect(progress.readWelcomeRunMode()).toBe('local');
    expect(progress.entryFor(new URL('https://astrid.haus/tools/video-editor?connect=1'), progress.readWelcomePhase())).toBe('local');
  });
});
