import { AstridRuntimeClient } from '@/integrations/runtime/client';
import { ApiError, type AppStateAuthority, type ProjectDocument } from '@/integrations/runtime/generated';
import type { AppStateApi, AppStateRecord } from './settingsStore';

export interface RuntimeAppStateApi extends AppStateApi {
  put(key: string, content: Record<string, unknown>, expectedVersion: number, expectedAuthority?: AppStateAuthority): Promise<AppStateRecord>;
}

const PROJECT_SETTINGS_ID = 'ui.settings';

function validRecord(state: AppStateRecord): boolean {
  return Number.isSafeInteger(state.version) && state.version >= 0
    && (state.content === null || (typeof state.content === 'object' && !Array.isArray(state.content)));
}

async function appStateKey(key: string): Promise<string> {
  if (!key.startsWith('preferences:')) return key;
  // The full logical id remains collision-free before hashing; Runtime keys are capped at 64 bytes.
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

function projectRecord(projectId: string, document: ProjectDocument): AppStateRecord {
  if (document.project_id !== projectId || document.document_id !== PROJECT_SETTINGS_ID
    || document.kind !== PROJECT_SETTINGS_ID || !Number.isSafeInteger(document.version) || document.version < 1
    || !document.content || typeof document.content !== 'object' || Array.isArray(document.content)) {
    throw new Error('Project settings scope or content changed');
  }
  return { version: document.version, content: document.content as Record<string, unknown> };
}

/** The Runtime's per-user app-state, the same route the editor tour record uses. */
export function createRuntimeAppStateApi(client: AstridRuntimeClient = new AstridRuntimeClient()): RuntimeAppStateApi {
  return {
    authority: () => client.getAppStateAuthority(),
    history: (projectId, authority) => client.getPublishedGenerationHistory(projectId, authority),
    async get(key, expectedAuthority) {
      const authority = expectedAuthority === undefined ? undefined : Object.freeze({ ...expectedAuthority });
      const wireKey = await appStateKey(key);
      const state = authority === undefined ? await client.getUserAppState(wireKey) : await client.getUserAppState(wireKey, authority);
      if (authority && (state.actor_id !== authority.actor_id || state.key !== wireKey)) throw new Error('Settings authority response mismatch');
      if (authority && !validRecord(state)) throw new Error('Malformed settings record');
      return { version: state.version, content: state.content };
    },
    async put(key, content, expectedVersion, expectedAuthority) {
      const authority = expectedAuthority === undefined ? undefined : Object.freeze({ ...expectedAuthority });
      const wireKey = await appStateKey(key);
      const state = await client.updateUserAppState(wireKey, content, expectedVersion, authority);
      if (authority && (state.actor_id !== authority.actor_id || state.key !== wireKey)) throw new Error('Settings authority response mismatch');
      if (authority && (!validRecord(state) || state.version !== expectedVersion + 1)) throw new Error('Settings write was not acknowledged');
      return { version: state.version, content: state.content };
    },
    async getProjectSettings(projectId, authority) {
      try {
        return projectRecord(projectId, await client.getDocument(projectId, PROJECT_SETTINGS_ID, authority));
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return { version: 0, content: null };
        throw error;
      }
    },
    async putProjectSettings(projectId, content, version, authority) {
      const document = version === 0
        ? await client.createDocument(projectId, PROJECT_SETTINGS_ID, PROJECT_SETTINGS_ID, content, crypto.randomUUID(), authority)
        : await client.updateDocument(projectId, PROJECT_SETTINGS_ID, version, content, crypto.randomUUID(), authority);
      if (document.version !== version + 1 || document.receipt?.project_id !== projectId) {
        throw new Error('Project settings write was not acknowledged');
      }
      return projectRecord(projectId, document);
    },
  };
}
