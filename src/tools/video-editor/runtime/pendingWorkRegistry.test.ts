import { describe, expect, it, vi } from 'vitest';
import { createPendingWorkRegistry } from './pendingWorkRegistry.ts';

describe('pending work registry', () => {
  it('combines extension reports and clears disposed work', () => {
    const registry = createPendingWorkRegistry();
    const listener = vi.fn();
    const stop = registry.subscribe(listener);
    registry.report('one', { writing: true, unsaved: false });
    registry.report('two', { writing: false, unsaved: true });
    expect(registry.snapshot()).toMatchObject({ writing: true, unsaved: true });
    registry.clear('one');
    expect(registry.snapshot()).toMatchObject({ writing: false, unsaved: true });
    stop();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('holds navigation while work is open and releases it when that work ends', () => {
    const registry = createPendingWorkRegistry();
    const end = registry.begin('recorder', { status: 'Recording', stop: vi.fn() });
    expect(registry.snapshot()).toMatchObject({ writing: true, unsaved: false });
    expect(registry.snapshot().work.map((item) => item.status)).toEqual(['Recording']);
    end();
    end();
    expect(registry.snapshot()).toMatchObject({ writing: false, work: [] });
  });

  it('stops the newest open session when one replaces another with the same status', async () => {
    const registry = createPendingWorkRegistry();
    const older = vi.fn();
    const newer = vi.fn();
    const listener = vi.fn();
    registry.begin('recorder', { status: 'Recording', stop: older });
    const [shown] = registry.snapshot().work;
    registry.subscribe(listener);
    const endNewer = registry.begin('recorder', { status: 'Recording', stop: newer });
    // One place, one Stop: the replacement changes nothing the person sees.
    expect(listener).not.toHaveBeenCalled();
    expect(registry.snapshot().work).toHaveLength(1);
    // A Stop handed out before the replacement still reaches the newest session.
    await shown.stop();
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();
    endNewer();
    await registry.snapshot().work[0].stop();
    expect(older).toHaveBeenCalledTimes(1);
  });

  it('never stops a session that has closed, even through an old snapshot', async () => {
    const registry = createPendingWorkRegistry();
    const stop = vi.fn();
    const end = registry.begin('recorder', { status: 'Recording', stop });
    const [shown] = registry.snapshot().work;
    end();
    await shown.stop();
    expect(stop).not.toHaveBeenCalled();
  });

  it('keeps different statuses and different extensions apart', async () => {
    const registry = createPendingWorkRegistry();
    const recording = vi.fn();
    const saving = vi.fn();
    const other = vi.fn();
    registry.begin('recorder', { status: 'Recording', stop: recording });
    registry.begin('recorder', { status: 'Saving', stop: saving });
    registry.begin('other', { status: 'Recording', stop: other });
    const work = registry.snapshot().work;
    expect(work.map((item) => item.status)).toEqual(['Recording', 'Saving', 'Recording']);
    await work[0].stop();
    expect(recording).toHaveBeenCalledTimes(1);
    expect(saving).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });

  it('ends everything an extension still has open when the extension goes away', () => {
    const registry = createPendingWorkRegistry();
    registry.begin('recorder', { status: 'Recording', stop: vi.fn() });
    registry.begin('other', { status: 'Saving', stop: vi.fn() });
    registry.clear('recorder');
    expect(registry.snapshot().work.map((item) => item.status)).toEqual(['Saving']);
  });

  it('a stop that fails is reported to whoever asked and leaves the work open', async () => {
    const registry = createPendingWorkRegistry();
    registry.begin('recorder', { status: 'Recording', stop: () => Promise.reject(new Error('device busy')) });
    await expect(registry.snapshot().work[0].stop()).rejects.toThrow('device busy');
    expect(registry.snapshot().work).toHaveLength(1);
  });
});
