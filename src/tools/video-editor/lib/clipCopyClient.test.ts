import { describe, expect, it, vi } from 'vitest';
import {
  CLIP_PREVIEW_QUALITY,
  clipCopyCarriedForward,
  clipCopyDecodedDimensions,
  clipCopyFailure,
  clipCopyPlayback,
  clipCopyPreviewCaption,
  clipCopyProxyFormat,
  clipCopySelection,
  clipCopyView,
  createClipCopyClient,
  type ClipCopyStatus,
  type DeclaredClipCopy,
} from './clipCopyClient.ts';
import { CLIP_COPY_DIGEST, clipCopyFixtureResult, declaredClipCopyFixture } from '../compositions/fixtures/clipCopy.ts';
import { TH1_DELIVERY_CANVAS, TH1_PREVIEW_CANVAS } from '../compositions/fixtures/deliveryReference.ts';
import type { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';

const selection = { project: 'project', revision: 'revision-1', clip: 'clip', quality: CLIP_PREVIEW_QUALITY };
const signal = () => new AbortController().signal;
function fixture(value: unknown = { data: clipCopyFixtureResult(), receipt: {} }, status = 200) {
  const runtime = {
    baseUrl: '/api/runtime', ensureSession: vi.fn().mockResolvedValue({}), readStatus: vi.fn().mockResolvedValue({}),
    objectContentUrl: (id: string) => `/api/runtime/v1/objects/${encodeURIComponent(id)}`,
  };
  const fetcher = vi.fn().mockImplementation(async () => new Response(JSON.stringify(value), { status }));
  return { runtime, fetcher, client: createClipCopyClient(runtime as unknown as AstridRuntimeClient, fetcher) };
}

describe('CR-5 clip copy client', () => {
  it.each(['lookup', 'render'] as const)('sends only the saved selector through the %s route and keeps the supplied request key', async mode => {
    const { client, runtime, fetcher } = fixture();
    const abort = signal();
    await client[mode](selection, 'one-operation', abort);
    await client[mode](selection, 'one-operation', abort);
    expect(runtime.ensureSession).toHaveBeenCalledTimes(2);
    expect(runtime.readStatus).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe(`/api/runtime/v1/clip-renders${mode === 'lookup' ? '/lookup' : ''}`);
      expect(init).toMatchObject({ method: 'POST', signal: abort, redirect: 'error', cache: 'no-store',
        headers: { 'Idempotency-Key': 'one-operation', 'Content-Type': 'application/json' } });
      expect(JSON.parse(init.body)).toEqual(selection);
    }
    expect(runtime.readStatus.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]);
    expect(client.objectUrl('object/id')).toBe('/api/runtime/v1/objects/object%2Fid');
  });

  it('uses the server currentness and admits no browser-supplied snapshot fields', async () => {
    const { client, fetcher } = fixture({ data: clipCopyFixtureResult({ current: false }), receipt: {} });
    const result = await client.lookup({ ...selection, current: true, snapshot: {} } as typeof selection, 'key', signal());
    expect(result.copy?.current).toBe(false);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual(selection);
  });

  it.each(['project_id', 'revision_id', 'clip'] as const)('refuses a response for another %s', async field => {
    const { client } = fixture({ data: { ...clipCopyFixtureResult(), [field]: 'foreign' }, receipt: {} });
    await expect(client.lookup(selection, 'key', signal())).rejects.toThrow('different saved clip');
  });

  it('refuses an uncommitted response and missing managed output identities', async () => {
    await expect(fixture({ data: clipCopyFixtureResult() }).client.lookup(selection, 'key', signal())).rejects.toThrow('committed receipt');
    const data = clipCopyFixtureResult();
    data.copy!.outputs.contact_sheet.object_id = '';
    await expect(fixture({ data, receipt: {} }).client.lookup(selection, 'key', signal())).rejects.toThrow('verified managed media');
  });

  it('preserves a stale-revision refusal', async () => {
    const { client } = fixture({ code: 'conflict', message: 'Save the current revision', details: { reason: 'stale_head' } }, 409);
    await expect(client.render(selection, 'key', signal())).rejects.toMatchObject({ status: 409, details: { reason: 'stale_head' } });
  });

  it('never sends a mutation after an identity fence or cancellation', async () => {
    const { client, runtime, fetcher } = fixture();
    runtime.readStatus.mockRejectedValue(new Error('Runtime instance changed'));
    await expect(client.render(selection, 'key', signal())).rejects.toThrow('Runtime instance changed');
    const controller = new AbortController(); controller.abort();
    await expect(client.render(selection, 'key', controller.signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requires a saved revision for the selected project', () => {
    const config: ResolvedTimelineConfig = { output: { resolution: '320x180', fps: 12, file: 'film.mp4' }, registry: {}, tracks: [], clips: [],
      app: { canonicalComposition: { projectId: 'project', headRevisionId: 'revision-1' } } };
    expect(clipCopySelection(config, 'project', 'clip')).toEqual(selection);
    // EA-2f makes the render quality part of the copy identity: the Stage asks for the preview
    // proxy EA-2g admits automatically, never the full-quality approved copy.
    expect(CLIP_PREVIEW_QUALITY).toBe('preview');
    expect(clipCopySelection(config, 'project', 'clip')?.quality).toBe('preview');
    expect(clipCopySelection(config, 'other', 'clip')).toBeNull();
    expect(clipCopySelection({ ...config, app: {} }, 'project', 'clip')).toBeNull();
  });

  it('refuses a copy quality the clip-render contract does not define', async () => {
    const { client, fetcher } = fixture();
    await expect(client.render({ ...selection, quality: 'draft' } as typeof selection, 'key', signal()))
      .rejects.toThrow('Save the timeline before rendering this clip.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('surfaces terminal task errors and cancellation', () => {
    expect(clipCopyFailure(clipCopyFixtureResult({ state: 'running' }))).toBeNull();
    expect(clipCopyFailure(clipCopyFixtureResult({ state: 'failed', error: 'Renderer unavailable' }))).toBe('Renderer unavailable');
    expect(clipCopyFailure(clipCopyFixtureResult({ state: 'cancelled' }))).toBe('Clip render cancelled.');
  });

  // ---- the astrid.clip-copy.v1 declared copy (138 R1.1b-app) ----

  it.each(['lookup', 'render'] as const)('parses the pinned declared copy binding through the %s route', async mode => {
    const { client } = fixture({ data: clipCopyFixtureResult(), receipt: {} });
    const result = await client[mode](selection, 'key', signal());
    // The payload the Agent's declare_clip_copy emits, verbatim.
    expect(result.copy?.copy_status).toBe('current');
    expect(result.copy?.managed_copy).toEqual({
      media_id: CLIP_COPY_DIGEST, type: 'video', media_type: 'video/webm',
      managedCopy: { digest: CLIP_COPY_DIGEST, entry: 'media/c002fca6817cb46c11dd7f2803aef57fea3a8436a9e3debac2313d4ecb038ab3' },
      copyBinding: { contract: 'astrid.clip-copy.v1', identity: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        timeline: 'timeline', revision: 'revision-1', clip: 'clip', copy: CLIP_COPY_DIGEST, task_id: 'copy-task', attempt_id: 'attempt' },
    });
  });

  const statuses: [ClipCopyStatus, Parameters<typeof clipCopyFixtureResult>[0]][] = [
    ['current', { status: 'current' }],
    // The same copy under another saved revision, or approved under another identity: stale.
    ['stale', { status: 'stale', current: false, declared: declaredClipCopyFixture({ revision: 'revision-0' }) }],
    // The last approved render, bound to the requested revision, with no identity checked here: reopened.
    ['reopened', { status: 'reopened', current: false }],
  ];
  it.each(statuses)('reports a %s copy with its quality and provenance', async (status, options) => {
    const { client } = fixture({ data: clipCopyFixtureResult(options), receipt: {} });
    const view = clipCopyView(await client.lookup(selection, 'key', signal()));
    expect(view).toEqual({
      status, quality: { type: 'video', media_type: 'video/webm' },
      provenance: (options.declared ?? declaredClipCopyFixture()).copyBinding,
    });
  });

  it('reports no settled copy as unavailable', async () => {
    const { client } = fixture({ data: clipCopyFixtureResult({ copy: false, phase: 'copy' }), receipt: {} });
    expect(clipCopyView(await client.lookup(selection, 'key', signal()))).toEqual({ status: 'unavailable', quality: null, provenance: null });
  });

  it('consumes the server status without re-deriving it from current or the bound revision', async () => {
    const stale = fixture({ data: clipCopyFixtureResult({ current: true, status: 'stale' }), receipt: {} }).client;
    const reopened = fixture({ data: clipCopyFixtureResult({ current: false, status: 'reopened' }), receipt: {} }).client;
    expect(clipCopyView(await stale.lookup(selection, 'key', signal())).status).toBe('stale');
    expect(clipCopyView(await reopened.lookup(selection, 'key', signal())).status).toBe('reopened');
  });

  // ---- the Release 19 locked dual proxy format (EA-3b witness 52246401581) ----

  it('names the locked proxy format from the declared copy media type alone', () => {
    expect(clipCopyProxyFormat('video/webm')).toBe('vp9-alpha-webm');
    expect(clipCopyProxyFormat('video/quicktime')).toBe('hevc-alpha-mov');
    expect(clipCopyProxyFormat('  video/webm ; codecs=vp9  ')).toBe('vp9-alpha-webm');
    expect(clipCopyProxyFormat('VIDEO/QUICKTIME')).toBe('hevc-alpha-mov');
    expect(clipCopyProxyFormat('video/mp4')).toBe('unproved');
    expect(clipCopyProxyFormat(null)).toBe('unproved');
    expect(clipCopyProxyFormat(undefined)).toBe('unproved');
  });

  it('plays only the format/browser pairs the ruling proved and keeps CR-5 still everywhere else', () => {
    const safari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';
    const chrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
    const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
    const chromeOnIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1';
    expect(clipCopyPlayback(chrome, 'video/webm')).toBe('native-video');
    expect(clipCopyPlayback(firefox, 'video/webm')).toBe('native-video');
    expect(clipCopyPlayback(safari, 'video/quicktime')).toBe('native-video');
    expect(clipCopyPlayback(safari, 'video/webm')).toBe('still');
    expect(clipCopyPlayback(chrome, 'video/quicktime')).toBe('still');
    expect(clipCopyPlayback(firefox, 'video/quicktime')).toBe('still');
    // A copy declaring neither locked format keeps CR-5's rule rather than a new one.
    expect(clipCopyPlayback(chrome, 'video/mp4')).toBe('native-video');
    expect(clipCopyPlayback(safari, 'video/mp4')).toBe('still');
    expect(clipCopyPlayback(chrome, null)).toBe('native-video');
    expect(clipCopyPlayback(safari, null)).toBe('still');
    // WebKit without a bundled Blink/Gecko engine is counted with Safari.
    expect(clipCopyPlayback(chromeOnIos, 'video/webm')).toBe('still');
  });

  type Damage = (target: Record<string, unknown>) => void;
  const declaredDamages: [string, Damage][] = [
    ['no copy binding', entry => { delete entry.copyBinding; }],
    ['a foreign contract', entry => { const binding = entry.copyBinding as Record<string, unknown>; binding.contract = 'astrid.clip-copy.v2'; }],
    ['no contract', entry => { delete (entry.copyBinding as Record<string, unknown>).contract; }],
    ['a malformed identity', entry => { const binding = entry.copyBinding as Record<string, unknown>; binding.identity = 'a'.repeat(63); }],
    ['no identity', entry => { delete (entry.copyBinding as Record<string, unknown>).identity; }],
    ['other copy bytes', entry => { const binding = entry.copyBinding as Record<string, unknown>; binding.copy = `sha256:${'c'.repeat(64)}`; }],
    ['no saved revision', entry => { const binding = entry.copyBinding as Record<string, unknown>; binding.revision = ''; }],
    ['no clip', entry => { delete (entry.copyBinding as Record<string, unknown>).clip; }],
    ['an archive member that differs from its digest', entry => { const managed = entry.managedCopy as Record<string, unknown>; managed.entry = 'media/other'; }],
    ['a media_id that differs from its digest', entry => { entry.media_id = `sha256:${'c'.repeat(64)}`; }],
    ['no content digest', entry => { delete entry.managedCopy; }],
    ['an unprefixed digest', entry => { const managed = entry.managedCopy as Record<string, unknown>; managed.digest = CLIP_COPY_DIGEST.slice(7); }],
  ];
  it.each(declaredDamages)('refuses a copy declared with %s', async (_damage, damage) => {
    const declared = declaredClipCopyFixture() as unknown as Record<string, unknown>;
    damage(declared);
    const { client } = fixture({ data: clipCopyFixtureResult({ declared: declared as DeclaredClipCopy }), receipt: {} });
    await expect(client.lookup(selection, 'key', signal())).rejects.toThrow('no declared approved copy');
  });

  const copyDamages: [string, Damage][] = [
    ['an unknown copy status', copy => { copy.copy_status = 'fresh'; }],
    ['no copy status', copy => { delete copy.copy_status; }],
    ['a binding for another clip', copy => { (copy.managed_copy as Record<string, unknown>).copyBinding = declaredClipCopyFixture({ clip: 'other-clip' }).copyBinding; }],
    ['no declared copy', copy => { delete copy.managed_copy; }],
  ];
  it.each(copyDamages)('refuses a copy with %s', async (_damage, damage) => {
    const data = clipCopyFixtureResult() as unknown as Record<string, unknown>;
    damage(data.copy as Record<string, unknown>);
    const { client } = fixture({ data, receipt: {} });
    await expect(client.lookup(selection, 'key', signal())).rejects.toThrow('no declared approved copy');
  });
});

// ---- the manual preview (TH-2a): one lower-resolution copy job, no film job ----

describe('manual clip preview', () => {
  it('reads the copy\'s actual decoded dimensions from the media element that played it', () => {
    // A native alpha video reports videoWidth/videoHeight; the middle still reports naturalWidth/naturalHeight.
    expect(clipCopyDecodedDimensions({ videoWidth: 160, videoHeight: 90 })).toEqual({ width: 160, height: 90 });
    expect(clipCopyDecodedDimensions({ naturalWidth: 320, naturalHeight: 180 })).toEqual({ width: 320, height: 180 });
    // Nothing decoded yet, or an element that decoded no size, is not a dimension claim.
    expect(clipCopyDecodedDimensions({ videoWidth: 0, videoHeight: 0 })).toBeNull();
    expect(clipCopyDecodedDimensions({ naturalWidth: 320 })).toBeNull();
    expect(clipCopyDecodedDimensions(null)).toBeNull();
    expect(clipCopyDecodedDimensions(undefined)).toBeNull();
  });

  it('labels the copy with its decoded dimensions and marks a preview as a preview', () => {
    expect(clipCopyPreviewCaption({ width: 160, height: 90 })).toBe('Preview 160×90');
    expect(clipCopyPreviewCaption({ width: 160, height: 90 }, 'full')).toBe('Full quality 160×90');
    expect(clipCopyPreviewCaption({ width: 0, height: 90 })).toBeNull();
    expect(clipCopyPreviewCaption(null)).toBeNull();
  });

  it('renders the same saved input twice under one request key, at the preview quality, and never a film job', async () => {
    const { client, fetcher } = fixture();
    const abort = signal();
    const first = await client.render(selection, 'one-operation', abort);
    const second = await client.render(selection, 'one-operation', abort);
    // One lower-resolution copy job: both requests name the same saved selector, key and quality.
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/api/runtime/v1/clip-renders', '/api/runtime/v1/clip-renders']);
    for (const [, init] of fetcher.mock.calls) {
      expect(init.headers['Idempotency-Key']).toBe('one-operation');
      expect(JSON.parse(init.body)).toEqual(selection);
    }
    expect(selection.quality).toBe(CLIP_PREVIEW_QUALITY);
    // Alpha: the copy the Stage plays is the locked VP9-alpha proxy, not an opaque film frame.
    expect(clipCopyProxyFormat(first.copy?.managed_copy.media_type)).toBe('vp9-alpha-webm');
    expect(clipCopyProxyFormat(second.copy?.managed_copy.media_type)).toBe('vp9-alpha-webm');
  });

  it('counts lookups and checks separately and never asks for a film render', async () => {
    const { client, fetcher, runtime } = fixture();
    await client.lookup(selection, 'lookup-key', signal());
    await client.render(selection, 'render-key', signal());
    const route = (path: string) => fetcher.mock.calls.filter(([url]) => url === path).length;
    expect(route('/api/runtime/v1/clip-renders/lookup')).toBe(1);
    expect(route('/api/runtime/v1/clip-renders')).toBe(1);
    // The manual preview only ever talks to the per-clip copy routes, never the film render path.
    expect(fetcher.mock.calls.every(([url]) => url.startsWith('/api/runtime/v1/clip-renders'))).toBe(true);
    // Timing: the session and instance are checked before each request, never after.
    expect(runtime.readStatus.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]);
    expect(runtime.readStatus.mock.invocationCallOrder[1]).toBeLessThan(fetcher.mock.invocationCallOrder[1]);
  });

  it('keeps the preview quality and request key across a retry and reports a stale copy as stale', async () => {
    const { client, fetcher } = fixture({ data: clipCopyFixtureResult({ current: false, status: 'stale' }), receipt: {} });
    const first = await client.render(selection, 'retry-key', signal());
    const retry = await client.render(selection, 'retry-key', signal());
    expect(clipCopyView(first).status).toBe('stale');
    expect(clipCopyView(retry).status).toBe('stale');
    expect(new Set(fetcher.mock.calls.map(([, init]) => init.headers['Idempotency-Key']))).toEqual(new Set(['retry-key']));
    expect(fetcher.mock.calls.every(([, init]) => JSON.parse(init.body).quality === 'preview')).toBe(true);
  });
});

// ---- delivery quality (TH-2b): a warm preview is never the delivery ----

describe('delivery quality', () => {
  it('starts from a warm preview: one lookup returns the settled copy and opens no job', async () => {
    const { client, fetcher } = fixture();
    const result = await client.lookup(selection, 'warm', signal());
    // The saved source already carries a settled copy, so the warm start is a hit, not a render.
    expect(clipCopyView(result).status).toBe('current');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe('/api/runtime/v1/clip-renders/lookup');
  });

  it('hits the same copy on a repeat lookup of the same saved source', async () => {
    const { client, fetcher } = fixture();
    const first = await client.lookup(selection, 'warm', signal());
    const second = await client.lookup(selection, 'warm', signal());
    // Repeat hit: the same saved selector names the same copy bytes and the same job identity.
    expect(second.copy?.outputs.clip_copy.object_id).toBe(first.copy?.outputs.clip_copy.object_id);
    expect(second.copy?.managed_copy.managedCopy.digest).toBe(first.copy?.managed_copy.managedCopy.digest);
    expect(second.copy?.task_id).toBe(first.copy?.task_id);
    expect(second.copy?.attempt_id).toBe(first.copy?.attempt_id);
    // The adapter frames: both requests carry only the saved selector, at the preview quality.
    for (const [, init] of fetcher.mock.calls) expect(JSON.parse(init.body)).toEqual(selection);
  });

  it('misses on a changed source and carries the warm copy forward as stale', async () => {
    const changed = { ...selection, revision: 'revision-2' };
    const { client, fetcher } = fixture({
      data: clipCopyFixtureResult({
        revision: 'revision-2', current: false, status: 'stale',
        declared: declaredClipCopyFixture({ revision: 'revision-2' }),
      }),
      receipt: {},
    });
    const result = await client.lookup(changed, 'warm', signal());
    // The request names the changed source, so the server can only report a miss.
    expect(JSON.parse(fetcher.mock.calls[0][1].body).revision).toBe('revision-2');
    expect(clipCopyView(result).status).toBe('stale');
    // The warm copy under the retired revision is carried forward marked stale, never promoted.
    expect(clipCopyCarriedForward(clipCopyFixtureResult()).copy?.copy_status).toBe('stale');
    expect(clipCopyCarriedForward(clipCopyFixtureResult()).copy?.current).toBe(false);
  });

  it('refuses a failed copy with the task message and reports no settled copy', async () => {
    const { client } = fixture({
      data: clipCopyFixtureResult({ state: 'failed', error: 'Renderer unavailable', copy: false, phase: 'copy' }),
      receipt: {},
    });
    const result = await client.render(selection, 'fail', signal());
    // A failed delivery attempt is an explicit refusal, never a silent empty scene.
    expect(clipCopyFailure(result)).toBe('Renderer unavailable');
    expect(clipCopyView(result)).toEqual({ status: 'unavailable', quality: null, provenance: null });
  });

  it('names the preview at half the TH-1 delivery size and never as the delivery resolution', () => {
    // The media element that played the copy reports the actual decoded frames.
    const decoded = clipCopyDecodedDimensions({ videoWidth: TH1_PREVIEW_CANVAS.width, videoHeight: TH1_PREVIEW_CANVAS.height });
    expect(decoded).toEqual({ width: 160, height: 90 });
    // TH-1 renders at 320x180: the preview is half on each axis, so it is never the delivery size.
    expect(decoded!.width * 2).toBe(TH1_DELIVERY_CANVAS.width);
    expect(decoded!.height * 2).toBe(TH1_DELIVERY_CANVAS.height);
    expect(decoded!.width).toBeLessThan(TH1_DELIVERY_CANVAS.width);
    // The caption marks the copy a preview, so a half-resolution proxy is never read as delivery.
    expect(clipCopyPreviewCaption(decoded)).toBe('Preview 160×90');
    expect(clipCopyPreviewCaption({ width: TH1_DELIVERY_CANVAS.width, height: TH1_DELIVERY_CANVAS.height }, 'full'))
      .toBe('Full quality 320×180');
  });
});
