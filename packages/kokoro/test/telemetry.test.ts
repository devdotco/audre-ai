// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

/** Opens a broken model in a fresh home folder, and lists what ONNX Runtime left there: a device number and a queue, if it means to report. */
function left(first: string): string[] {
  const home = mkdtempSync(join(tmpdir(), 'audre-quiet-'))
  try {
    const runtime = pathToFileURL(createRequire(join(import.meta.dirname, '../src/index.ts')).resolve('onnxruntime-node')).href
    const code = `${first}; const { default: ort } = await import(${JSON.stringify(runtime)}); await ort.InferenceSession.create(new Uint8Array([1, 2, 3])).then(() => process.exit(9), () => {})`
    // A proxy that is not there, so the control run is less likely to reach anyone.
    // It stays quiet by itself on build machines, so the child must not know it is on one.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(path|systemroot|windir|comspec|temp|tmp|tmpdir)$/i.test(k))), nowhere = 'http://127.0.0.1:9'
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...env, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, XDG_CACHE_HOME: home, HTTPS_PROXY: nowhere, https_proxy: nowhere } })
    expect(r.status, r.stderr).toBe(0)
    return readdirSync(home, { recursive: true, encoding: 'utf8' }).filter(f => /onnxruntime/i.test(f))
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5 }) }
}
const audre = pathToFileURL(join(import.meta.dirname, '../src/index.ts')).href

it('never lets the voice engine report to Microsoft', () => { expect(left(`await import(${JSON.stringify(audre)})`)).toEqual([]) }, 60_000)
it('would notice if it did', () => { expect(left('').length).toBeGreaterThan(0) }, 60_000)
