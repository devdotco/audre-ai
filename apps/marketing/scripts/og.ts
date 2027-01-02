// SPDX-License-Identifier: AGPL-3.0-only
// Draws public/og.png, the picture shown when a link is shared. Usage: node apps/marketing/scripts/og.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
const root = join(import.meta.dirname, '..'), font = readFileSync(join(root, 'src/fonts/literata-latin-opsz-normal.woff2')).toString('base64')
const { voices } = JSON.parse(readFileSync(join(root, 'src/samples.json'), 'utf8')) as { voices: { peaks: number[] }[] }
const bars = voices[0]!.peaks.slice(0, 120).map((p, i) => { const h = Math.max(4, p * 130); return `<rect x="${i * 9}" y="${70 - h / 2}" width="5" height="${h}" fill="${i < 46 ? '#ff4f12' : '#5d6866'}"/>` }).join('')
const browser = await chromium.launch(process.env.AUDRE_CHROMIUM ? { executablePath: process.env.AUDRE_CHROMIUM } : {}), page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.setContent(`<style>@font-face{font-family:L;src:url(data:font/woff2;base64,${font});font-weight:200 900}body{margin:0;background:#141817;color:#ffffff;font-family:L;padding:64px 64px;height:502px;display:flex;flex-direction:column;justify-content:space-between}h1{font-size:104px;line-height:1;letter-spacing:-.04em;font-weight:480;margin:0}p{margin:0;font-size:34px;color:#aab3b1}</style><h1>Your books,<br>read aloud. For free.</h1><svg width="1072" height="140">${bars}</svg><p>Audre, the free audio reader at TLK.ai</p>`)
await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: join(root, 'public/og.png') }); await browser.close()
