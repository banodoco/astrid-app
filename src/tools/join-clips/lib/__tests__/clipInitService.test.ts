import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock dependencies
vi.mock('@/shared/lib/errorHandling/runtimeError', () => ({
  normalizeAndPresentError: vi.fn(),
}));

vi.mock('@/shared/lib/taskCreation', () => ({
  generateUUID: vi.fn().mockReturnValue('mock-uuid'),
}));

import {
  createEmptyClip,
  getCachedClipsCount,
  setCachedClipsCount,
  preloadPosterImages,
  tryConsumePendingJoinClips,
  applyPendingClipActions,
  buildInitialClipsFromSettings,
  padClipsWithEmptySlots,
  type PendingClipAction,
} from '../clipInitService';
import {
  _clearJoinClipsIntentsForTesting,
  notifyJoinClipsIntent,
} from '@/shared/lib/joinClips/intentStore';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import { ApiError } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';

const runtime = vi.hoisted(() => ({ identity: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn() }));
vi.mock('@/integrations/runtime/client', () => ({
  AstridRuntimeClient: class {
    getRecoverableIdentity = runtime.identity;
    getDocument = runtime.get;
    createDocument = runtime.create;
    updateDocument = runtime.update;
  },
}));
vi.mock('@/tools/video-editor/data/typed/timelineBundle', async importOriginal => {
  const { createHash } = await import('node:crypto');
  return {
    ...await importOriginal<typeof import('@/tools/video-editor/data/typed/timelineBundle')>(),
    sha256Hex: async (value: string) => createHash('sha256').update(value).digest('hex'),
  };
});
const kind = 'join.pending-clips';
const identity = { actorId: 'alice', realmId: 'realm-1' };
const documents = new Map<string, unknown>();
async function seed(projectId: string, content: unknown, owner = identity) {
  const id = kind + ':' + await sha256Hex(JSON.stringify([owner.realmId, owner.actorId, projectId]));
  documents.set(id, { document_id: id, project_id: projectId, kind, version: 3, content });
  return id;
}
function resetRuntime() {
  documents.clear();
  runtime.identity.mockReset().mockResolvedValue(identity);
  runtime.get.mockReset().mockImplementation(async (_project: string, id: string) => {
    if (!documents.has(id)) throw new ApiError(404, 'not_found', 'document not found');
    return documents.get(id);
  });
  runtime.create.mockReset().mockImplementation(async (project: string, id: string, kind: string, content: unknown) => {
      if (documents.has(id)) throw new ApiError(409, 'conflict', 'document exists');
      const doc = { document_id: id, project_id: project, kind, version: 1, content };
      documents.set(id, doc);
      return { ...doc, receipt: { project_id: project } };
    });
  runtime.update.mockReset().mockImplementation(async (project: string, id: string, version: number, content: unknown) => {
      const previous = documents.get(id) as { project_id: string; version: number; kind: string } | undefined;
      if (!previous || previous.project_id !== project || previous.version !== version) {
        throw new ApiError(409, 'conflict', 'stale version');
      }
      const doc = { ...previous, version: version + 1, content };
      documents.set(id, doc);
      return { ...doc, receipt: { project_id: project } };
    });
}


describe('createEmptyClip', () => {
  it('creates an empty clip with default values', () => {
    const clip = createEmptyClip();
    expect(clip.id).toBe('mock-uuid');
    expect(clip.url).toBe('');
    expect(clip.loaded).toBe(false);
    expect(clip.playing).toBe(false);
  });
});

describe('getCachedClipsCount', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(normalizeAndPresentError).mockClear();
    _clearJoinClipsIntentsForTesting();
  });

  it('returns 0 for null projectId', () => {
    expect(getCachedClipsCount(null)).toBe(0);
  });

  it('returns 0 when no cached value', () => {
    expect(getCachedClipsCount('project-1')).toBe(0);
  });

  it('returns cached count', () => {
    localStorage.setItem('join-clips-count-project-1', '5');
    expect(getCachedClipsCount('project-1')).toBe(5);
  });

  it('returns 0 and logs when cached count is malformed', () => {
    localStorage.setItem('join-clips-count-project-1', 'not-a-number');
    expect(getCachedClipsCount('project-1')).toBe(0);
    expect(normalizeAndPresentError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ context: 'JoinClipsCache.read.invalid' }),
    );
  });
});

