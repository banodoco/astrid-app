/**
 * SHA-256, over bytes as they arrive.
 *
 * The proof needs one number for a whole recording, and a five-minute camera
 * take is far too big to hand to `crypto.subtle.digest`, which wants the lot in
 * one `ArrayBuffer`. This runs the hash itself, so a recording is hashed in
 * pieces of a megabyte and never held whole.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotate = (value: number, by: number): number => (value >>> by) | (value << (32 - by));

/** A hash fed a piece at a time. */
export interface Digest {
  update(bytes: Uint8Array): void;
  hex(): string;
}

export function sha256(): Digest {
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const pending = new Uint8Array(64);
  const words = new Uint32Array(64);
  let held = 0;
  let length = 0;

  const block = (bytes: Uint8Array, at: number): void => {
    for (let i = 0; i < 16; i += 1) {
      const o = at + i * 4;
      words[i] = ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const a = words[i - 15];
      const b = words[i - 2];
      const s0 = rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3);
      const s1 = rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotate(e!, 6) ^ rotate(e!, 11) ^ rotate(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (h! + s1 + ch + K[i]! + words[i]!) >>> 0;
      const s0 = rotate(a!, 2) ^ rotate(a!, 13) ^ rotate(a!, 22);
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d! + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    state[0] = (state[0]! + a!) >>> 0;
    state[1] = (state[1]! + b!) >>> 0;
    state[2] = (state[2]! + c!) >>> 0;
    state[3] = (state[3]! + d!) >>> 0;
    state[4] = (state[4]! + e!) >>> 0;
    state[5] = (state[5]! + f!) >>> 0;
    state[6] = (state[6]! + g!) >>> 0;
    state[7] = (state[7]! + h!) >>> 0;
  };

  return {
    update(bytes: Uint8Array): void {
      length += bytes.length;
      let at = 0;
      if (held > 0) {
        const wanted = Math.min(64 - held, bytes.length);
        pending.set(bytes.subarray(0, wanted), held);
        held += wanted;
        at = wanted;
        if (held < 64) return;
        block(pending, 0);
        held = 0;
      }
      for (; at + 64 <= bytes.length; at += 64) block(bytes, at);
      if (at < bytes.length) {
        pending.set(bytes.subarray(at), 0);
        held = bytes.length - at;
      }
    },
    hex(): string {
      const total = length;
      const tail = new Uint8Array(held < 56 ? 64 : 128);
      tail.set(pending.subarray(0, held), 0);
      tail[held] = 0x80;
      const bits = total * 8;
      const view = new DataView(tail.buffer);
      view.setUint32(tail.length - 8, Math.floor(bits / 0x100000000), false);
      view.setUint32(tail.length - 4, bits >>> 0, false);
      for (let at = 0; at < tail.length; at += 64) block(tail, at);
      return [...state].map((word) => word.toString(16).padStart(8, '0')).join('');
    },
  };
}

/** The hash of a whole blob, read a megabyte at a time. */
export async function hashBlob(blob: Blob, chunk = 1 << 20): Promise<string> {
  const digest = sha256();
  for (let at = 0; at < blob.size; at += chunk) {
    digest.update(new Uint8Array(await blob.slice(at, Math.min(at + chunk, blob.size)).arrayBuffer()));
  }
  return digest.hex();
}
