// SPDX-License-Identifier: AGPL-3.0-only
import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { build } from 'vite'
await build({ root: import.meta.dirname })
// Readers for pictures inside PDFs. The plain JavaScript ones, because pages here may not run WebAssembly.
const from = join(dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'wasm'), to = join(import.meta.dirname, 'dist/pdfjs'); mkdirSync(to, { recursive: true })
for (const f of readdirSync(from)) if (/_nowasm_fallback\.js$|^LICENSE_(JBIG2|OPENJPEG|PDFJS_JBIG2|PDFJS_OPENJPEG)$/.test(f)) cpSync(join(from, f), join(to, f))
