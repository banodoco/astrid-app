import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';

/** The C2 journal in the backend root, or null when no update has left one. */
export async function readUpdateJournal(root) {
  try { return JSON.parse(await readFile(join(root, 'update-transaction.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

/** No journal, or one whose step is terminal, leaves nothing to recover or clean up. */
export function journalSettled(journal) {
  return !journal || ['complete', 'rolled_back'].includes(journal.step);
}

const SOURCE_CHECKOUTS = 'This Astrid runs from source checkouts; update those checkouts and restart Astrid before updating the local App. An installed backend is required for npm run update.';

/**
 * The Agent's one resolver, asked through the interpreter this launcher runs the Runtime with:
 * `python -I -m astrid.installer.installation --json` answers for that interpreter
 * `{ program_root, version_root, python, profile, release, owner, managed_by }`, or refuses with
 * `{ error, step: 'select-backend', code }` (`source-checkout`, exit 3; an invalid installation, exit 1).
 * An interpreter that answers nothing (a missing Python, or one without the Agent) owns no
 * installed backend; something that answers off the protocol is reported, never guessed past.
 */
function askResolver(command, { spawnProcess = spawnSync } = {}) {
  const sourceCheckouts = () => Object.assign(new Error(SOURCE_CHECKOUTS), { step: 'select-backend' });
  if (!isAbsolute(command)) throw sourceCheckouts();
  const { status, stdout } = spawnProcess(command, ['-I', '-m', 'astrid.installer.installation', '--json'], {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: { ...process.env, PYTHONPATH: '', PYTHONHOME: '' },
  });
  let reply;
  try { reply = JSON.parse(stdout ?? ''); } catch { throw sourceCheckouts(); }
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) throw sourceCheckouts();
  if (reply.code === 'source-checkout') throw sourceCheckouts();
  if (typeof reply.error === 'string') throw Object.assign(new Error(reply.error), { code: reply.code });
  if (status !== 0 || typeof reply.program_root !== 'string' || !reply.program_root || typeof reply.python !== 'string'
    || typeof reply.profile !== 'string' || !Number.isSafeInteger(reply.release) || reply.release < 0) {
    throw new Error('The backend resolver returned invalid data');
  }
  return reply;
}

/** The selected installed backend, as the Agent's resolver answers for `command`'s own interpreter. */
export function installedBackend(command, options) {
  const { program_root: root, python, profile, release, managed_by: managedBy } = askResolver(command, options);
  return { root, python, profile, managedBy: managedBy ?? undefined, release };
}

/**
 * The release of the selected installed backend, asked of the Agent's resolver without running it.
 * Anything missing, malformed or refused is unknown (undefined), never a release.
 */
export async function installedBackendRelease(backend, options) {
  try { return installedBackend(backend.python, options).release; } catch { return undefined; }
}

/** The Agent's run receipt from a final reply, or undefined for an older Agent that sends none. */
export function replyReceipt(reply) {
  const outcome = reply?.outcome;
  if (!outcome || typeof outcome !== 'object' || !Number.isInteger(outcome.exit_code)) return undefined;
  const lines = Array.isArray(reply.lines) ? reply.lines.filter((line) => typeof line === 'string') : [];
  return { outcome, lines, exitCode: outcome.exit_code };
}

/** JSONL callbacks extend C2's transaction; no shell and no separate journal. */
export async function runBackendUpdate({ backend, action, hook, spawnProcess = spawn }) {
  if (action.action === 'recover') {
    let pending;
    try { pending = await readUpdateJournal(backend.root); }
    catch (error) { throw Object.assign(error, { step: 'recover-backend' }); }
    if (journalSettled(pending)) return { status: 'no-recovery' };
  }
  const child = spawnProcess(backend.python, ['-I', '-m', 'astrid.installer.local_update', '--root', backend.root], {
    cwd: backend.root, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONPATH: '', PYTHONHOME: '' },
  });
  let result, failure, receipt, stderr = '', sequence = Promise.resolve();
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-16000); });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    sequence = sequence.then(async () => {
      let message;
      try { message = JSON.parse(line); } catch { throw new Error('Backend updater returned invalid protocol data'); }
      if (message.hook) {
        try { await hook(message); child.stdin.write(`${JSON.stringify({ id: message.id, ok: true })}\n`); }
        catch (error) { child.stdin.write(`${JSON.stringify({ id: message.id, ok: false, error: `${error.step ?? message.hook}: ${error.message}` })}\n`); }
      } else if (message.error || message.result) {
        // The final reply. A settled run also carries the Agent's run receipt
        // (`outcome`) and its plain terminal lines, Next and Details included.
        receipt = replyReceipt(message);
        if (message.error) {
          failure = Object.assign(new Error(message.error), { step: message.step ?? 'backend-transaction', code: message.code,
            details: message.details, stopRefused: message.stop_refused, stopCompleted: message.stop_completed, ...receipt });
        } else result = message.result;
      } else throw new Error('Backend updater returned an unknown protocol message');
    }).catch((error) => { failure = error; child.stdin.destroy(); });
  });
  child.stdin.on('error', () => {});
  const closed = new Promise((done, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => done({ code, signal }));
  });
  child.stdin.write(`${JSON.stringify(action)}\n`);
  const { code, signal } = await closed;
  await sequence;
  if (failure) throw failure;
  if (receipt && !signal) {
    // The receipt, not the process, decides the exit code: 3 is not-updated
    // (a recovery during an update included), never "the updater failed".
    if (result) return { ...result, ...receipt };
    throw Object.assign(new Error(receipt.outcome.reason_line ?? receipt.lines[0] ?? `The update ended with exit ${receipt.exitCode}`),
      { step: 'backend-transaction', ...receipt });
  }
  // An older Agent sends no receipt: the process exit decides, as before.
  if (code !== 0 || signal || !result) throw Object.assign(new Error(`The backend updater failed: ${stderr.trim() || `exit ${signal ?? code}`}. This backend must include Astrid's local updater. Install the paired local-update release, restart Astrid, then retry npm run update.`), { step: 'backend-transaction' });
  return result;
}

/** Request maintenance from Pinokio's existing authenticated process owner. */
export async function pinokioHandoff(backend, action, body = {}) {
  const receipt = JSON.parse(readFileSync(join(backend.root, 'pinokio-control.json'), 'utf8'));
  // The receipt lives in the selected private program root, never the page.
  if (!Number.isInteger(receipt.port) || receipt.port < 1 || receipt.port > 65535 || typeof receipt.token !== 'string') {
    throw new Error('The Pinokio session controller record is invalid');
  }
  const response = await fetch(`http://127.0.0.1:${receipt.port}/local-update-${action}`, {
    method: 'POST', redirect: 'error', headers: { Host: `127.0.0.1:${receipt.port}`, Authorization: `Bearer ${receipt.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(240_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Pinokio update handoff failed (HTTP ${response.status})`);
  return result;
}

/** The Pinokio session handoff the local updater drives: begin, start a Runtime version, end. */
export function pinokioSession(backend) {
  return {
    begin: () => pinokioHandoff(backend, 'begin'),
    start: (version, operationId) => pinokioHandoff(backend, 'runtime', { version: basename(version.root), operationId }),
    end: () => pinokioHandoff(backend, 'end'),
  };
}
