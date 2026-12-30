// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Keeps speech in a little over half the space, without changing one sample. Each sample is guessed from the ones before it,
 * and only the mistake is written, in as few bits as it needs. FLAC works the same way. This is done here because
 * starting FFmpeg for every sentence would make people wait.
 */
const MAGIC = 0x316b5061, HEAD = 44, START = 12 + HEAD, BLOCK = 256, LONGEST = 32, WIDE = 24
/** The guess for order 0 to 4: nothing, the last sample, a straight line, and two curves. */
const guess = (s: Int32Array, i: number, order: number): number => {
  const a = i > 0 ? s[i - 1]! : 0, b = i > 1 ? s[i - 2]! : 0, c = i > 2 ? s[i - 3]! : 0
  return order === 0 ? 0 : order === 1 ? a : order === 2 ? 2 * a - b : order === 3 ? 3 * (a - b) + c : 4 * (a + c) - 6 * b - (i > 3 ? s[i - 4]! : 0)
}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

/** Only for files made by encodeWav. Anything else comes back as it is. */
export function packWav(wav: Uint8Array): Uint8Array {
  const from = view(wav); if (wav.length < HEAD || from.getUint32(0) !== 0x52494646 || from.getUint32(36) !== 0x64617461 || from.getUint16(22, true) !== 1 || from.getUint16(34, true) !== 16) return wav
  const size = from.getUint32(40, true), count = size / 2, tail = wav.length - HEAD - size; if (size % 2 || tail < 0) return wav
  const s = new Int32Array(count); for (let i = 0; i < count; i++) s[i] = from.getInt16(HEAD + i * 2, true)
  // Never larger than the sound itself, or it is not worth it.
  const out = new Uint8Array(wav.length + 64), to = view(out); let at = START + tail, held = 0, bits = 0, full = false
  const put = (value: number, width: number) => { for (let i = width - 1; i >= 0; i--) { held = held << 1 | (value >>> i & 1); if (++bits === 8) { if (at < out.length) out[at++] = held; else full = true; held = 0; bits = 0 } } }
  const folded = [0, 1, 2, 3, 4].map(() => new Uint32Array(BLOCK))
  for (let start = 0; start < count && !full; start += BLOCK) {
    const n = Math.min(BLOCK, count - start); let best = Infinity, order = 0, k = 0
    for (let o = 0; o < 5; o++) {
      const f = folded[o]!; let sum = 0; for (let i = 0; i < n; i++) { const d = s[start + i]! - guess(s, start + i, o); sum += f[i] = d >= 0 ? d * 2 : -d * 2 - 1 }
      const near = Math.max(0, Math.floor(Math.log2(sum / n + 1)) - 1)
      for (let j = near; j < near + 3; j++) { let cost = 0; for (let i = 0; i < n; i++) { const q = f[i]! >>> j; cost += q < LONGEST ? q + 1 + j : LONGEST + WIDE } if (cost < best) { best = cost; order = o; k = j } }
    }
    put(order, 3); put(k, 5)
    for (let i = 0; i < n; i++) { const u = folded[order]![i]!, q = u >>> k; if (q < LONGEST) { for (let j = 0; j < q; j++) put(1, 1); put(0, 1); put(u, k) } else { put(0xffffffff, LONGEST); put(u, WIDE) } }
  }
  if (bits) put(0, 8 - bits)
  if (full || at >= wav.length) return wav
  to.setUint32(0, MAGIC, true); to.setUint32(4, count, true); to.setUint32(8, tail, true); out.set(wav.subarray(0, HEAD), 12); out.set(wav.subarray(HEAD + size), START)
  return out.slice(0, at)
}

/** The very file that was packed. A file that was never packed comes back as it is, and undefined means it is damaged. */
export function unpackWav(data: Uint8Array): Uint8Array | undefined {
  if (data.length < 4 || view(data).getUint32(0, true) !== MAGIC) return data
  if (data.length < START) return undefined
  const from = view(data), count = from.getUint32(4, true), tail = from.getUint32(8, true); let at = START + tail
  // Every sample takes at least one bit, so a damaged length cannot ask for more memory than the file is worth.
  if (at > data.length || count > (data.length - at) * 8) return undefined
  const out = new Uint8Array(HEAD + count * 2 + tail), to = view(out), s = new Int32Array(count); let held = 0, bits = 0, short = false
  const bit = () => { if (!bits) { if (at >= data.length) short = true; held = data[at++] ?? 0; bits = 8 } return held >>> --bits & 1 }
  const take = (width: number) => { let v = 0; while (width) { if (!bits) { if (at >= data.length) short = true; held = data[at++] ?? 0; bits = 8 } const n = Math.min(width, bits); v = v << n | held >>> bits - n & (1 << n) - 1; bits -= n; width -= n } return v }
  for (let start = 0; start < count; start += BLOCK) {
    const order = take(3), k = take(5), end = Math.min(start + BLOCK, count); if (order > 4 || k > WIDE) return undefined
    for (let i = start; i < end; i++) { let q = 0; while (q < LONGEST && bit()) q++; const u = q < LONGEST ? q * 2 ** k + take(k) : take(WIDE), v = guess(s, i, order) + (u & 1 ? -(u + 1) / 2 : u / 2); if (short || v < -32768 || v > 32767) return undefined; s[i] = v; to.setInt16(HEAD + i * 2, v, true) }
  }
  out.set(data.subarray(12, START)); out.set(data.subarray(START, START + tail), HEAD + count * 2)
  return out
}
