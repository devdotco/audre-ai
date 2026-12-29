// SPDX-License-Identifier: AGPL-3.0-only
import { NAV, SITE } from '../site.ts'

export const Mark = () => <svg className="mark" viewBox="8 14 48 40" aria-hidden="true"><path d="M12 22v20M20 17v27M28 24v23M36 24v23M44 17v27M52 22v20" /><path className="spine" d="M32 20v32" /></svg>
/** Menus open without scripts. The script below only closes them again. */
const CLOSE = `addEventListener('click',e=>{for(const d of document.querySelectorAll('.top details[open]'))if(!d.contains(e.target))d.open=false});addEventListener('keydown',e=>{if(e.key==='Escape'){const d=[...document.querySelectorAll('.top details[open]')].pop();if(d){d.open=false;d.querySelector('summary').focus()}}})`
export const GitHub = ({ children }: { children: React.ReactNode }) => <a className="button" href={SITE.sourceUrl} target="_blank" rel="noopener">{children}<span className="unseen"> (opens in a new tab)</span></a>
const Links = ({ links }: { links: (typeof NAV)[number]['links'] }) => <ul>{links.map(([href, label, note]) => <li key={href}><a href={href}><b>{label}</b> <span>{note}</span></a></li>)}</ul>
export const Header = () => <header className="top"><a className="skip" href="#main">Skip to content</a>
  <a className="brand" href="/" aria-label="Audre, home"><Mark />Audre</a>
  <nav aria-label="Main" className="wide">{NAV.map(g => g.href ? <a key={g.label} href={g.href}>{g.label}</a> : <details key={g.label} name="menu"><summary>{g.label}</summary><Links links={g.links} /></details>)}</nav>
  <a className="button primary" href="/download">Get Audre</a>
  <details className="small"><summary>Menu</summary><nav aria-label="Main, small screens">{NAV.map(g => <section key={g.label}><h2>{g.href ? <a href={g.href}>{g.label}</a> : g.label}</h2>{!g.href && <Links links={g.links} />}</section>)}</nav></details>
  <script dangerouslySetInnerHTML={{ __html: CLOSE }} /></header>
export const Footer = () => <footer className="bottom"><div className="inner">
  <div className="sign"><a className="brand" href="/" aria-label="Audre, home"><Mark />Audre</a><p>Free AI audio reader</p>{SITE.sourceLink && <p><GitHub>Download from GitHub</GitHub></p>}</div>
  <nav aria-label="All pages">{NAV.filter(g => !g.href).map(g => <section key={g.label}><h2>{g.label}</h2><ul>{[...(g.label === 'Cloud' ? NAV.filter(n => n.href).map(n => [n.href!, n.label]) : []), ...g.links].map(([href, label]) => <li key={href}><a href={href}>{label}</a></li>)}</ul></section>)}</nav>
  <div className="legal"><p>© 2026 {SITE.owner}. Audre is free software under the GNU AGPL, version 3.</p><ul>{[['/privacy', 'Privacy'], ['/terms', 'Terms'], ['/copyright', 'Copyright'], ['/accessibility', 'Accessibility'], ['/contact', 'Contact']].map(([h, l]) => <li key={h}><a href={h}>{l}</a></li>)}</ul></div>
</div></footer>
