// SPDX-License-Identifier: AGPL-3.0-only
// How fast the site feels on a mid-range phone with a slow connection. node tests/speed.mjs https://audre.ai / /pricing
import { chromium } from '@playwright/test'
const [base, ...paths] = process.argv.slice(2), browser = await chromium.launch({ executablePath: process.env.AUDRE_CHROMIUM || undefined }), middle = a => a.toSorted((x, y) => x - y)[a.length >> 1]
for (const path of paths) {
  const runs = []
  for (let i = 0; i < 3; i++) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true }), page = await context.newPage(), cdp = await context.newCDPSession(page); let bytes = 0
    // The conditions Google's Lighthouse calls slow 4G: 150 ms there and back, 1.6 Mb a second, and a processor four times slower.
    await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 }); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength })
    await page.addInitScript(() => { window.seen = { lcp: 0, cls: 0, busy: 0 }; new PerformanceObserver(l => { for (const e of l.getEntries()) { seen.lcp = e.startTime; seen.what = e.element?.tagName + ' ' + (e.element?.textContent ?? '').slice(0, 30) } }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) seen.cls += e.value }).observe({ type: 'layout-shift', buffered: true }); new PerformanceObserver(l => { for (const e of l.getEntries()) seen.busy += Math.max(0, e.duration - 50) }).observe({ type: 'longtask', buffered: true }) })
    await page.goto(base + path, { waitUntil: 'load' }); await page.waitForTimeout(1500)
    runs.push({ ...await page.evaluate(() => ({ ...seen, ttfb: performance.getEntriesByType('navigation')[0].responseStart, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime })), bytes }); await context.close()
  }
  const m = k => middle(runs.map(r => r[k])); console.log(`${path}: first byte ${Math.round(m('ttfb'))} ms, first paint ${Math.round(m('fcp'))}, largest paint ${Math.round(m('lcp'))} (${runs[0].what}), shift ${m('cls').toFixed(3)}, blocked ${Math.round(m('busy'))} ms, ${Math.round(m('bytes') / 1000)} kB`)
}
await browser.close()