describe('setCachedClipsCount', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('does nothing for null projectId', () => {
    setCachedClipsCount(null, 5);
    expect(localStorage.length).toBe(0);
  });

  it('sets count in localStorage', () => {
    setCachedClipsCount('project-1', 3);
    expect(localStorage.getItem('join-clips-count-project-1')).toBe('3');
  });

  it('removes entry when count is 0', () => {
    localStorage.setItem('join-clips-count-project-1', '5');
    setCachedClipsCount('project-1', 0);
    expect(localStorage.getItem('join-clips-count-project-1')).toBeNull();
  });
});

describe('preloadPosterImages', () => {
  it('preloads URLs not already in the set', async () => {
    const alreadyPreloaded = new Set<string>();

    // Mock Image
    class TestImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      get src() { return this._src; }
      set src(value: string) {
        this._src = value;
        setTimeout(() => this.onload?.(), 0);
      }
    }
    // @ts-expect-error Test assigns a mocked Image constructor.
    globalThis.Image = TestImage;

    await preloadPosterImages(['https://example.com/poster.jpg'], alreadyPreloaded);

    expect(alreadyPreloaded.has('https://example.com/poster.jpg')).toBe(true);
  });

  it('skips already-preloaded URLs', async () => {
    const alreadyPreloaded = new Set(['https://example.com/poster.jpg']);

    const result = await preloadPosterImages(['https://example.com/poster.jpg'], alreadyPreloaded);

    // Should resolve immediately with no promises
    expect(result).toEqual([]);
  });

  it('skips empty URLs', async () => {
    const alreadyPreloaded = new Set<string>();
    const result = await preloadPosterImages(['', ''], alreadyPreloaded);
    expect(result).toEqual([]);
  });
});

describe('applyPendingClipActions', () => {
  it('fills empty slots first', () => {
    const prevClips = [
      { id: 'a', url: '', loaded: false, playing: false },
      { id: 'b', url: 'existing.mp4', loaded: false, playing: false },
    ];

    const actions: PendingClipAction[] = [
      {
        type: 'deferred_insert',
        clip: { id: 'new', url: 'new.mp4', loaded: false, playing: false },
      },
    ];

    const result = applyPendingClipActions(prevClips, actions);
    expect(result[0].url).toBe('new.mp4');
    expect(result[1].url).toBe('existing.mp4');
  });

  it('appends when no empty slots', () => {
    const prevClips = [
      { id: 'a', url: 'a.mp4', loaded: false, playing: false },
      { id: 'b', url: 'b.mp4', loaded: false, playing: false },
    ];

    const actions: PendingClipAction[] = [
      {
        type: 'deferred_insert',
        clip: { id: 'new', url: 'new.mp4', loaded: false, playing: false },
      },
    ];

    const result = applyPendingClipActions(prevClips, actions);
    expect(result).toHaveLength(3);
    expect(result[2].url).toBe('new.mp4');
  });

  it('handles multiple actions correctly', () => {
    const prevClips = [
      { id: 'a', url: '', loaded: false, playing: false },
      { id: 'b', url: '', loaded: false, playing: false },
    ];

    const actions: PendingClipAction[] = [
      { type: 'deferred_insert', clip: { id: 'c1', url: 'c1.mp4', loaded: false, playing: false } },
      { type: 'deferred_insert', clip: { id: 'c2', url: 'c2.mp4', loaded: false, playing: false } },
    ];

    const result = applyPendingClipActions(prevClips, actions);
    expect(result[0].url).toBe('c1.mp4');
    expect(result[1].url).toBe('c2.mp4');
  });
});

