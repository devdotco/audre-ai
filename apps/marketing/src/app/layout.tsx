// SPDX-License-Identifier: AGPL-3.0-only
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import { Footer, Header } from '../components/frame.tsx'
import './style.css'

const literata = localFont({ src: [{ path: '../fonts/literata-latin-opsz-normal.woff2', style: 'normal', weight: '200 900' }], variable: '--literata', fallback: ['Iowan Old Style', 'Charter', 'Georgia', 'serif'], display: 'swap' })
const italic = localFont({ src: [{ path: '../fonts/literata-latin-wght-italic.woff2', style: 'italic', weight: '200 900' }], variable: '--literata-italic', preload: false, display: 'swap' })
export const viewport = { themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f5f4f0' }, { media: '(prefers-color-scheme: dark)', color: '#14181b' }] }
export default function Layout({ children }: { children: ReactNode }) { return <html lang="en" className={`${literata.variable} ${italic.variable}`}><body><Header /><main id="main">{children}</main><Footer /></body></html> }
