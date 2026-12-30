/**
 * The built shots page, served by the repository's own Vite preview, for the scripts
 * that drive it with Chromium.
 *
 * The server runs in its own process group with its output in a file: the step that
 * runs a script must end when the script does, and a server left holding the step's
 * own output stream keeps a hosted job alive until its limit.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function settle(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function readTail(file, lines = 20) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n');
  } catch {
    return '(no server log)';
  }
}

/** A preview server for the page built with `configPath`, listening on `port`. */
export function previewServer({ repoRoot, configPath, port }) {
  const origin = `http://127.0.0.1:${port}`;
  const viteBin = path.join(repoRoot, 'node_modules/vite/bin/vite.js');
  return {
    origin,

    start(logPath) {
      const log = fs.openSync(logPath, 'w');
      const server = spawn(
        process.execPath,
        [viteBin, 'preview', '--config', configPath, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
        { cwd: repoRoot, env: process.env, stdio: ['ignore', log, log], detached: true },
      );
      server.unref();
      return server;
    },

    stop(server) {
      if (server.pid === undefined) return;
      for (const signal of ['SIGTERM', 'SIGKILL']) {
        try {
          process.kill(-server.pid, signal);
        } catch {
          // Already gone.
        }
      }
    },

    async ready(deadlineMs, logPath) {
      const deadline = Date.now() + deadlineMs;
      for (;;) {
        try {
          const response = await fetch(`${origin}/`);
          if (response.ok) return;
        } catch {
          // Not listening yet.
        }
        if (Date.now() > deadline) {
          throw new Error(`the shot page never answered on ${origin}\n${readTail(logPath)}`);
        }
        await settle(250);
      }
    },
  };
}
