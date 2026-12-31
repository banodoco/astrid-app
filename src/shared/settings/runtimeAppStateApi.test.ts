import { describe, expect, it, vi } from 'vitest';
import { AstridRuntimeClient } from '@/integrations/runtime/client';
import { ApiError } from '@/integrations/runtime/generated';
import { createRuntimeAppStateApi } from './runtimeAppStateApi';

describe('Runtime app-state API conditional write seam', () => {
  const authority = Object.freeze({
    actor_id: 'actor-a', realm_id: 'realm-a', runtime_instance_id: 'runtime-a', runtime_session_id: 'session-a',
  });
  const state = {
    scope: 'user' as const, actor_id: authority.actor_id, key: 'ext.demo',
    version: 3, content: { enabled: true }, created_at: null, updated_at: null,
  };

  it('forwards the explicit condition and preserves the state projection', async () => {
    const client = new AstridRuntimeClient();
    const put = vi.spyOn(client, 'updateUserAppState').mockResolvedValue(state);
    const get = vi.spyOn(client, 'getUserAppState').mockResolvedValue(state);
    const api = createRuntimeAppStateApi(client);
    await expect(api.put('ext.demo', state.content, 2, authority)).resolves.toEqual({ version: 3, content: state.content });
    expect(put).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledWith('ext.demo', state.content, 2, authority);
    await expect(api.get('ext.demo')).resolves.toEqual({ version: 3, content: state.content });
    expect(get).toHaveBeenCalledWith('ext.demo');
    await api.put('ui.panes', state.content, 2);
    expect(put).toHaveBeenLastCalledWith('ui.panes', state.content, 2, undefined);
  });

  it('propagates the identical authority conflict, without a read or a retry', async () => {
    const client = new AstridRuntimeClient();
    const mismatch = new ApiError(409, 'conflict', 'Authority changed', 'request-a', { reason: 'app_state_authority_mismatch' });
    const put = vi.spyOn(client, 'updateUserAppState').mockRejectedValue(mismatch);
    const get = vi.spyOn(client, 'getUserAppState');
    await expect(createRuntimeAppStateApi(client).put('ext.demo', {}, 2, authority)).rejects.toBe(mismatch);
    expect(put).toHaveBeenCalledOnce();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('Runtime settings scope forwarding', () => {
  const authority = { actor_id: 'actor-a', realm_id: 'realm-a', runtime_instance_id: 'runtime-a', runtime_session_id: 'boot-a' };

  it('forwards a read condition and refuses an unexpected response actor', async () => {
    const client = new AstridRuntimeClient();
    const get = vi.spyOn(client, 'getUserAppState').mockResolvedValue({ actor_id: 'actor-b', key: 'ui.panes',
      scope: 'user', content: {}, version: 1, created_at: null, updated_at: null });
    await expect(createRuntimeAppStateApi(client).get('ui.panes', authority)).rejects.toThrow('authority');
    expect(get).toHaveBeenCalledWith('ui.panes', authority);
  });

  it('routes shared defaults through the bound project document and validates the write receipt', async () => {
    const client = new AstridRuntimeClient();
    const document = { document_id: 'ui.settings', project_id: 'project-a', kind: 'ui.settings', content: { travel: { steps: 4 } },
      version: 2, created_at: '', updated_at: '' };
    const get = vi.spyOn(client, 'getDocument').mockResolvedValue(document);
    const put = vi.spyOn(client, 'updateDocument').mockResolvedValue({ ...document, version: 3, receipt: { project_id: 'project-a' } } as never);
    const api = createRuntimeAppStateApi(client);
    await expect(api.getProjectSettings!('project-a', authority)).resolves.toEqual({ version: 2, content: document.content });
    expect(get).toHaveBeenCalledWith('project-a', 'ui.settings', authority);
    await expect(api.putProjectSettings!('project-a', document.content, 2, authority)).resolves.toEqual({ version: 3, content: document.content });
    expect(put).toHaveBeenCalledWith('project-a', 'ui.settings', 2, document.content, expect.any(String), authority);
    put.mockResolvedValueOnce({ ...document, version: 3, receipt: { project_id: 'other' } } as never);
    await expect(api.putProjectSettings!('project-a', document.content, 2, authority)).rejects.toThrow('not acknowledged');
  });
});
