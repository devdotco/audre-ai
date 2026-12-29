// SPDX-License-Identifier: AGPL-3.0-only
/** A make-believe phone that holds one passkey, following the WebAuthn standard with the least it asks for. */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'

const sha = (d: string | Uint8Array) => createHash('sha256').update(d).digest(), b64 = (d: Uint8Array | string) => Buffer.from(d).toString('base64url')
const head = (type: number, n: number) => n < 24 ? Buffer.from([type << 5 | n]) : n < 256 ? Buffer.from([type << 5 | 24, n]) : Buffer.from([type << 5 | 25, n >> 8, n & 255])
const cbor = (v: number | string | Uint8Array | Map<unknown, unknown>): Buffer => typeof v === 'number' ? (v < 0 ? head(1, -1 - v) : head(0, v)) : typeof v === 'string' ? Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]) : v instanceof Map ? Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k as string), cbor(x as string)])]) : Buffer.concat([head(2, v.length), v])

export class Device {
  readonly id = randomBytes(32); count = 0; user = ''
  readonly #keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  #data(site: string, flags: number, more = Buffer.alloc(0)) { const n = Buffer.alloc(4); n.writeUInt32BE(this.count); return Buffer.concat([sha(site), Buffer.from([flags]), n, more]) }
  #client(type: string, challenge: string, origin: string) { return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false })) }
  create(o: { challenge: string; user: { id: string } }, { origin = 'https://app.test', site = 'app.test' } = {}) {
    this.user = o.user.id; const { x, y } = this.#keys.publicKey.export({ format: 'jwk' }), key = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x!, 'base64url')], [-3, Buffer.from(y!, 'base64url')]]))
    const data = this.#data(site, 0x45, Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, key]))
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(this.#client('webauthn.create', o.challenge, origin)), attestationObject: b64(cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]))), transports: ['internal'] } }
  }
  get(o: { challenge: string }, { origin = 'https://app.test', site = 'app.test', checked = true, user = this.user } = {}) {
    this.count++; const data = this.#data(site, checked ? 0x05 : 0x01), client = this.#client('webauthn.get', o.challenge, origin)
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(sign('sha256', Buffer.concat([data, sha(client)]), this.#keys.privateKey)), userHandle: user } }
  }
}
