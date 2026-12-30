// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { roadmapVisionFixture, visionFixture } from '../../../tests/fixtures/public-vision';

function deferredResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}
const response = () => new Response(JSON.stringify(visionFixture()), { status: 200 });
// Module state and the persisted snapshot are one cache across mounts; both must
// start empty so one case's success cannot warm the next case's first render.
beforeEach(() => { vi.resetModules(); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('shared public vision loading', () => {
  it('opens a packaged revision immediately without a separate authenticated request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const script = document.createElement('script');
    script.type = 'application/json';
    script.id = 'astrid-vision-snapshot';
    script.textContent = JSON.stringify(visionFixture());
    document.head.append(script);
    try {
      const module = await import('./publicVisionContent');
      module.preloadPublicVisionContent();
      const hook = renderHook(module.usePublicVisionContent);
      expect(hook.result.current.content?.vision.title).toBe(visionFixture().vision.title);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      script.remove();
    }
  });

  it('paints the cached release and updates the badge through the existing Vision request', async () => {
    const source = roadmapVisionFixture();
    const previous = source.roadmap![1].releases[1];
    Object.assign(previous, { state: 'Released', version: '0.1.2', kind: 'patch' });
    const next = { ...previous, number: 19, version: '0.2.0', githubUrl: previous.githubUrl.replace('18.md', '19.md') };
    source.roadmap![1].releases.push(next);
    source.roadmap![2].releases.push({ ...next, number: 20, state: 'Draft', version: '0.3.0',
      githubUrl: previous.githubUrl.replace('18.md', '20.md') });
    localStorage.setItem('astrid-public-vision', JSON.stringify(source));
    const request = deferredResponse();
    const fetch = vi.fn(() => request.promise);
    vi.stubGlobal('fetch', fetch);
    const module = await import('./publicVisionContent');
    const badge = renderHook(module.usePublishedVersion);
    expect(badge.result.current).toBe('0.2.0');
    expect(fetch).not.toHaveBeenCalled();
    module.preloadPublicVisionContent();
    renderHook(module.usePublicVisionContent);
    source.roadmap![2].releases[0].state = 'Released';
    await act(async () => { request.resolve(new Response(JSON.stringify(source))); });
    await waitFor(() => expect(badge.result.current).toBe('0.3.0'));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('joins a pending Home preload instead of making a second request', async () => {
    const request = deferredResponse();
    const fetch = vi.fn(() => request.promise); vi.stubGlobal('fetch', fetch);
    const module = await import('./publicVisionContent');
    module.preloadPublicVisionContent();
    module.preloadPublicVisionContent();
    const hook = renderHook(module.usePublicVisionContent);
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => { request.resolve(response()); });
    await waitFor(() => expect(hook.result.current.content?.vision.title).toBe(visionFixture().vision.title));
  });

  it('keeps a shared request alive across StrictMode and route disposal', async () => {
    const request = deferredResponse();
    const fetch = vi.fn(() => request.promise); vi.stubGlobal('fetch', fetch);
    const module = await import('./publicVisionContent');
    const first = renderHook(module.usePublicVisionContent, { wrapper: StrictMode });
    first.unmount();
    const second = renderHook(module.usePublicVisionContent, { wrapper: StrictMode });
    expect(fetch).toHaveBeenCalledTimes(1);
    const options = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect((options[1].signal as AbortSignal).aborted).toBe(false);
    await act(async () => { request.resolve(response()); });
    await waitFor(() => expect(second.result.current.content).not.toBeNull());
  });

  it('uses validated cached content immediately and retains it if refresh fails', async () => {
    const initial = deferredResponse(); const refresh = deferredResponse();
    const fetch = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(refresh.promise);
    vi.stubGlobal('fetch', fetch);
    const module = await import('./publicVisionContent');
    const first = renderHook(module.usePublicVisionContent);
    await act(async () => { initial.resolve(response()); });
    await waitFor(() => expect(first.result.current.content).not.toBeNull());
    const saved = first.result.current.content; first.unmount();
    const second = renderHook(module.usePublicVisionContent);
    expect(second.result.current.content).toBe(saved);
    await act(async () => { refresh.resolve(new Response('', { status: 503 })); });
    await waitFor(() => expect(second.result.current.error).toBe(true));
    expect(second.result.current.content).toBe(saved);
  });

  it('clears a failed request so a deliberate retry can succeed', async () => {
    const initial = deferredResponse(); const retry = deferredResponse();
    const fetch = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(retry.promise);
    vi.stubGlobal('fetch', fetch);
    const module = await import('./publicVisionContent');
    const hook = renderHook(module.usePublicVisionContent);
    await act(async () => { initial.resolve(new Response('', { status: 503 })); });
    await waitFor(() => expect(hook.result.current.error).toBe(true));
    expect(hook.result.current.content).toBeNull();
    act(() => hook.result.current.retry());
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => { retry.resolve(response()); });
    await waitFor(() => expect(hook.result.current.content).not.toBeNull());
    expect(hook.result.current.error).toBe(false);
  });
});
