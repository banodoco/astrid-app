// TS-19a evidence: serves the generated tv fixture (TS19-PHASE7-EVIDENCE/fixture-tv)
// with CORS + byte ranges so headless Chrome can seek. ROOT/PORT overridable.
import { createServer } from 'node:http';
import { stat, createReadStream } from 'node:fs';
import { join, normalize, resolve } from 'node:path';

const ROOT = resolve(process.env.ROOT ?? new URL('../fixture-tv', import.meta.url).pathname);
const PORT = Number(process.env.PORT ?? 8791);
export function startMediaServer() {
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const rel = normalize(decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)).replace(/^(\.[/\\])+/, '');
    const path = join(ROOT, rel);
    if (!path.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    stat(path, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); res.end('nf'); return; }
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Number(range[2]) : st.size - 1;
        res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
        createReadStream(path, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': st.size });
        createReadStream(path).pipe(res);
      }
    });
  });
  return new Promise((done) => server.listen(PORT, '127.0.0.1', () => done(server)));
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  await startMediaServer();
  console.log(`media server :${PORT} root=${ROOT}`);
}
