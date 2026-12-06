import { AstridRuntimeClient } from '@/integrations/runtime/client';
import type { AppStateAuthority } from '@/integrations/runtime/generated';
import type { AppStateApi, AppStateRecord } from './settingsStore';

export interface RuntimeAppStateApi extends AppStateApi {
  put(key: string, content: Record<string, unknown>, expectedVersion: number, expectedAuthority?: AppStateAuthority): Promise<AppStateRecord>;
}

/** The Runtime's per-user app-state, the same route the editor tour record uses. */
export function createRuntimeAppStateApi(client: AstridRuntimeClient = new AstridRuntimeClient()): RuntimeAppStateApi {
  return {
    async get(key) {
      const state = await client.getUserAppState(key);
      return { version: state.version, content: state.content };
    },
    async put(key, content, expectedVersion, expectedAuthority) {
      const state = await client.updateUserAppState(key, content, expectedVersion, expectedAuthority);
      return { version: state.version, content: state.content };
    },
  };
}