describe('project documents: tryConsumePendingJoinClips', () => {
  beforeEach(() => {
    localStorage.clear();
    resetRuntime();
    _clearJoinClipsIntentsForTesting();
    vi.mocked(normalizeAndPresentError).mockClear();
  });

  it('returns empty array when no pending clips exist', async () => {
    const result = await tryConsumePendingJoinClips();
    expect(result).toEqual({ ok: true, value: [], policy: 'best_effort' });
    expect(runtime.get).not.toHaveBeenCalled();
  });

  it('prepares document entries independently of notifications and does not clear without acknowledgement', async () => {
    const activeKey = await seed('project-1', [{
      entryId: 'entry-1', videoUrl: 'https://example.com/document.mp4', thumbnailUrl: 'https://example.com/document.jpg',
      generationId: 'gen-document', timestamp: Date.now(), projectId: 'project-1',
    }]);
    localStorage.setItem('pendingJoinClips:project-1', JSON.stringify([{ videoUrl: 'https://example.com/storage.mp4' }]));
    notifyJoinClipsIntent({ projectId: 'project-1', ...identity });
    const readVideoDuration = vi.fn().mockResolvedValue(7);
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1', readVideoDuration });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0].clip.generationId).toBe('gen-document');
    expect(result.acknowledgement).toMatchObject({ documentId: activeKey, version: 3 });
    expect(documents.get(activeKey)).toBeDefined();
    expect(localStorage.getItem('pendingJoinClips:project-1')).not.toBeNull();
  });

  it('drops expired entries without unacknowledged clearing', async () => {
    const activeKey = await seed('project-1', [{
      entryId: 'old-entry', videoUrl: 'https://example.com/old.mp4', generationId: 'old',
      timestamp: Date.now() - (6 * 60 * 1000), projectId: 'project-1',
    }]);
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1' });
    expect(result).toMatchObject({ ok: true, value: [], policy: 'best_effort' });
    expect(result.acknowledgement).toMatchObject({ documentId: activeKey, entryIds: ['old-entry'] });
    expect(documents.get(activeKey)).toBeDefined();
    expect(runtime.update).not.toHaveBeenCalled();
  });

  it('maps recent pending clips and prepares the exact acknowledgement', async () => {
    const now = Date.now();
    const activeKey = await seed('project-1', [
      { entryId: 'entry-a', videoUrl: 'https://example.com/a.mp4', thumbnailUrl: 'https://example.com/a.jpg',
        generationId: 'gen-a', timestamp: now, projectId: 'project-1' },
      { entryId: 'empty', videoUrl: '', generationId: 'skip-empty', timestamp: now, projectId: 'project-1' },
    ]);
    const readVideoDuration = vi.fn().mockResolvedValue(12);
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1', readVideoDuration });
    expect(readVideoDuration).toHaveBeenCalledTimes(1);
    expect(readVideoDuration).toHaveBeenCalledWith('https://example.com/a.mp4');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0].type).toBe('deferred_insert');
    expect(result.value[0].clip.url).toBe('https://example.com/a.mp4');
    expect(result.value[0].clip.posterUrl).toBe('https://example.com/a.jpg');
    expect(result.value[0].clip.durationSeconds).toBe(12);
    expect(result.value[0].clip.generationId).toBe('gen-a');
    expect(result.acknowledgement).toMatchObject({ documentId: activeKey, version: 3, entryIds: ['entry-a', 'empty'] });
    await expect(result.acknowledgement?.acknowledge()).resolves.toBeUndefined();
    expect(documents.get(activeKey)).toBeDefined();
    expect(documents.get(activeKey)).toMatchObject({ version: 4, content: [] });
    expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-1', activeKey, 3, [], expect.any(String));
  });

  it('prepares scoped queues for the active project only', async () => {
    const now = Date.now();
    const activeKey = await seed('project-1', [{
      entryId: 'entry-a', videoUrl: 'https://example.com/a.mp4', generationId: 'gen-a', timestamp: now, projectId: 'project-1',
    }]);
    const otherProjectKey = await seed('project-2', [{
      entryId: 'entry-b', videoUrl: 'https://example.com/b.mp4', generationId: 'gen-b', timestamp: now, projectId: 'project-2',
    }]);
    const readVideoDuration = vi.fn().mockResolvedValue(9);
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1', readVideoDuration });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0].type).toBe('deferred_insert');
    expect(result.value[0].clip.generationId).toBe('gen-a');
    expect(result.acknowledgement).toMatchObject({ documentId: activeKey, version: 3 });
    expect(documents.get(activeKey)).toBeDefined();
    expect(documents.get(otherProjectKey)).toBeDefined();
    expect(runtime.get).not.toHaveBeenCalledWith('project-2', otherProjectKey);
    expect(runtime.update).not.toHaveBeenCalled();
  });

  it('refuses malformed pending payloads and logs explicitly without clearing', async () => {
    const key = await seed('project-1', { bad: 'shape' });
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1' });
    expect(result).toMatchObject({
      ok: false,
      errorCode: 'pending_join_clips_invalid_payload',
      policy: 'degrade',
      recoverable: true,
    });
    expect(documents.get(key)).toMatchObject({ version: 3, content: { bad: 'shape' } });
    expect(runtime.update).not.toHaveBeenCalled();
    expect(normalizeAndPresentError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ context: 'JoinClipsPage.pendingClipsInvalid' }),
    );
  });
});

