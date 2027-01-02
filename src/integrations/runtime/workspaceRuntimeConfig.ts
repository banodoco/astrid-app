export const WORKSPACE_RUNTIME_CONFIG_PATH = '/runtime-config/v1/workspace.json';
export const LOCAL_WORKSPACE_ORIGIN_HEADER = 'x-astrid-local-workspace-origin';

export interface WorkspaceRuntimeConfig {
  actorId: string;
  realmId: string;
  runtimeInstanceId: string;
  localWorkspaceProxy?: true;
}

const localWorkspaceOrigins = new WeakMap<WorkspaceRuntimeConfig, string>();

/** Only a config read from the preview proxy carries its origin proof. */
export function localWorkspaceProxyOrigin(config: WorkspaceRuntimeConfig): string | undefined {
  return localWorkspaceOrigins.get(config);
}

function isLoopbackHttp(url: URL): boolean {
  return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && Boolean(url.port);
}

/** Reads in flight for one href, per `fetch`, so simultaneous callers share one request. */
const inflightConfigReads = new WeakMap<typeof fetch, Map<string, Promise<WorkspaceRuntimeConfig | undefined>>>();

/**
 * The page asks for its workspace config from several hooks at once — an open makes about a dozen
 * reads, three of them in the same millisecond — so concurrent callers share one request. Only
 * concurrent callers share: a read that starts later still reaches the proxy, which is what lets
 * the next read observe a moved Runtime (`client.ts` discovery binding).
 */
function sharedConfigRead(fetchImpl: typeof fetch, href: string): Promise<WorkspaceRuntimeConfig | undefined> {
  let byHref = inflightConfigReads.get(fetchImpl);
  if (!byHref) {
    byHref = new Map();
    inflightConfigReads.set(fetchImpl, byHref);
  }
  const running = byHref.get(href);
  if (running) return running;
  const read = readWorkspaceRuntimeConfig(fetchImpl, href).finally(() => {
    if (byHref.get(href) === read) byHref.delete(href);
  });
  byHref.set(href, read);
  return read;
}

/** One read, with its own deadline. `undefined` means "no usable config": each caller picks its own fallback. */
async function readWorkspaceRuntimeConfig(fetchImpl: typeof fetch, href: string): Promise<WorkspaceRuntimeConfig | undefined> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4_000);
  try {
    const url = new URL(href);
    const response = await fetchImpl(url.href, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok || (response.url && new URL(response.url).origin !== url.origin)) return undefined;
    const config: unknown = await response.json();
    if (!config || typeof config !== 'object' || Array.isArray(config)) return undefined;
    const value = config as Record<string, unknown>;
    if (value.schemaVersion !== 1
      || Object.keys(value).sort().join(',') !== 'actorId,endpoint,realmId,runtimeInstanceId,schemaVersion'
      || typeof value.endpoint !== 'string') return undefined;
    const endpoint = new URL(value.endpoint);
    if (!isLoopbackHttp(endpoint)) return undefined;
    const ids = [value.actorId, value.realmId, value.runtimeInstanceId];
    if (ids.some((id) => typeof id !== 'string' || !id.trim())) return undefined;
    const localWorkspaceProxy = isLoopbackHttp(url) && response.headers.get(LOCAL_WORKSPACE_ORIGIN_HEADER) === url.origin;
    const binding: WorkspaceRuntimeConfig = {
      actorId: (value.actorId as string).trim(),
      realmId: (value.realmId as string).trim(),
      runtimeInstanceId: (value.runtimeInstanceId as string).trim(),
      ...(localWorkspaceProxy ? { localWorkspaceProxy: true } : {}),
    };
    if (localWorkspaceProxy) localWorkspaceOrigins.set(binding, url.origin);
    return binding;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

/** A caller's own abort settles its wait; the shared read carries on for the callers still waiting. */
function raceAbort<T>(read: Promise<T>, signal: AbortSignal | undefined): Promise<T | undefined> {
  if (!signal) return read;
  return new Promise<T | undefined>((resolve) => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    const settle = (value: T | undefined) => {
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    };
    void read.then((value) => settle(value), () => settle(undefined));
  });
}

/** The local preview proxy supplies this on every page load; other builds retain their baked binding. */
export async function loadWorkspaceRuntimeConfig(
  fallback: WorkspaceRuntimeConfig | undefined,
  fetchImpl: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<WorkspaceRuntimeConfig | undefined> {
  if (typeof window === 'undefined' || typeof fetchImpl !== 'function') return fallback;
  if (signal?.aborted) return fallback;
  const href = new URL(WORKSPACE_RUNTIME_CONFIG_PATH, window.location.origin).href;
  return (await raceAbort(sharedConfigRead(fetchImpl, href), signal)) ?? fallback;
}
