import { describe, expect, it, vi } from 'vitest';
import { ApiError, type Transport } from './generated.ts';
import {
  AstridRuntimeClient,
  PACK_MANAGEMENT_CAPABILITY,
  PACK_MANAGEMENT_SCOPE,
  RUNTIME_CLIENT_SCOPES,
  packManagementAvailabilityOf,
  packManagementRefusalReason,
  type PackManagementPreview,
  type PackManagementReceipt,
  type PackManagementView,
} from './client.ts';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from './contract-metadata.ts';

const ACTOR_ID = 'astrid-product';
const REALM_ID = 'realm-pm';
const INSTANCE_ID = 'instance-pm';
const ATTEMPT = 'a'.repeat(32);
const PATH = '/v1/packs/management';

/** The installer-update scope set an older Runtime generation accepts (no pack management). */
const INSTALLER_SCOPES = RUNTIME_CLIENT_SCOPES.filter((scope) => scope !== PACK_MANAGEMENT_SCOPE);
/** The pre-update scope set: neither optional change scope. */
const LEGACY_SCOPES = INSTALLER_SCOPES.filter((scope) => scope !== 'installer:update');

/**
 * The pack-management v1 wire bodies exactly as the Agent emits them
 * (`astrid/core/pack/pack_management.py` over `relationships.py`), kept verbatim
 * so the decoder is proved against the real responses: the preview `commit` is
 * the source Git SHA, every `skipped` row is a `(host, child, reason)` triple,
 * and an actual-use row carries its execution receipt but no display `summary`.
 */
const view = JSON.parse(`{
  "version": 1,
  "revision": 7,
  "transaction_id": "tx-pack-1",
  "packs": [
    {
      "pack_id": "steerable_motion",
      "installed": true,
      "origin": "release",
      "source": "github.com/banodoco/Steerable-Motion",
      "commit": "${'a'.repeat(40)}",
      "digest": "sha256:${'b'.repeat(64)}",
      "public_entries": [{ "id": "h3", "active": true }],
      "requires": [],
      "required_by": ["ramp"],
      "recommends": ["nkd", "ramp"],
      "recommended_by": [],
      "extends": [{ "pack_id": "steerable_motion", "point": "steerable_motion.provider", "owner": "steerable_motion", "contribution": "steerable_motion.h3", "key": "h3", "state": "active" }],
      "extended_by": [{ "pack_id": "ramp", "point": "steerable_motion.provider", "owner": "steerable_motion", "contribution": "ramp.strength", "key": "strength", "state": "active" }],
      "calls": [{ "host": "steerable_motion", "entry": "h3", "operation": "reference.strength", "version": 1, "summary": "Reference strength" }],
      "used_by": [{ "pack_id": "retake", "host": "steerable_motion", "entry": "h3", "operation": "reference.strength", "version": 1, "receipt": { "task_id": "task-1" } }]
    }
  ],
  "problems": [{ "kind": "disabled", "id": "nkd.dials", "point": "steerable_motion.provider", "path": "/packs/nkd/dials.py", "error": "nkd.dials is disabled", "fix": "remove nkd.dials from [extensions] disable" }]
}`) as PackManagementView;

const preview = JSON.parse(`{
  "revision": 7,
  "commit": "${'f'.repeat(40)}",
  "review": {
    "commit": "${'f'.repeat(40)}", "source": "${'1'.repeat(64)}", "release": "${'2'.repeat(64)}",
    "decision": "${'3'.repeat(64)}", "roots": ["steerable_motion"],
    "staged": { "steerable_motion": "${'b'.repeat(64)}", "nkd": "${'d'.repeat(64)}" },
    "removed": ["ramp", "retired"], "dependents": ["retake"]
  },
  "offered": ["dials", "nkd", "ramp"],
  "identities": { "dials": "sha256:${'c'.repeat(64)}", "nkd": "sha256:${'d'.repeat(64)}", "ramp": "sha256:${'e'.repeat(64)}" },
  "add": ["nkd"],
  "remove": ["ramp"],
  "kept": [],
  "skipped": [["steerable_motion", "dials", "different_source"]]
}`) as PackManagementPreview;

const receipt = JSON.parse(`{
  "attempt_id": "${ATTEMPT}",
  "preview_revision": 7,
  "revision": 8,
  "transaction_id": "tx-pack-2",
  "changed_ids": ["nkd", "ramp"],
  "replayed": false
}`) as PackManagementReceipt;

function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

/**
 * A Runtime door fixture: it refuses a handshake for exactly the scopes the
 * credential lacks (as the real door does) and answers pack management from
 * the supplied responder.
 */
