// SPDX-License-Identifier: AGPL-3.0-only
import { SITE } from '../site.ts'
export const dynamic = 'force-static'
export default function robots() { return SITE.live ? { rules: { userAgent: '*', allow: '/' }, sitemap: `${SITE.url}/sitemap.xml` } : { rules: { userAgent: '*', disallow: '/' } } }
