// SPDX-License-Identifier: AGPL-3.0-only
/** Codes from an authenticator app (RFC 6238: SHA-1, 6 digits, 30 seconds), and the seal that keeps their secrets unreadable in a stolen database. */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const base32 = (data: Uint8Array): string => { let bits = '', out = ''; for (const b of data) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += LETTERS[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out }
export const stepAt = (ms = Date.now()) => Math.floor(ms / 30_000)
export function codeFor(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', secret).update(counter).digest(), at = mac[19]! & 15
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0')
}
/** The step a code belongs to, or undefined. Clocks may differ by one step. A step at or before the last one used never works again. */
export function matchingStep(secret: Uint8Array, code: string, last: number, now = stepAt()): number | undefined {
  if (!/^\d{6}$/.test(code)) return undefined
  let found: number | undefined; for (const step of [now - 1, now, now + 1]) if (timingSafeEqual(Buffer.from(codeFor(secret, step)), Buffer.from(code)) && step > last) found = step
  return found
}
export const recoveryCodes = () => Array.from({ length: 8 }, () => base32(randomBytes(10)).toLowerCase().replace(/(.{4})(?=.)/g, '$1-'))
/** People leave out the dashes and change the case. */
export const recoveryHash = (code: string) => createHash('sha256').update(code.toLowerCase().replace(/[^a-z2-7]/g, '')).digest('hex')

export class Seal {
  readonly #key: Buffer
  constructor(secret: string) { if (secret.length < 32) throw new Error('AUDRE_SECRET must have 32 characters or more.'); this.#key = createHash('sha256').update(`audre two-step ${secret}`).digest() }
  /** The owner is part of the seal, so a value copied to another account does not open. */
  close(data: Uint8Array, owner: string): string { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', this.#key, iv); c.setAAD(Buffer.from(owner)); return Buffer.concat([iv, c.update(data), c.final(), c.getAuthTag()]).toString('base64') }
  open(sealed: string, owner: string): Buffer { const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', this.#key, b.subarray(0, 12)); d.setAAD(Buffer.from(owner)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]) }
}
