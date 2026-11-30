// @vitest-environment node
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RuntimeDataProvider } from './dataProvider.ts';
import {
  RUNTIME_SCHEMA_DIGEST,
  RUNTIME_TARGETED_EXECUTION_CAPABILITY,
} from './contract-metadata.ts';
import { RUNTIME_CLIENT_SCOPES } from './client.ts';

const PROJECT = 'project-real-transfer';
const IMPORT_PATH = '/v1/projects/' + PROJECT + '/media-imports';
const SELECTION_PATH = '/v1/projects/' + PROJECT + '/media-selection';
// The diagnostic Runtime's CAS IO_CHUNK_BYTES is 1 MiB. Use actual bytes
// spanning more than two of those chunks, not a File with a spoofed size.
const RUNTIME_CHUNK_BYTES = 1024 * 1024;
const CATALOG_DIGEST = 'sha256:' + 'b'.repeat(64);

afterEach(() => vi.unstubAllGlobals());

function reply(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(value));
}

describe('Runtime media import actual HTTP transfer', () => {
  it.each([
    ['large-video.mp4', 'video/mp4'],
    ['large-audio.wav', 'audio/wav'],
  ])('sends every byte of %s across the real fetch transport', async (filename, mediaType) => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, String(value)); },
      removeItem: (key: string) => { storage.delete(key); },
    });
    const bytes = new Uint8Array(2 * RUNTIME_CHUNK_BYTES + 137);
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = (index + Math.floor(index / RUNTIME_CHUNK_BYTES) * 17) % 251;
    }
    const expectedDigest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
    // These are transport bytes, not a decodable media fixture. Codec and
    // verified placement remain the real three-products browser's job.
    const file = new File([bytes], filename, { type: mediaType });
    const eagerRead = vi.spyOn(file, 'arrayBuffer');
    let received: { length: number; chunks: number; digest: string; key: string;
      contentLength: string | undefined; contentType: string | undefined;
      filename: string | string[] | undefined; expectedDigest: string | string[] | undefined } | undefined;
    let posts = 0;
    let selectionReads = 0;
    let serverFailure: unknown;

    const serve = async (request: IncomingMessage, response: ServerResponse) => {
      const url = new URL(request.url!, 'http://127.0.0.1');
      if (request.method === 'POST' && url.pathname === IMPORT_PATH) {
        posts++;
        const hash = createHash('sha256');
        let length = 0;
        let chunks = 0;
        for await (const chunk of request) {
          const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          hash.update(part);
          length += part.length;
          chunks++;
        }
        const digest = 'sha256:' + hash.digest('hex');
        const key = String(request.headers['idempotency-key'] ?? '');
        received = { length, chunks, digest, key, contentLength: request.headers['content-length'],
          contentType: request.headers['content-type'], filename: request.headers['x-original-name'],
          expectedDigest: request.headers['x-expected-digest'] };
        // Derive the receipt identity and size from what arrived over HTTP.
        // A shortened, stringified, or otherwise changed body cannot pass.
        reply(response, 201, {
          data: {
            provider: 'runtime', project: PROJECT, import_operation_id: key,
            status: 'completed', task_id: 'task-transfer',
            generation_id: 'generation-transfer', variant_id: 'variant-transfer',
            asset_id: digest, actor_id: 'connector-owner',
            entry: { object_id: digest, media_type: mediaType, size: length, filename },
            duration_seconds: 2.5,
          },
          receipt: {
            receipt_id: 'receipt-transfer', command_kind: 'media.import',
            idempotency_key: key, request_hash: digest, project_id: PROJECT,
            project_seq: [1, 1], event_ids: [], result: {},
            created_at: '2026-09-23T00:00:00Z',
          },
        });
        return;
      }
      request.resume();
      if (url.pathname === '/v1/health') {
        reply(response, 200, { status: 'ok', protocol: 'workspace.v1',
          schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 1, runtime_instance_id: 'runtime-real-transfer' });
      } else if (url.pathname === '/v1/handshake') {
        reply(response, 200, { protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
          session_id: 'session-transfer', actor_id: 'connector-owner', realm_id: 'realm-transfer',
          scopes: [...RUNTIME_CLIENT_SCOPES], capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] });
      } else if (url.pathname === '/v1/realm') {
        reply(response, 200, { realm_id: 'realm-transfer', display_name: 'transfer',
          version: 1, created_at: '2026-09-23T00:00:00Z' });
      } else if (request.method === 'GET' && url.pathname === SELECTION_PATH) {
        selectionReads++;
        if (!received || url.searchParams.get('asset') !== received.digest
          || url.searchParams.get('generation_id') !== 'generation-transfer'
          || url.searchParams.get('variant_id') !== 'variant-transfer') {
          throw new Error('selection does not identify the received bytes');
        }
        reply(response, 200, { asset: received.digest, object_id: received.digest,
          generation_id: 'generation-transfer', variant_id: 'variant-transfer', catalog_digest: CATALOG_DIGEST });
      } else {
        throw new Error('unexpected HTTP request: ' + request.method + ' ' + url.pathname);
      }
    };
    const server = createServer((request, response) => {
      void serve(request, response).catch(error => {
        serverFailure = error;
        if (!response.headersSent) reply(response, 500, { code: 'fixture_error', message: String(error) });
        else response.destroy();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const { port } = server.address() as AddressInfo;
      // No injected Transport and no mocked fetch: use the production
      // RuntimeDataProvider -> AstridRuntimeClient -> WorkspaceClient path.
      const provider = new RuntimeDataProvider({
        projectId: PROJECT, baseUrl: 'http://127.0.0.1:' + port, token: 'transfer-fixture-token',
      });
      const prepared = await provider.prepareMediaImport(file, { expectedDigest, durationSeconds: 2.5 });

      expect(serverFailure).toBeUndefined();
      expect(posts).toBe(1);
      expect(selectionReads).toBe(1);
      expect(received).toMatchObject({
        length: bytes.byteLength, digest: expectedDigest,
        key: prepared.importOperationId, contentLength: String(bytes.byteLength),
        contentType: mediaType, filename, expectedDigest,
      });
      expect(received!.length).toBeGreaterThan(2 * RUNTIME_CHUNK_BYTES);
      expect(received!.chunks).toBeGreaterThan(1);
      expect(received!.key).not.toBe('');
      expect(eagerRead).not.toHaveBeenCalled();
      expect(prepared.entry).toMatchObject({ media_id: expectedDigest, type: mediaType,
        metadata: { extensions: { byteSize: bytes.byteLength } } });
      expect(prepared.mediaSelection).toEqual({
        asset: expectedDigest, object_id: expectedDigest,
        generation_id: 'generation-transfer', variant_id: 'variant-transfer', catalog_digest: CATALOG_DIGEST,
      });
      expect(Object.isFrozen(prepared.mediaSelection)).toBe(true);
      expect(storage.get('astrid.runtime.media-import.v1:' + PROJECT + ':' + prepared.importOperationId))
        .toContain(prepared.importOperationId);
    } finally {
      eagerRead.mockRestore();
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
  });
});
