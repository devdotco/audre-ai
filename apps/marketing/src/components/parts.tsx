// SPDX-License-Identifier: AGPL-3.0-only
import { GitHub } from './frame.tsx'
import { BLENDS, VOICES } from '../../../../packages/kokoro/src/voices.ts'
import { pages, type Part } from '../content.ts'
import { SITE } from '../site.ts'
import { Reader } from './reader.tsx'
import { Sample } from './sample.tsx'
import { Speech } from './speech.tsx'

const ALT: Record<string, string> = {
  reader: 'The Audre reader open at chapter 5 of Frankenstein. The sentence being read is highlighted, with play, speed, voice and sleep timer controls below.',
  library: 'The Audre library with eight classic books, how far each has been read and how long is left.',
  voices: 'The voice list open beside a book, with Heart selected and a play button next to each voice.',
  export: 'The Export audio window, set to the whole book as an M4B audiobook with chapters.',
}
export function Shot({ name, caption, narrow, eager }: { name: string; caption?: string; narrow?: boolean; eager?: boolean }) {
  const [light, dark, w, h] = narrow ? [`phone-${name}`, `phone-dark-${name}`, 585, 1266] : [`desk-${name}`, `dark-${name}`, ...(name === 'export' ? [1200, 960] as const : [1920, 1200] as const)]
  return <figure className={narrow ? 'shot narrow' : 'shot'}><picture>{name === 'reader' && !narrow && <><source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcSet="/screens/phone-dark-reader.webp" width={585} height={1266} /><source media="(max-width: 640px)" srcSet="/screens/phone-reader.webp" width={585} height={1266} /></>}<source media="(prefers-color-scheme: dark)" srcSet={`/screens/${dark}.webp`} /><img src={`/screens/${light}.webp`} alt={ALT[name]} width={w} height={h} loading={eager ? 'eager' : 'lazy'} /></picture>{caption && <figcaption>{caption}</figcaption>}</figure>
}
export function Get() {
  return <aside className="get" aria-label="Getting Audre"><p><b>Audre is version 0.1.0, in early development.</b> {SITE.sourcePublic ? 'You can run it today from the source code. There are no ready-made downloads yet.' : 'There is no public download yet. The source code opens with the first release.'}</p>
    <p>{SITE.sourcePublic && <GitHub>Source on GitHub</GitHub>}<a href="/status">What works today</a></p></aside>
}
function Voices() {
  return <div className="table" tabIndex={0} role="region" aria-label="All voices"><table><thead><tr><th scope="col">Voice</th><th scope="col">Accent and type</th><th scope="col">Grade from Kokoro’s makers</th></tr></thead><tbody>{[...BLENDS, ...VOICES].map(v => 'from' in v ? <tr key={v.id}><td className="first">{v.name}</td><td>{v.description}</td><td>Audre’s own blend, not graded</td></tr> : <tr key={v.id}><td className="first">{v.name}</td><td>{v.description}</td><td>{v.quality}</td></tr>)}</tbody></table></div>
}
function List({ group }: { group: string }) { return <ul className="list">{pages().filter(p => p.group === group).map(p => <li key={p.slug}><a href={`/${p.slug}`}>{p.heading}</a><p>{p.description}</p></li>)}</ul> }
const Contact = () => <p>{SITE.email ? <>Write to <a href={`mailto:${SITE.email}`}>{SITE.email}</a>.</> : 'There is no contact address yet. One will be here before the first public release.'}</p>

export function Parts({ parts }: { parts: Part[] }) {
  return parts.map((p, i) => {
    if ('html' in p) return <div className="prose" key={i} dangerouslySetInnerHTML={{ __html: p.html }} />
    const [first = '', second] = p.argument.split('|')
    switch (p.block) {
      case 'sample': return <Sample key={i} />
      case 'reader': return <Reader key={i} />
      case 'speech': return <Speech key={i} />
      case 'get': return <Get key={i} />
      case 'voices': return <Voices key={i} />
      case 'list': return <List key={i} group={first} />
      case 'contact': return <div className="prose" key={i}><Contact /></div>
      case 'shot': return <Shot key={i} name={first} {...(second ? { caption: second } : {})} />
      case 'narrow': return <Shot key={i} narrow name={first} {...(second ? { caption: second } : {})} />
      default: throw new Error(`Unknown block ${p.block}`)
    }
  })
}
