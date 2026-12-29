// SPDX-License-Identifier: AGPL-3.0-only
// Makes an unsigned app for this system in release/. Signing and notarization need the owner's certificates.
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { packager } from '@electron/packager'
import { build } from 'esbuild'

const here = import.meta.dirname, root = join(here, '../..'), stage = join(here, 'dist'), platform = process.env.TARGET_PLATFORM ?? process.platform, arch = process.env.TARGET_ARCH ?? process.arch
const web = join(root, 'apps/web/dist')
if (!existsSync(web)) throw new Error('Run "pnpm build" first.')
rmSync(stage, { recursive: true, force: true }); mkdirSync(stage)
// Packages that read their own files at run time stay outside the bundle.
const options = { bundle: true, platform: 'node', format: 'esm', target: 'node24', external: ['electron', 'onnxruntime-node', 'pdfjs-dist', '@napi-rs/canvas', 'canvas', 'tesseract.js-core', '@tesseract.js-data/eng'], legalComments: 'none',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } }
await build({ ...options, entryPoints: [join(here, 'src/main.ts')], outfile: join(stage, 'main.js') })
await build({ ...options, entryPoints: [join(root, 'packages/ingest/src/worker.ts')], outfile: join(stage, 'ingest-worker.js') })
cpSync(web, join(stage, 'web'), { recursive: true })

const place = (from, name) => { const folder = dirname(createRequire(join(root, from, 'package.json')).resolve(`${name}/package.json`)); cpSync(realpathSync(folder), join(stage, 'node_modules', name), { recursive: true, dereference: true }); return folder }
const ort = place('packages/kokoro', 'onnxruntime-node')
cpSync(realpathSync(join(ort, '..', 'onnxruntime-common')), join(stage, 'node_modules/onnxruntime-common'), { recursive: true, dereference: true })
// Only the engine for the target system is needed. The other builds are about 200 MB.
const bin = join(stage, 'node_modules/onnxruntime-node/bin')
for (const api of readdirSync(bin)) for (const os of readdirSync(join(bin, api))) for (const cpu of readdirSync(join(bin, api, os))) if (os !== platform || cpu !== arch) rmSync(join(bin, api, os, cpu), { recursive: true })
place('packages/ingest', 'pdfjs-dist')
for (const extra of ['web', 'image_decoders', 'types', 'build']) rmSync(join(stage, 'node_modules/pdfjs-dist', extra), { recursive: true, force: true })
// For scanned pages: a canvas for this system, the recognizer, and its English data.
const canvas = place('packages/ingest', '@napi-rs/canvas'), native = readdirSync(join(realpathSync(canvas), '..')).filter(n => n.startsWith('canvas-') && n.includes(`${platform}-${arch}`)); if (!native.length) throw new Error('The canvas for this system is not installed.')
for (const n of native) cpSync(realpathSync(join(realpathSync(canvas), '..', n)), join(stage, 'node_modules/@napi-rs', n), { recursive: true, dereference: true })
const core = join(stage, 'node_modules/tesseract.js-core'); place('packages/ingest', 'tesseract.js-core'); for (const f of readdirSync(core)) if (/^tesseract-core/.test(f) && !/^tesseract-core-simd-lstm\.(js|wasm)$/.test(f)) rmSync(join(core, f))
place('packages/ingest', '@tesseract.js-data/eng'); rmSync(join(stage, 'node_modules/@tesseract.js-data/eng/4.0.0'), { recursive: true })
for (const f of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) cpSync(join(root, f), join(stage, f))
writeFileSync(join(stage, 'package.json'), JSON.stringify({ name: 'audre', productName: 'Audre', version: '0.1.0', type: 'module', main: 'main.js', license: 'AGPL-3.0-only' }))
const [out] = await packager({ dir: stage, name: 'Audre', platform, arch, out: join(root, 'release'), overwrite: true, prune: false, asar: false, appBundleId: 'ai.audre.reader', appCategoryType: 'public.app-category.books', extraResource: [join(root, 'LICENSE')] })
console.log(out)
