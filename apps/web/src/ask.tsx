// SPDX-License-Identifier: AGPL-3.0-only
/** Questions about a book, for an AI service the person connected. Nothing is sent until they press Ask. */
import { useEffect, useRef, useState } from 'react'
import { api, message, request, type Settings, type Status } from './api.ts'
import { NAME } from './brand.ts'
import { Dialog, plural } from './ui.tsx'

/** The website's demo has no server to ask. */
export const canAsk = (status: Status): boolean => import.meta.env.BASE_URL === '/' && (!status.hosted || !!status.hosted.services)
interface Answer { answer: string; passages: { n: number; sentence: number; endSentence: number; chapter: string; text: string }[]; read: { passages: number; of: number; characters: number }; cut: boolean }
export interface Turn { question: string; reply: Answer }
type Scope = 'book' | 'sofar' | 'chapter'

export function Ask({ id, sentence, chapter, settings, turns, onTurns, onShow, onClose }: { id: string; sentence: number; chapter: string; settings: Settings; turns: Turn[]; onTurns: (t: Turn[]) => void; onShow: (from: number, to: number) => void; onClose: () => void }) {
  const [scope, setScope] = useState<Scope>(sentence ? 'sofar' : 'book'), [busy, setBusy] = useState(''), [error, setError] = useState(''), stop = useRef<AbortController>(undefined), last = useRef<HTMLLIElement>(null), a = settings.assistant
  useEffect(() => () => stop.current?.abort(), [])
  useEffect(() => { last.current?.scrollIntoView({ block: 'nearest' }) }, [turns.length])
  if (!a) return <Dialog side title="Ask about this book" onClose={onClose}><p>Connect an AI service, and it can answer questions about a book and point to the passages it used.</p><p className="muted">You choose the service and use your own key. {NAME} does not include one, and sends nothing until you ask.</p><p><a className="button" href="#/settings">Open Settings</a></p></Dialog>
  const ask = async (form: HTMLFormElement) => {
    const question = String(new FormData(form).get('question')).trim(), mine = stop.current = new AbortController(); setBusy(question); setError('')
    try {
      const earlier = turns.slice(-3).map(t => ({ question: t.question, answer: t.reply.answer.slice(0, 8000) }))
      const reply = await (await request(`/documents/${id}/questions`, { method: 'POST', signal: mine.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, scope, sentence, earlier }) })).json() as Answer
      onTurns([...turns, { question, reply }]); form.reset()
    } catch (e) { if (!mine.signal.aborted) setError(message(e)) } finally { if (stop.current === mine) setBusy('') }
  }
  const linked = (r: Answer) => r.answer.split(/(\[\d+\])/).map((part, i) => { const n = Number(/^\[(\d+)\]$/.exec(part)?.[1]), p = r.passages.find(x => x.n === n); return p ? <button key={i} className="cite" aria-label={`Show passage ${n}`} onClick={() => onShow(p.sentence, p.endSentence)}>{n}</button> : part })
  return <Dialog side title="Ask about this book" onClose={onClose}>
    {turns.length > 0 && <ol className="answers">{turns.map((t, i) => <li key={i} ref={i === turns.length - 1 ? last : undefined}><h3>{t.question}</h3><p className="answer">{linked(t.reply)}</p>
      {t.reply.cut && <p className="muted">The answer was too long and stops early.</p>}
      {t.reply.passages.length ? <details><summary>{plural(t.reply.passages.length, 'passage')} it points to</summary><ul className="notes">{t.reply.passages.map(p => <li key={p.n}><button className="passage" onClick={() => onShow(p.sentence, p.endSentence)}><small>{p.n} · {p.chapter}</small>{p.text.slice(0, 280)}{p.text.length > 280 && '…'}</button></li>)}</ul></details> : <p className="muted">This answer points to no passage, so {NAME} cannot show where it comes from.</p>}
      <small className="muted">{t.reply.read.passages === t.reply.read.of ? 'It was given all of the text you chose.' : `It was given ${t.reply.read.passages} of ${plural(t.reply.read.of, 'passage')}, so it may have missed something.`}</small></li>)}</ol>}
    <div aria-live="polite">{busy && <p className="muted">Asking {a.name}…</p>}</div>{error && <p className="error" role="alert">{error}</p>}
    <form onSubmit={e => { e.preventDefault(); void ask(e.currentTarget) }}><label>Your question<textarea name="question" rows={3} required minLength={2} maxLength={1000} autoFocus /></label>
      <label>Look in<select value={scope} onChange={e => setScope(e.target.value as Scope)}><option value="sofar">What I have read so far</option><option value="chapter">This chapter: {chapter.slice(0, 50)}</option><option value="book">The whole book</option></select></label>
      <p className="row"><button className="primary" disabled={!!busy}>Ask</button>{busy ? <button type="button" onClick={() => { stop.current?.abort(); setBusy('') }}>Stop</button> : turns.length > 0 && <button type="button" onClick={() => onTurns([])}>Clear</button>}</p></form>
    <p className="muted">Your question, the title{turns.length > 0 && ', the last answers'} and up to 12,000 characters of this book go to {a.name}. AI answers can be wrong, so check the passages. {NAME} does not keep them.</p>
  </Dialog>
}

