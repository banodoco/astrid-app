import { readStoredZip, verifyStoredZipEntry } from './timeline-transfer-zip.ts';

const MAX_JSON_ENTRY = 64 * 1024 * 1024;
const encoder = new TextEncoder();
// Agent decodes archive JSON with Python's strict `bytes.decode("utf-8")`, which rejects malformed bytes and keeps a
// leading BOM (so `json.loads` then refuses it). `Blob.text()` would substitute U+FFFD and drop the BOM instead.
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

async function strictText(blob: Blob, label: string): Promise<string> {
  try { return strictUtf8.decode(await blob.arrayBuffer()); }
  catch { throw new Error(`${label} is not valid UTF-8.`); }
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be a JSON object`);
  return value as Record<string, unknown>;
}

function parseJson(text: string, label: string): Record<string, unknown> {
  try { return asRecord(JSON.parse(text), label); }
  catch (error) { throw new Error(`${label} is invalid JSON: ${error instanceof Error ? error.message : String(error)}`); }
}

function jsonEntry(entries: Awaited<ReturnType<typeof readStoredZip>>, name: string): Promise<Record<string, unknown>> {
  const entry = entries.find((item) => item.name === name);
  if (!entry) throw new Error(`Archive is missing ${name}.`);
  if (entry.size > MAX_JSON_ENTRY) throw new Error(`${name} is larger than the 64 MiB transfer limit.`);
  return verifyStoredZipEntry(entry).then(() => strictText(entry.blob, name)).then((text) => parseJson(text, name));
}

function mediaDigest(sha: unknown): string {
  const raw = String(sha ?? '');
  if (!/^[a-f0-9]{64}$/.test(raw)) throw new Error(`Invalid media SHA-256 digest: ${String(sha)}`);
  return `sha256:${raw}`;
}

function mediaIdentity(value: unknown): string {
  const raw = String(value ?? '');
  const normalized = raw.startsWith('sha256:') ? raw.slice(7) : raw;
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error(`Invalid media SHA-256 identity: ${raw}`);
  return normalized;
}

function safeTranscriptSource(source: string): string {
  const bytes = encoder.encode(source);
  let result = '';
  for (const byte of bytes) {
    const char = String.fromCharCode(byte);
    result += /^[A-Za-z0-9_.~-]$/.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return result || 'source';
}

function validateArchiveEntries(entries: Awaited<ReturnType<typeof readStoredZip>>, manifest: Record<string, unknown>): { media: Array<Record<string, unknown>>; transcriptNames: string[] } {
  if (!Array.isArray(manifest.media) || !Array.isArray(manifest.transcripts) || !Array.isArray(manifest.elements)) throw new Error('Manifest media, transcripts, and elements must be arrays.');
  const media = manifest.media.map((item, index) => asRecord(item, `Manifest media item ${index}`));
  const transcriptNames = manifest.transcripts.map((name) => {
    if (typeof name !== 'string' || !/^transcripts\/[0-9a-f]{64}\.[A-Za-z0-9_.%~-]+\.json$/.test(name)) throw new Error('Manifest contains an invalid transcript entry name.');
    return name;
  });
  if (new Set(transcriptNames).size !== transcriptNames.length) throw new Error('Manifest contains duplicate transcript entries.');
  const expected = new Set(['manifest.json', 'timeline.json']);
  const mediaNames = new Set<string>();
  for (const item of media) {
    const digest = mediaDigest(item.sha256);
    const size = item.size;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw new Error(`Invalid declared size for ${digest}.`);
    const name = `media/${digest.slice(7)}`;
    if (mediaNames.has(name)) throw new Error(`Manifest contains duplicate media entry ${name}.`);
    mediaNames.add(name);
    expected.add(name);
  }
  for (const name of transcriptNames) expected.add(name);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  if (byName.size !== entries.length) throw new Error('Archive contains duplicate entries.');
  for (const entry of entries) if (!expected.has(entry.name)) throw new Error(`Archive contains an unlisted entry: ${entry.name}.`);
  for (const name of expected) if (!byName.has(name)) throw new Error(`Archive is missing ${name}.`);
  let metadataBytes = 0;
  for (const name of ['manifest.json', 'timeline.json', ...transcriptNames]) {
    const entry = byName.get(name)!;
    if (entry.size > MAX_JSON_ENTRY) throw new Error(`${name} is larger than the 64 MiB transfer limit.`);
    metadataBytes += entry.size;
    if (metadataBytes > MAX_JSON_ENTRY) throw new Error('Combined manifest, timeline, and transcript metadata exceeds 64 MiB.');
  }
  for (const item of media) {
    const name = `media/${mediaDigest(item.sha256).slice(7)}`;
    if (byName.get(name)!.size !== Number(item.size)) throw new Error(`Archive entry ${name} has the wrong size.`);
  }
  return { media, transcriptNames };
}

/** Internal metadata reader for the Runtime import path. */
export async function readTimelineArchiveMetadata(file: Blob) {
  const entries = await readStoredZip(file);
  const manifest = await jsonEntry(entries, 'manifest.json');
  if (manifest.format !== 'astrid.timeline/1') {
    const version = /^astrid\.timeline\/(\d+)$/.exec(String(manifest.format))?.[1];
    if (version && Number(version) > 1) throw new Error('This timeline was made with a newer Astrid format. Update Astrid to open it.');
    throw new Error("This file isn't an Astrid timeline, or it's damaged.");
  }
  const { media, transcriptNames } = validateArchiveEntries(entries, manifest);
  const manifestEntry = entries.find((item) => item.name === 'manifest.json')!;
  const timelineEntry = entries.find((item) => item.name === 'timeline.json')!;
  await verifyStoredZipEntry(manifestEntry);
  await verifyStoredZipEntry(timelineEntry);
  for (const name of transcriptNames) await verifyStoredZipEntry(entries.find((item) => item.name === name)!);
  const timeline = await jsonEntry(entries, 'timeline.json');
  const transcripts: Array<Record<string, unknown>> = [];
  for (const name of transcriptNames) {
    const entry = entries.find((item) => item.name === name)!;
    const content = parseJson(await strictText(entry.blob, entry.name), entry.name);
    const identity = /^transcripts\/([0-9a-f]{64})\.([A-Za-z0-9_.%~-]+)\.json$/.exec(name)!;
    if (content.schema !== 'media.transcript/v1' || typeof content.media_id !== 'string' || mediaIdentity(content.media_id) !== identity[1]
      || typeof content.source_id !== 'string' || !content.source_id || safeTranscriptSource(content.source_id) !== identity[2]) {
      throw new Error(`Transcript ${name} does not match its media and source identity.`);
    }
    transcripts.push({ kind: 'media.transcript', content });
  }
  const payloadSize = encoder.encode(JSON.stringify({ timeline, transcripts })).byteLength;
  if (payloadSize > MAX_JSON_ENTRY) throw new Error('Import payload exceeds 64 MiB.');
  return { manifest, timeline, transcripts, media, entries };
}

/** Verify every entry and media identity without accessing Runtime. */
export async function readTimelineArchive(file: Blob) {
  const archive = await readTimelineArchiveMetadata(file);
  const declared = new Set(archive.media.map((item) => mediaDigest(item.sha256).slice(7)));
  for (const transcript of archive.transcripts) {
    const content = asRecord(transcript.content, 'Archive transcript content');
    if (!declared.has(mediaIdentity(content.media_id))) throw new Error('Archive transcript references undeclared media.');
  }
  for (const item of archive.media) {
    const digest = mediaDigest(item.sha256).slice(7);
    const entry = archive.entries.find((candidate) => candidate.name === `media/${digest}`)!;
    await verifyStoredZipEntry(entry);
    const actual = await sha256Blob(entry.blob);
    if (actual !== digest) throw new Error(`Archive media/${digest} SHA-256 digest does not match its contents.`);
  }
  return archive;
}

// SHA-256 compression over bounded Blob slices. Web Crypto's digest API requires
// a whole input buffer, which is unsuitable for multi-gigabyte media archives.
const SHA256_K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);
const rotateRight = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits));

async function sha256Blob(blob: Blob): Promise<string> {
  const state = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const words = new Uint32Array(64);
  function compress(bytes: Uint8Array, offset: number) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 64);
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(i * 4);
    for (let i = 16; i < 64; i++) {
      const x = words[i - 15]!, y = words[i - 2]!;
      const s0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const s1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      words[i] = (words[i - 16]! + s0 + words[i - 7]! + s1) >>> 0;
    }
    let [a,b,c,d,e,f,g,h] = state as unknown as [number,number,number,number,number,number,number,number];
    for (let i = 0; i < 64; i++) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + SHA256_K[i]! + words[i]!) >>> 0;
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
    }
    for (const [i, value] of [a,b,c,d,e,f,g,h].entries()) state[i] = (state[i]! + value) >>> 0;
  }
  const chunkSize = 1024 * 1024; // divisible by the 64-byte compression block
  let offset = 0;
  while (offset + chunkSize <= blob.size) {
    const chunk = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
    for (let i = 0; i < chunk.length; i += 64) compress(chunk, i);
    offset += chunkSize;
  }
  const tail = new Uint8Array(await blob.slice(offset).arrayBuffer());
  const fullBlocks = tail.length - tail.length % 64;
  for (let i = 0; i < fullBlocks; i += 64) compress(tail, i);
  const rest = tail.subarray(fullBlocks);
  const padded = new Uint8Array(rest.length < 56 ? 64 : 128);
  padded.set(rest); padded[rest.length] = 0x80;
  new DataView(padded.buffer).setBigUint64(padded.length - 8, BigInt(blob.size) * 8n);
  for (let i = 0; i < padded.length; i += 64) compress(padded, i);
  return Array.from(state, (value) => value.toString(16).padStart(8, '0')).join('');
}