describe('buildInitialClipsFromSettings', () => {
  it('builds clips from multi-clip format', () => {
    const settings = {
      clips: [
        { url: 'clip1.mp4', posterUrl: 'poster1.jpg', durationSeconds: 5 },
        { url: 'clip2.mp4', posterUrl: 'poster2.jpg' },
      ],
      transitionPrompts: [{ clipIndex: 1, prompt: 'transition prompt' }],
    } as unknown;

    const result = buildInitialClipsFromSettings(settings);

    expect(result.clips).toHaveLength(2);
    expect(result.clips[0].url).toBe('clip1.mp4');
    expect(result.posterUrlsToPreload).toContain('poster1.jpg');
    expect(result.transitionPrompts).toHaveLength(1);
  });

  it('builds clips from legacy two-video format', () => {
    const settings = {
      startingVideoUrl: 'start.mp4',
      startingVideoPosterUrl: 'start-poster.jpg',
      endingVideoUrl: 'end.mp4',
      endingVideoPosterUrl: 'end-poster.jpg',
      clips: [],
    } as unknown;

    const result = buildInitialClipsFromSettings(settings);

    expect(result.clips).toHaveLength(2);
    expect(result.clips[0].url).toBe('start.mp4');
    expect(result.clips[1].url).toBe('end.mp4');
    expect(result.posterUrlsToPreload).toHaveLength(2);
  });

  it('returns empty arrays for settings with no clips', () => {
    const settings = { clips: [] } as unknown;
    const result = buildInitialClipsFromSettings(settings);
    expect(result.clips).toHaveLength(0);
    expect(result.transitionPrompts).toHaveLength(0);
  });

  it('builds legacy transition prompts', () => {
    const settings = {
      startingVideoUrl: 'start.mp4',
      endingVideoUrl: 'end.mp4',
      prompt: 'smooth transition',
      clips: [],
    } as unknown;

    const result = buildInitialClipsFromSettings(settings);
    expect(result.transitionPrompts).toHaveLength(1);
    expect(result.transitionPrompts[0].prompt).toBe('smooth transition');
  });
});

describe('padClipsWithEmptySlots', () => {
  it('returns 2 empty clips for empty input', () => {
    const result = padClipsWithEmptySlots([]);
    expect(result).toHaveLength(2);
    expect(result[0].url).toBe('');
    expect(result[1].url).toBe('');
  });

  it('pads single clip to 2', () => {
    const clips = [{ id: '1', url: 'a.mp4', loaded: false, playing: false }];
    const result = padClipsWithEmptySlots(clips);
    expect(result).toHaveLength(2);
    expect(result[0].url).toBe('a.mp4');
    expect(result[1].url).toBe('');
  });

  it('adds trailing empty slot for 2+ clips', () => {
    const clips = [
      { id: '1', url: 'a.mp4', loaded: false, playing: false },
      { id: '2', url: 'b.mp4', loaded: false, playing: false },
    ];
    const result = padClipsWithEmptySlots(clips);
    expect(result).toHaveLength(3);
    expect(result[2].url).toBe('');
  });

  it('adds trailing empty slot for 3+ clips', () => {
    const clips = [
      { id: '1', url: 'a.mp4', loaded: false, playing: false },
      { id: '2', url: 'b.mp4', loaded: false, playing: false },
      { id: '3', url: 'c.mp4', loaded: false, playing: false },
    ];
    const result = padClipsWithEmptySlots(clips);
    expect(result).toHaveLength(4);
  });
});
