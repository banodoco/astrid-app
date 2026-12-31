/**
 * What the crash proof needs from the machine, not from the page: finding a
 * browser by the profile directory it was started on, killing every process of it
 * at once the way an out-of-memory kill or a power cut would, and decoding a
 * whole file to say whether it plays from its first frame to its last.
 */
import { execFileSync, spawnSync } from 'node:child_process';

const escapeForRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every process on the machine as `{ pid, ppid, stat }`. */
function processTable() {
  const text = execFileSync('ps', ['-eo', 'pid=,ppid=,stat='], { encoding: 'utf8' });
  return text
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((cells) => cells.length >= 3 && Number.isInteger(Number(cells[0])))
    .map(([pid, ppid, stat]) => ({ pid: Number(pid), ppid: Number(ppid), stat }));
}

/** A zombie has died; it is only waiting to be collected by its parent. */
const living = (row) => !row.stat.startsWith('Z');

/** The processes whose command line carries `--user-data-dir=<profileDir>` (Playwright passes it). */
export function browserRoots(profileDir) {
  const found = spawnSync('pgrep', ['-f', `(^| )--user-data-dir=${escapeForRegex(profileDir)}( |$)`], { encoding: 'utf8' });
  return found.stdout
    .split('\n')
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
}

/**
 * The browser's whole process tree: the processes matched by their profile, and
 * every descendant of those, whether or not the child carries the switch itself
 * (a renderer, a GPU process and the zygote do not all do).
 */
export function browserTree(profileDir) {
  const table = processTable();
  const roots = new Set(browserRoots(profileDir));
  const tree = new Set(roots);
  for (let grown = true; grown; ) {
    grown = false;
    for (const row of table) {
      if (!tree.has(row.pid) && tree.has(row.ppid) && row.pid !== process.pid) {
        tree.add(row.pid);
        grown = true;
      }
    }
  }
  const alive = new Set(table.filter(living).map((row) => row.pid));
  return { roots: [...roots], pids: [...tree].filter((pid) => alive.has(pid)) };
}

/** Which of these processes still exist, a zombie not counting. */
export function stillAlive(pids) {
  const wanted = new Set(pids);
  return processTable()
    .filter((row) => wanted.has(row.pid) && living(row))
    .map((row) => row.pid);
}

/**
 * `kill -9` on every process of the browser, in one pass, children included: no
 * unload handler, no flush, no `close`. The tree is read first and killed together,
 * so no child is left to be adopted by init and carry on writing.
 */
export function killBrowser(profileDir) {
  const { roots, pids } = browserTree(profileDir);
  if (pids.length === 0) throw new Error(`no browser process was found on the profile ${profileDir}`);
  const signalled = [];
  const at = Date.now();
  for (const pid of pids) {
    const result = spawnSync('kill', ['-9', String(pid)]);
    signalled.push({ pid, status: result.status });
  }
  return { at, roots, pids, signalled };
}

/** A decode of the whole file, to nowhere: a frame or a sample that cannot be decoded is an error. */
export function decodeAll(file) {
  const result = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-xerror', '-i', file, '-f', 'null', '-progress', 'pipe:1', '-nostats', '-'],
    { encoding: 'utf8', maxBuffer: 1 << 28 },
  );
  const progress = new Map();
  for (const line of result.stdout.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) progress.set(line.slice(0, at), line.slice(at + 1));
  }
  const micros = Number(progress.get('out_time_us'));
  return {
    exitCode: result.status,
    errors: result.stderr.trim(),
    frames: progress.has('frame') ? Number(progress.get('frame')) : null,
    seconds: Number.isFinite(micros) && micros > 0 ? Number((micros / 1e6).toFixed(3)) : null,
    ended: progress.get('progress') === 'end',
  };
}
