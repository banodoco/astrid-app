import { readStoredZip, verifyStoredZipEntry } from './timeline-transfer-zip.ts';

const MAX_JSON_ENTRY = 64 * 1024 * 1024;
const encoder = new TextEncoder();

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
  return verifyStoredZipEntry(entry).then(() => entry.blob.text()).then((text) => parseJson(text, name));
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

/** Read and verify an Astrid archive without accessing Runtime. */
export async function readTimelineArchive(file: Blob) {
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
    const content = parseJson(await entry.blob.text(), entry.name);
    const identity = /^transcripts\/([0-9a-f]{64})\.([A-Za-z0-9_.%~-]+)\.json$/.exec(name)!;
    if (content.schema !== 'media.transcript/v1' || typeof content.media_id !== 'string' || mediaIdentity(content.media_id) !== identity[1]
      || typeof content.source_id !== 'string' || !content.source_id || safeTranscriptSource(content.source_id) !== identity[2]) {
      throw new Error(`Transcript ${name} does not match its media and source identity.`);
    }
    transcripts.push({ kind: 'media.transcript', content });
  }
  for (const item of media) {
    const digest = mediaDigest(item.sha256).slice(7);
    const entry = entries.find((candidate) => candidate.name === `media/${digest}`)!;
    await verifyStoredZipEntry(entry);
    const hash = await crypto.subtle.digest('SHA-256', await entry.blob.arrayBuffer());
    const actual = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (actual !== digest) throw new Error(`Archive media/${digest} SHA-256 digest does not match its contents.`);
  }
  const payloadSize = encoder.encode(JSON.stringify({ timeline, transcripts })).byteLength;
  if (payloadSize > MAX_JSON_ENTRY) throw new Error('Import payload exceeds 64 MiB.');
  return { manifest, timeline, transcripts, media, entries };
}
