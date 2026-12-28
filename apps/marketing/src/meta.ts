// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next'
import { SITE } from './site.ts'
export const metadata = (path: string, title: string, description: string): Metadata => ({
  metadataBase: new URL(SITE.url), title, description, alternates: { canonical: path }, ...(SITE.live ? {} : { robots: { index: false, follow: false } }),
  openGraph: { title, description, url: path, siteName: 'Audre', type: 'website', images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Audre.ai, free AI audio reader' }] }, twitter: { card: 'summary_large_image' }, icons: { icon: '/icon.svg' },
})
export const json = (data: object) => ({ __html: JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c') })
