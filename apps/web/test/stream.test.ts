// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { silenceLike } from '../src/stream.ts'

test('silence has the form of the sound it stands between, whatever comes first in that file', () => {
  const tone = readFileSync(join(import.meta.dirname, '../../../tests/e2e/tones/800.mp3')), quiet = silenceLike(tone)!
  const start = tone.indexOf(Buffer.from([0xff, 0xf3])), frame = [...tone.subarray(start, start + 4)]
  // 24,000 samples a second at 48 kbit/s: 144 bytes for every 24 thousandths of a second.
  expect(quiet.length % 144).toBe(0); expect(quiet.length / 144 * 0.024).toBeCloseTo(0.5, 1)
  for (let i = 0; i < quiet.length; i += 144) { expect(quiet[i]).toBe(0xff); expect(quiet[i + 1]! | 1).toBe(frame[1]! | 1); expect(quiet[i + 2]! & 0xfc).toBe(frame[2]! & 0xfc); expect(quiet.subarray(i + 4, i + 144).every(b => b === 0)).toBe(true) }
  expect(silenceLike(tone.subarray(start))).toEqual(quiet)
  expect(silenceLike(Buffer.from('RIFF....WAVE'))).toBeUndefined(); expect(silenceLike(new Uint8Array())).toBeUndefined()
})
