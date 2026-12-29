// @vitest-environment node
// Hosted covering proof for LA-1's App half: the launcher no longer walks the
// filesystem for `install.json`/`current`/`version.json`; it asks the Agent's one
// resolver (`python -I -m astrid.installer.installation --json`) through the
// interpreter it runs the Runtime with. `installedBackend`/`installedBackendRelease`
// are exercised through their injected `spawnProcess`, so the protocol contract is
// asserted without a real interpreter.
import { describe, expect, it } from 'vitest';
import { installedBackend, installedBackendRelease } from '../../scripts/local-update-backend.mjs';

const PYTHON = '/opt/astrid/versions/1.2.3/bin/python';
const ARGS = ['-I', '-m', 'astrid.installer.installation', '--json'];
const SOURCE_CHECKOUTS =
  'This Astrid runs from source checkouts; update those checkouts and restart Astrid before updating the local App. An installed backend is required for npm run update.';

function resolver(reply: unknown, { status = 0 }: { status?: number } = {}) {
  const calls: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = [];
  const spawnProcess = (command: string, args: string[], options: Record<string, unknown>) => {
    calls.push({ command, args, options });
    return { status, stdout: typeof reply === 'string' ? reply : JSON.stringify(reply) };
  };
  return { spawnProcess, calls };
}

const answer = {
  program_root: '/opt/astrid',
  version_root: '/opt/astrid/versions/1.2.3',
  python: PYTHON,
  profile: 'astrid',
  release: 12,
  owner: 'haus.astrid.runtime',
  managed_by: 'installer',
};

describe('the launcher asks the Agent where Astrid lives', () => {
  it('reads the resolver answer for the launcher interpreter instead of walking the install tree', () => {
    const { spawnProcess, calls } = resolver(answer);
    expect(installedBackend(PYTHON, { spawnProcess })).toEqual({
      root: '/opt/astrid',
      python: PYTHON,
      profile: 'astrid',
      managedBy: 'installer',
      release: 12,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe(PYTHON);
    expect(calls[0].args).toEqual(ARGS);
    expect((calls[0].options.env as Record<string, string>).PYTHONPATH).toBe('');
  });

  it('keeps the App error surface when the resolver refuses a source checkout (exit 3)', () => {
    const { spawnProcess } = resolver({ error: SOURCE_CHECKOUTS, step: 'select-backend', code: 'source-checkout' }, { status: 3 });
    expect(() => installedBackend(PYTHON, { spawnProcess })).toThrowError(
      expect.objectContaining({ message: SOURCE_CHECKOUTS, step: 'select-backend' }),
    );
  });

  it('treats an interpreter that answers nothing as owning no installed backend', () => {
    const { spawnProcess } = resolver('Traceback (most recent call last):\nModuleNotFoundError: astrid');
    expect(() => installedBackend(PYTHON, { spawnProcess })).toThrowError(
      expect.objectContaining({ message: SOURCE_CHECKOUTS, step: 'select-backend' }),
    );
  });

  it('refuses a non-absolute interpreter as a source checkout', () => {
    const { spawnProcess, calls } = resolver(answer);
    expect(() => installedBackend('python', { spawnProcess })).toThrowError(expect.objectContaining({ step: 'select-backend' }));
    expect(calls).toHaveLength(0);
  });

  it('reports an off-protocol reply rather than reading it as a source checkout', () => {
    const { spawnProcess } = resolver({ program_root: '/opt/astrid', python: PYTHON, profile: 'astrid' });
    expect(() => installedBackend(PYTHON, { spawnProcess })).toThrowError('The backend resolver returned invalid data');
  });

  it('rejects a resolver answer whose release is not a non-negative integer', () => {
    const { spawnProcess } = resolver({ ...answer, release: -1 });
    expect(() => installedBackend(PYTHON, { spawnProcess })).toThrowError('The backend resolver returned invalid data');
  });

  it('reads the release from the same resolver and reports unknown on refusal', async () => {
    const ok = resolver(answer);
    await expect(installedBackendRelease({ python: PYTHON }, { spawnProcess: ok.spawnProcess })).resolves.toBe(12);

    const refused = resolver({ error: SOURCE_CHECKOUTS, step: 'select-backend', code: 'source-checkout' }, { status: 3 });
    await expect(installedBackendRelease({ python: PYTHON }, { spawnProcess: refused.spawnProcess })).resolves.toBeUndefined();
  });
});
