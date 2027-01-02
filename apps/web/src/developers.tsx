// SPDX-License-Identifier: AGPL-3.0-only
/** For people who use Audre from their own programs. */
import { useEffect, useState } from 'react'
import { api, message } from './api.ts'
import { NAME } from './brand.ts'

interface Hook { id: string; url: string; lastStatus: number | null; lastAt: string | null }
const last = (h: Hook) => h.lastAt === null ? 'Nothing sent yet' : h.lastStatus && h.lastStatus >= 200 && h.lastStatus < 300 ? `Received ${new Date(h.lastAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : h.lastStatus ? `Your server answered ${h.lastStatus}` : 'Your server could not be reached'

export function Developers({ hosted }: { hosted: boolean }) {
  const base = `${location.origin}/api/v1`
  return <section><h2>For your own programs</h2>
    <p>{NAME} has an API for your library, and for turning any text into speech. {hosted ? 'Create an access key under Account and send it with each request. Speech counts toward your monthly hours.' : 'If you set a password, send it with each request.'} <a href="/api/v1/openapi.json" target="_blank" rel="noopener">See every address</a></p>
    <pre className="sample" tabIndex={0} aria-label="Example">{`curl ${base}/audio/speech \\\n${hosted ? '  -H "Authorization: Bearer YOUR_ACCESS_KEY" \\\n' : ''}  -H "Content-Type: application/json" \\\n  -d '{"input": "The lamp was lit.", "voice": "audre"}' \\\n  -o lamp.mp3`}</pre>
    <p className="muted">Programs made for OpenAI’s speech service can use {NAME} too. Give them <code>{base}</code> as the base address{hosted && ' and your access key as the API key'}.</p>
    {hosted && <Hooks />}
  </section>
}
function Hooks() {
  const [hooks, setHooks] = useState<Hook[]>(), [secret, setSecret] = useState(''), [note, setNote] = useState<{ text: string; bad?: boolean }>()
  const load = () => api.get<Hook[]>('/hooks').then(setHooks, () => setHooks(undefined)), act = (work: Promise<unknown>, done: string) => work.then(() => { setNote({ text: done }); void load() }, e => setNote({ text: message(e), bad: true }))
  useEffect(() => { void load() }, [])
  if (!hooks) return null
  return <><h3>Messages to your server</h3><p className="muted">When an audiobook is done or fails, {NAME} can tell your server. Messages are signed, and hold only the book’s and the audiobook’s ids.</p>
    <ul className="jobs">{hooks.map(h => <li key={h.id}><div><strong className="address">{h.url}</strong> <span className="muted">{last(h)}</span></div><button aria-label={`Send a test to ${h.url}`} onClick={() => { void act(api.post(`/hooks/${h.id}/test`), 'Test sent.'); setTimeout(() => void load(), 2500) }}>Send a test</button><button aria-label={`Remove ${h.url}`} onClick={() => void act(api.delete(`/hooks/${h.id}`), 'Removed.')}>Remove</button></li>)}</ul>
    {secret && <div className="form"><p>Copy this signing secret now. It is not shown again.</p><input readOnly aria-label="Signing secret" value={secret} onFocus={e => e.target.select()} /></div>}
    <form onSubmit={e => { e.preventDefault(); const form = e.currentTarget, url = String(new FormData(form).get('url')).trim(); setSecret(''); void act(api.post<{ secret: string }>('/hooks', { url }).then(r => { setSecret(r.secret); form.reset() }), 'Address added.') }}><label>Web address<div className="join"><input name="url" type="url" required placeholder="https://" maxLength={500} /><button>Add</button></div></label></form>
    <p role="status" className={note?.bad ? 'error' : 'muted note'}>{note?.text}</p></>
}