function createFixture(options: {
  grantedScopes?: readonly string[];
  capabilities?: string[];
  respond?: (request: Record<string, unknown>) => { status: number; body: unknown };
} = {}) {
  const granted = options.grantedScopes ?? RUNTIME_CLIENT_SCOPES;
  const capabilities = options.capabilities ?? [RUNTIME_TARGETED_EXECUTION_CAPABILITY, PACK_MANAGEMENT_CAPABILITY];
  const requests: Array<{ method: string; path: string; headers: Record<string, string>; body?: Record<string, unknown> }> = [];
  const transport: Transport = async (method, path, headers, body) => {
    const parsed = body === undefined
      ? undefined
      : JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
    requests.push({ method, path, headers, ...(parsed ? { body: parsed } : {}) });
    if (path === '/v1/health') {
      return {
        status: 200, headers: {},
        body: json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 1, runtime_instance_id: INSTANCE_ID }),
      };
    }
    if (path === '/v1/handshake') {
      const requested = (parsed?.requested_scopes ?? []) as string[];
      const excess = requested.filter((scope) => !granted.includes(scope)).sort();
      if (excess.length) {
        return {
          status: 401, headers: {},
          body: json({ code: 'unauthorized', message: 'credential cannot negotiate requested scopes', details: { scopes: excess } }),
        };
      }
      return {
        status: 200, headers: {},
        body: json({
          protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 'session-pm',
          actor_id: ACTOR_ID, realm_id: REALM_ID, scopes: requested, capabilities,
        }),
      };
    }
    if (path === '/v1/realm') {
      return {
        status: 200, headers: {},
        body: json({ realm_id: REALM_ID, display_name: 'PM fixture', version: 1, created_at: '2026-12-22T00:00:00Z' }),
      };
    }
    if (path === PATH) {
      return options.respond?.(parsed ?? {}) ?? { status: 200, headers: {}, body: json({ version: 1, view }) };
    }
    throw new Error(`unexpected request ${method} ${path}`);
  };
  return { transport, requests };
}

function clientFor(transport: Transport, readOnly = false): AstridRuntimeClient {
  return new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport, readOnly });
}

function packRequests(requests: Array<{ path: string; body?: Record<string, unknown> }>) {
  return requests.filter((request) => request.path === PATH);
}

