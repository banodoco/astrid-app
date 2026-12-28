import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPendingClipActions, tryConsumePendingJoinClips } from '../clipPendingActions';
import { _clearJoinClipsIntentsForTesting, notifyJoinClipsIntent } from '@/shared/lib/joinClips/intentStore';
import { ApiError } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import type { VideoClip } from '../../clipTypes';

const normalizeAndPresentErrorMock = vi.hoisted(() => vi.fn());
const generateUUIDMock = vi.hoisted(() => vi.fn());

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

vi.mock('@/shared/lib/errorHandling/runtimeError', () => ({
  normalizeAndPresentError: (...args: unknown[]) => normalizeAndPresentErrorMock(...args),
}));

vi.mock('@/shared/lib/taskCreation', () => ({
  generateUUID: (...args: unknown[]) => generateUUIDMock(...args),
}));

vi.mock('@/shared/lib/operationResult', () => ({
  operationSuccess: (value: unknown, options?: { policy?: string }) => ({
    ok: true,
    value,
    policy: options?.policy ?? 'best_effort',
    recoverable: false,
  }),
  operationFailure: (error: unknown, options?: { errorCode?: string; policy?: string; message?: string; recoverable?: boolean; cause?: unknown }) => ({
    ok: false,
    error: error instanceof Error ? error : new Error(String(error)),
    errorCode: options?.errorCode ?? 'operation_failed',
    policy: options?.policy ?? 'best_effort',
    message: options?.message ?? (error instanceof Error ? error.message : String(error)),
    recoverable: options?.recoverable ?? true,
    cause: options?.cause,
  }),
}));

function createClip(overrides: Partial<VideoClip> = {}): VideoClip {
  return {
    id: overrides.id ?? 'clip-id',
    url: overrides.url ?? '',
    posterUrl: overrides.posterUrl,
    durationSeconds: overrides.durationSeconds,
    loaded: overrides.loaded ?? false,
    playing: overrides.playing ?? false,
    generationId: overrides.generationId,
  };
}