export function AssistantSection({ status, settings, act }: { status: Status; settings: Settings; act: (work: Promise<unknown>, done?: string) => void }) {
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), a = settings.assistant, hosted = !!status.hosted
  if (!canAsk(status)) return null
  const add = async (form: HTMLFormElement) => {
    const d = new FormData(form), t = (k: string) => String(d.get(k) ?? '').trim(); setBusy(true); setError('')
    try { await api.put('/assistant', { name: t('name'), baseUrl: t('url'), model: t('model'), monthlyCharacterLimit: +t('limit'), ...(t('key') ? { apiKey: t('key') } : {}), consent: d.get('consent') === 'on' }); setAdding(false); act(Promise.resolve(), 'Connected. Open a book, choose More, then Ask about this book.') } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  return <section><h2>Questions about a book</h2><p className="muted">Optional. Connect an AI service that supports the OpenAI chat format, with your own key. It answers questions and points to the passages it used. {hosted ? 'The service may charge you.' : 'A program on this computer works too, and then nothing leaves it. For Ollama, the address is usually http://localhost:11434/v1.'}</p>
    {a && !adding && <ul className="jobs"><li><div><strong>{a.name}</strong> <span className="muted">{a.model} · {(status.assistantCharacters ?? 0).toLocaleString()} of {a.monthlyCharacterLimit.toLocaleString()} characters this month</span></div><button aria-label={`Remove ${a.name}`} onClick={() => act(api.delete('/assistant'), 'Service and key removed.')}>Remove</button></li></ul>}
    {adding ? <form className="form" onSubmit={e => { e.preventDefault(); void add(e.currentTarget) }}>
      <label>Name<input name="name" required maxLength={60} /></label><label>Address<input name="url" type="url" required placeholder="https://…/v1" /></label><label>Model<input name="model" required maxLength={100} /></label><label>API key{!hosted && ' (if it needs one)'}<input name="key" type="password" autoComplete="off" /></label><label>Stop after this many characters a month<input name="limit" type="number" min={1} max={1e9} defaultValue={2_000_000} required /></label>
      <label className="check"><input type="checkbox" name="consent" required />{hosted ? 'I understand that this service’s servers send my questions, and passages from the book I ask about, to this service.' : 'I understand that my questions, and passages from the book I ask about, are sent to this service.'}</label>
      <small className="muted">{NAME} asks it for one word now, to check it. {hosted ? 'The key is encrypted on our servers, sent only to this address, and never shown again.' : status.keychain ? 'The key is encrypted with this computer’s own key store.' : 'The key is kept in a private file in Audre’s data folder on this computer.'}</small>{error && <p className="error" role="alert">{error}</p>}
      <p className="row"><button className="primary" disabled={busy}>{busy ? 'Checking…' : 'Connect'}</button><button type="button" onClick={() => setAdding(false)}>Cancel</button></p></form> : !a && <button onClick={() => setAdding(true)}>Connect an AI service</button>}</section>
}
