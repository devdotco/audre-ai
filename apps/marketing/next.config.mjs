// SPDX-License-Identifier: AGPL-3.0-only
/** Every page is made ahead of time. A small server is there only to fetch new articles from Payload every few minutes. It takes no input from visitors. */
const root = new URL('../..', import.meta.url).pathname
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; media-src 'self' blob:; frame-ancestors 'self'"
const all = [['Content-Security-Policy', CSP], ['X-Content-Type-Options', 'nosniff'], ['Referrer-Policy', 'strict-origin-when-cross-origin'], ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'], ['Strict-Transport-Security', 'max-age=31536000'],
  // Keeps every file of an unlaunched site out of search.
  ...(process.env.AUDRE_SITE_LIVE === '1' ? [] : [['X-Robots-Tag', 'noindex, nofollow']])]
const kept = (source, seconds) => ({ source, headers: [{ key: 'Cache-Control', value: `public, max-age=${seconds}` }] })
export default {
  output: 'standalone', outputFileTracingRoot: root, poweredByHeader: false, reactStrictMode: true, images: { unoptimized: true }, typescript: { ignoreBuildErrors: true }, turbopack: { root },
  headers: async () => [{ source: '/:path*', headers: all.map(([key, value]) => ({ key, value })) }, kept('/demo/assets/:path*', 31536000), kept('/demo/audio/:path*', 604800), kept('/samples/:path*', 604800), kept('/screens/:path*', 604800)],
}