describe('AstridRuntimeClient pack management v1', () => {
  it('negotiates pack management as its own scope beside installer:update', async () => {
    const fixture = createFixture();
    const client = clientFor(fixture.transport);

    await expect(client.packManagementAvailability()).resolves.toEqual({ available: true });

    expect(RUNTIME_CLIENT_SCOPES).toContain('installer:update');
    expect(RUNTIME_CLIENT_SCOPES).toContain(PACK_MANAGEMENT_SCOPE);
    const handshakes = fixture.requests.filter((request) => request.path === '/v1/handshake');
    expect(handshakes).toHaveLength(1);
    expect(handshakes[0]?.body?.requested_scopes).toEqual(RUNTIME_CLIENT_SCOPES);
  });

  it('keeps a working session on an older Runtime and reports management unavailable', async () => {
    const fixture = createFixture({ grantedScopes: INSTALLER_SCOPES });
    const client = clientFor(fixture.transport);

    await expect(client.packManagementAvailability()).resolves.toMatchObject({
      available: false, reason: 'runtime-too-old',
    });

    // It fell back to exactly the installer-update set, never silently widening past the grant.
    const handshakes = fixture.requests.filter((request) => request.path === '/v1/handshake');
    expect(handshakes.map((request) => request.body?.requested_scopes)).toEqual([
      RUNTIME_CLIENT_SCOPES, INSTALLER_SCOPES,
    ]);

    // And a pack-management call refuses locally instead of sending a doomed request.
    await expect(client.readPackManagementView()).rejects.toMatchObject({
      name: 'RuntimeCompatibilityError', kind: 'capability',
    });
    expect(packRequests(fixture.requests)).toHaveLength(0);
  });

  it('falls back to the pre-update scope set when neither optional scope is granted', async () => {
    const fixture = createFixture({ grantedScopes: LEGACY_SCOPES });
    const client = clientFor(fixture.transport);

    await expect(client.packManagementAvailability()).resolves.toMatchObject({
      available: false, reason: 'runtime-too-old',
    });

    const handshakes = fixture.requests.filter((request) => request.path === '/v1/handshake');
    expect(handshakes.map((request) => request.body?.requested_scopes)).toEqual([
      RUNTIME_CLIENT_SCOPES, LEGACY_SCOPES,
    ]);
  });

  it('reports an installation without the pack-management helper', async () => {
    const fixture = createFixture({ capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] });
    const client = clientFor(fixture.transport);

    await expect(client.packManagementAvailability()).resolves.toMatchObject({
      available: false, reason: 'installation-without-helper',
    });
    await expect(client.readPackManagementView()).rejects.toMatchObject({ kind: 'capability' });
    expect(packRequests(fixture.requests)).toHaveLength(0);
  });

  it('sends the fixed view request and parses the PK-1 view', async () => {
    const fixture = createFixture();
    const client = clientFor(fixture.transport);

    const decoded = await client.readPackManagementView();
    expect(decoded).toEqual(view);
    // An actual-use row carries no display summary; the decoder must not require one.
    expect(decoded.packs[0]?.used_by[0]?.summary).toBeUndefined();
    expect(decoded.packs[0]?.calls[0]?.summary).toBe('Reference strength');

    const [call] = packRequests(fixture.requests);
    expect(call).toMatchObject({ method: 'POST', body: { version: 1, action: 'view' } });
    expect(call?.headers).toMatchObject({ Accept: 'application/json', 'Content-Type': 'application/json' });
  });

  it('discovers choices independently and sends explicit restorations on both steps', async () => {
    const choices = { revision: 7, offered: ['ramp'], restorable: ['nkd'] };
    const fixture = createFixture({ respond: () => ({ status: 200, headers: {}, body: json({
      version: 1, choices, preview: { ...preview, restored: ['nkd'], restorable_identities: { nkd: 'digest' } }, receipt,
    }) }) });
    const client = clientFor(fixture.transport);
    expect(await client.readPackManagementChoices()).toEqual(choices);
    const decision = { revision: 7, selected: [], declined: ['ramp'], restored: ['nkd'] };
    expect((await client.previewPackManagement(decision)).restored).toEqual(['nkd']);
    await client.commitPackManagement({ ...decision, identities: preview.identities, review: preview.review, attemptId: ATTEMPT });
    const requests = packRequests(fixture.requests).map(call => call.body);
    expect(requests[0]).toEqual({ version: 1, action: 'choices' });
    expect(requests[1]).toMatchObject({ action: 'preview', ...decision });
    expect(requests[2]).toMatchObject({ action: 'commit', ...decision });
  });

  it('rejects overlapping restoration and ordinary offers', async () => {
    const fixture = createFixture({ respond: () => ({ status: 200, headers: {}, body: json({
      version: 1, choices: { revision: 7, offered: ['nkd'], restorable: ['nkd'] },
    }) }) });
    await expect(clientFor(fixture.transport).readPackManagementChoices()).rejects.toThrow('Invalid pack offer');
  });

  it('sends the fixed preview request and parses the add/remove impact', async () => {
    const fixture = createFixture({ respond: () => ({ status: 200, headers: {}, body: json({ version: 1, preview }) }) });
    const client = clientFor(fixture.transport);

    const decoded = await client.previewPackManagement({ revision: 7, selected: ['nkd'], declined: ['ramp'] });
    expect(decoded).toEqual(preview);
    // The commit is the source commit the release would pin, and each skip is (host, child, reason).
    expect(decoded.commit).toBe('f'.repeat(40));
    expect(decoded.skipped).toEqual([['steerable_motion', 'dials', 'different_source']]);

    const [call] = packRequests(fixture.requests);
    expect(call?.body).toEqual({
      version: 1, action: 'preview', revision: 7, selected: ['nkd'], declined: ['ramp'],
    });
  });

  it('refuses the invented preview shapes the Agent never emits', async () => {
    const numericCommit = createFixture({
      respond: () => ({ status: 200, headers: {}, body: json({ version: 1, preview: { ...preview, commit: 8 } }) }),
    });
    await expect(clientFor(numericCommit.transport)
      .previewPackManagement({ revision: 7, selected: [], declined: [] }))
      .rejects.toThrow('invalid pack management preview response');

    const pairSkips = createFixture({
      respond: () => ({ status: 200, headers: {}, body: json({ version: 1, preview: { ...preview, skipped: [['dials', 'incompatible']] } }) }),
    });
    await expect(clientFor(pairSkips.transport)
      .previewPackManagement({ revision: 7, selected: [], declined: [] }))
      .rejects.toThrow('invalid pack management skipped companion');
  });

  it.each([
    undefined, { ...preview.review, source: undefined }, { ...preview.review, extra: true },
    { ...preview.review, commit: 'a'.repeat(40) }, { ...preview.review, staged: {} },
    { ...preview.review, removed: ['bad/path'] }, { ...preview.review, dependents: ['a', 'a'] },
  ])('refuses incomplete or inconsistent staged impact %#', async (review) => {
    const fixture = createFixture({
      respond: () => ({ status: 200, headers: {}, body: json({ version: 1, preview: { ...preview, review } }) }),
    });
    await expect(clientFor(fixture.transport)
      .previewPackManagement({ revision: 7, selected: ['nkd'], declined: ['ramp'] }))
      .rejects.toThrow(/pack management/);
  });

  it('forwards the approved selection and parses the commit receipt', async () => {
    const fixture = createFixture({ respond: () => ({ status: 200, headers: {}, body: json({ version: 1, receipt }) }) });
    const client = clientFor(fixture.transport);

    await expect(client.commitPackManagement({
      revision: 7, selected: ['nkd'], declined: ['ramp'],
      identities: { nkd: preview.identities.nkd, ramp: preview.identities.ramp }, review: preview.review, attemptId: ATTEMPT,
    })).resolves.toEqual(receipt);

    const [call] = packRequests(fixture.requests);
    expect(call?.body).toEqual({
      version: 1, action: 'commit', revision: 7, selected: ['nkd'], declined: ['ramp'],
      identities: { nkd: preview.identities.nkd, ramp: preview.identities.ramp }, review: preview.review, attempt_id: ATTEMPT,
    });
  });

  it('acknowledges a local cancellation without a durable write', async () => {
    const fixture = createFixture({
      respond: () => ({ status: 200, headers: {}, body: json({ version: 1, cancelled: true, attempt_id: ATTEMPT }) }),
    });
    const client = clientFor(fixture.transport);

    await expect(client.cancelPackManagement(ATTEMPT)).resolves.toEqual({
      version: 1, cancelled: true, attempt_id: ATTEMPT,
    });
    expect(packRequests(fixture.requests)[0]?.body).toEqual({ version: 1, action: 'cancel', attempt_id: ATTEMPT });
  });

  it('surfaces the operation refusal reason for the caller', async () => {
    const fixture = createFixture({
      respond: () => ({
        status: 409, headers: {},
        body: json({ code: 'conflict', message: 'The pack view is stale; refresh it before previewing.', details: { reason: 'stale_preview' } }),
      }),
    });
    const client = clientFor(fixture.transport);

    const error = await client.previewPackManagement({ revision: 7, selected: [], declined: [] })
      .then(() => null, (failure: unknown) => failure);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'stale_preview' } });
    expect(packManagementRefusalReason(error)).toBe('stale_preview');
  });

  it('refuses a malformed view response instead of passing it through', async () => {
    const fixture = createFixture({
      respond: () => ({
        status: 200, headers: {},
        body: json({ version: 1, view: { version: 2, revision: 7, transaction_id: null, packs: [], problems: [] } }),
      }),
    });
    const client = clientFor(fixture.transport);

    await expect(client.readPackManagementView()).rejects.toThrow('invalid pack management view response');
  });

  it('refuses an unexpected response envelope', async () => {
    const fixture = createFixture({ respond: () => ({ status: 200, headers: {}, body: json({ version: 2, view }) }) });
    const client = clientFor(fixture.transport);

    await expect(client.readPackManagementView()).rejects.toThrow('invalid pack management response envelope');
  });

  it('refuses a commit from a read-only discovery client', async () => {
    const fixture = createFixture();
    const client = clientFor(fixture.transport, true);

    await expect(client.commitPackManagement({
      revision: 7, selected: [], declined: [], identities: {}, review: preview.review, attemptId: ATTEMPT,
    })).rejects.toThrow('A discovery client cannot commit pack management');
    expect(packRequests(fixture.requests)).toHaveLength(0);
  });

  it('bounds a stalled pack-management request without retrying it', async () => {
    vi.useFakeTimers();
    const fixture = createFixture();
    const hanging: Transport = async (method, path, headers, body) => {
      if (path === PATH) return new Promise<never>(() => undefined);
      return fixture.transport(method, path, headers, body);
    };
    const client = clientFor(hanging);

    const pending = expect(client.readPackManagementView()).rejects.toThrow('Pack management view acknowledgement timed out');
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    vi.useRealTimers();
  });

  it('reads availability from the negotiated scope and capability', () => {
    expect(packManagementAvailabilityOf({ scopes: [...RUNTIME_CLIENT_SCOPES], capabilities: [PACK_MANAGEMENT_CAPABILITY] }))
      .toEqual({ available: true });
    expect(packManagementAvailabilityOf({ scopes: INSTALLER_SCOPES, capabilities: [PACK_MANAGEMENT_CAPABILITY] }))
      .toMatchObject({ available: false, reason: 'runtime-too-old' });
    expect(packManagementAvailabilityOf({ scopes: [...RUNTIME_CLIENT_SCOPES], capabilities: [] }))
      .toMatchObject({ available: false, reason: 'installation-without-helper' });
  });
});
