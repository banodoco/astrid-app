import { beforeEach, describe, expect, it, vi } from 'vitest';

const listMock = vi.hoisted(() => vi.fn());
const verified = vi.hoisted(() => ({ actor_id: 'a', realm_id: 'r', runtime_instance_id: 'i', runtime_session_id: 's' }));

vi.mock('./client.ts', () => ({
  AstridLocalClient: class {
    authority = async () => verified;
    tasks = { list: listMock };
  },
}));

import { listBridgeTasks } from './bridgeTaskReads';

describe('bridge task pagination', () => {
  beforeEach(() => {
    listMock.mockReset();
  });

  it('fails closed on a repeated cursor instead of looping', async () => {
    listMock
      .mockResolvedValueOnce({ tasks: [], next_cursor: 'cursor-200' })
      .mockResolvedValueOnce({ tasks: [], next_cursor: 'cursor-200' });

    await expect(listBridgeTasks('demo-project')).rejects.toThrow('repeated a cursor');
    expect(listMock).toHaveBeenCalledTimes(2);
  });

  it('reads every cursor page under the one authority verified before the first', async () => {
    listMock
      .mockResolvedValueOnce({ tasks: [], next_cursor: 'cursor-2' })
      .mockResolvedValueOnce({ tasks: [], next_cursor: null });

    await listBridgeTasks('demo-project');

    expect(listMock.mock.calls.map(([options]) => options.authority)).toEqual([verified, verified]);
    expect(listMock.mock.calls[0][0].authority).toBe(listMock.mock.calls[1][0].authority);
  });

  it('requires each page cursor to advance', async () => {
    listMock.mockResolvedValue({ tasks: [], next_cursor: 'cursor-1' });

    await expect(listBridgeTasks('demo-project')).rejects.toThrow('repeated a cursor');
    expect(listMock).toHaveBeenCalledTimes(2);
  });
});