function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('clipPendingActions', () => {
  const localStorageMock = createLocalStorageMock();

  // The test runner for this suite uses a node environment.
  vi.stubGlobal('localStorage', localStorageMock);

  beforeEach(() => {
    localStorage.clear();
    resetRuntime();
    _clearJoinClipsIntentsForTesting();
    normalizeAndPresentErrorMock.mockReset();
    generateUUIDMock.mockReset();
    generateUUIDMock.mockImplementation(() => 'generated-id');
  });

  it('project documents: returns failure for malformed pending payload without unacknowledged clearing', async () => {
    const key = await seed('project-1', { invalid: true });
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1' });
    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error('Expected tryConsumePendingJoinClips to fail');
    }
    expect(result.errorCode).toBe('pending_join_clips_invalid_payload');
    expect(documents.get(key)).toMatchObject({ version: 3, content: { invalid: true } });
    expect(runtime.update).not.toHaveBeenCalled();
    expect(normalizeAndPresentErrorMock).toHaveBeenCalled();
  });

  it('project documents: drops invalid entries, returns degraded success, and builds clip actions from valid entries', async () => {
    const now = Date.now();
    const key = await seed('project-1', [
      {
        entryId: 'entry-a',
        videoUrl: 'https://cdn.example.com/a.mp4',
        thumbnailUrl: 'https://cdn.example.com/a.png',
        generationId: 'gen-a',
        timestamp: now,
        projectId: 'project-1',
      },
      { entryId: 'bad', videoUrl: 123, generationId: 'invalid', timestamp: now, projectId: 'project-1' },
    ]);
    const result = await tryConsumePendingJoinClips({
      projectId: 'project-1',
      readVideoDuration: async () => 12.5,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('Expected tryConsumePendingJoinClips to succeed');
    }
    expect(result.policy).toBe('degrade');
    expect(result.value).toHaveLength(1);
    expect(result.value[0]).toEqual({
      type: 'deferred_insert',
      clip: {
        id: 'generated-id',
        url: 'https://cdn.example.com/a.mp4',
        posterUrl: 'https://cdn.example.com/a.png',
        durationSeconds: 12.5,
        loaded: false,
        playing: false,
        generationId: 'gen-a',
      },
    });
    expect(result.acknowledgement).toMatchObject({ documentId: key, version: 3, entryIds: ['entry-a'] });
    await expect(result.acknowledgement?.acknowledge()).resolves.toBeUndefined();
    const invalid = { entryId: 'bad', videoUrl: 123, generationId: 'invalid', timestamp: now, projectId: 'project-1' };
    expect(documents.get(key)).toMatchObject({ version: 4, content: [invalid] });
    expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-1', key, 3, [invalid], expect.any(String));
    expect(normalizeAndPresentErrorMock).toHaveBeenCalled();
  });

  it('project documents: notifications never override the authoritative queue or acknowledge it', async () => {
    const key = await seed('project-1', [{
      entryId: 'entry-a', videoUrl: 'https://cdn.example.com/document.mp4',
      generationId: 'gen-document', timestamp: Date.now(), projectId: 'project-1',
    }]);
    localStorage.setItem('pendingJoinClips:project-1', JSON.stringify([{ videoUrl: 'https://cdn.example.com/storage.mp4' }]));
    notifyJoinClipsIntent({ projectId: 'project-1', ...identity });
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1', readVideoDuration: async () => 7 });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('Expected tryConsumePendingJoinClips to succeed');
    }
    expect(result.value).toHaveLength(1);
    expect(result.value[0].clip.url).toBe('https://cdn.example.com/document.mp4');
    expect(result.acknowledgement).toMatchObject({ documentId: key, version: 3 });
    expect(documents.get(key)).toBeDefined();
    expect(localStorage.getItem('pendingJoinClips:project-1')).not.toBeNull();
    expect(runtime.update).not.toHaveBeenCalled();
  });

  it('project documents: returns empty success when only expired/scoped-out entries remain', async () => {
    const key = await seed('project-1', [
      { entryId: 'expired', videoUrl: 'https://cdn.example.com/expired.mp4', generationId: 'gen-expired',
        timestamp: Date.now() - 6 * 60 * 1000, projectId: 'project-1' },
      { entryId: 'foreign', videoUrl: 'https://cdn.example.com/other-project.mp4', generationId: 'gen-other-project',
        timestamp: Date.now(), projectId: 'project-2' },
    ]);
    const result = await tryConsumePendingJoinClips({ projectId: 'project-1' });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('Expected tryConsumePendingJoinClips to succeed');
    }
    expect(result.value).toEqual([]);
    expect(result.acknowledgement).toMatchObject({ documentId: key, version: 3, entryIds: ['expired'] });
    expect(documents.get(key)).toBeDefined();
    expect(runtime.update).not.toHaveBeenCalled();
  });

  it('fills first empty slot before appending remaining pending clips', () => {
    const existing = [
      createClip({ id: 'slot-0', url: '' }),
      createClip({ id: 'slot-1', url: 'https://cdn.example.com/existing.mp4' }),
    ];

    const actions = [
      {
        type: 'deferred_insert' as const,
        clip: createClip({
          id: 'pending-1',
          url: 'https://cdn.example.com/pending-1.mp4',
          posterUrl: 'https://cdn.example.com/pending-1.png',
          durationSeconds: 3,
          loaded: true,
          playing: true,
          generationId: 'gen-1',
        }),
      },
      {
        type: 'deferred_insert' as const,
        clip: createClip({
          id: 'pending-2',
          url: 'https://cdn.example.com/pending-2.mp4',
          durationSeconds: 4,
          generationId: 'gen-2',
          loaded: true,
          playing: true,
        }),
      },
    ];

    const updated = applyPendingClipActions(existing, actions);

    expect(updated).toHaveLength(3);
    expect(updated[0]).toMatchObject({
      id: 'slot-0',
      url: 'https://cdn.example.com/pending-1.mp4',
      posterUrl: 'https://cdn.example.com/pending-1.png',
      durationSeconds: 3,
      loaded: false,
      playing: false,
      generationId: 'gen-1',
    });
    expect(updated[1].url).toBe('https://cdn.example.com/existing.mp4');
    expect(updated[2]).toEqual(actions[1].clip);
  });
});
