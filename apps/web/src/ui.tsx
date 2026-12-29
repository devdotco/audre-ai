// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, type ReactNode } from 'react'

const PATHS = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
  list: 'M4 6h16M4 12h16M4 18h10', search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l4.5 4.5', type: 'M4 19L9.5 5 15 19M6 14.5h7M17 19v-7M17 14c1-2 4-2 4 0v5', bookmark: 'M7 4h10v16l-5-4-5 4z', pen: 'M4 20l1-4L16 5l3 3L8 19zM13.5 7.5l3 3',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM9 19.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z', moon: 'M20 14A8 8 0 0110 4a8 8 0 1010 10z', download: 'M12 4v11M7 11l5 5 5-5M5 20h14', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', more: 'M6 12h.01M12 12h.01M18 12h.01', up: 'M6 14l6-6 6 6', pages: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7', ask: 'M9 9a3 3 0 114.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 17.5h.01M12 21a9 9 0 100-18 9 9 0 000 18z', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
}
export const Icon = ({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) => {
  const solid = name === 'play' || name === 'pause'
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={solid ? 'currentColor' : 'none'} stroke={solid ? 'none' : 'currentColor'} strokeWidth={name === 'more' ? 3 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
}
export const Mark = () => <svg width="26" height="26" viewBox="10 12 44 44" fill="none" strokeLinecap="round" aria-hidden="true"><path d="M12 24v18M20 19v25M28 26v21M36 26v21M44 19v25M52 24v18" stroke="currentColor" strokeWidth="4" /><path d="M32 22v30" stroke="var(--accent)" strokeWidth="3.5" /></svg>

/** Native dialog: focus trap, Escape and background inertness come from the browser. */
export function Dialog({ title, onClose, children, side = false }: { title: string; onClose: () => void; children: ReactNode; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return <dialog ref={ref} className={side ? 'dialog side' : 'dialog'} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="dialog-body"><header><h2 id="dialog-title">{title}</h2><button className="icon" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>{children}</div>
  </dialog>
}
export const megabytes = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`
export function duration(seconds: number): string {
  const m = Math.round(seconds / 60), h = Math.floor(m / 60)
  return h ? `${h} h ${m % 60} min` : `${Math.max(1, m)} min`
}
export const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`
export const voiceName = (id: string) => id.replace(/^[ab][fm]_/, '').replace(/^./, c => c.toUpperCase())
