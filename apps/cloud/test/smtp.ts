// SPDX-License-Identifier: AGPL-3.0-only
/** The smallest mail server that a real mail library will talk to. It keeps what it gets. */
import { createServer, type AddressInfo } from 'node:net'

export interface Received { to: string; subject: string; text: string }
export async function startMail(got: (m: Received) => void) {
  const server = createServer(s => {
    let to = '', data = false, buffer = ''; s.setEncoding('utf8'); s.on('error', () => {}); s.write('220 test\r\n')
    s.on('data', chunk => {
      buffer += chunk
      for (;;) {
        if (data) { const at = buffer.indexOf('\r\n.\r\n'); if (at < 0) return; const raw = buffer.slice(0, at); buffer = buffer.slice(at + 5); data = false; const split = raw.indexOf('\r\n\r\n'), head = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' '); let text = raw.slice(split + 4); if (/quoted-printable/i.test(head)) text = text.replace(/=\r\n/g, '').replace(/(?:=[0-9A-F]{2})+/g, x => Buffer.from(x.replaceAll('=', ''), 'hex').toString()); got({ to, subject: /^subject: (.*)$/im.exec(head)?.[1] ?? '', text: text.replaceAll('\r\n', '\n') }); s.write('250 ok\r\n'); continue }
        const at = buffer.indexOf('\r\n'); if (at < 0) return; const line = buffer.slice(0, at); buffer = buffer.slice(at + 2)
        if (/^rcpt to:/i.test(line)) to = /<(.*)>/.exec(line)![1]!
        if (/^data/i.test(line)) { data = true; s.write('354 go\r\n') } else if (/^quit/i.test(line)) s.end('221 bye\r\n'); else s.write('250 ok\r\n')
      }
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return { url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => new Promise<void>(r => { server.close(() => r()) }) }
}
