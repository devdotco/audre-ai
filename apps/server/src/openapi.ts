// SPDX-License-Identifier: AGPL-3.0-only
/** Describes the API in OpenAPI form. The request shapes are the ones the server checks, so they cannot drift apart. */
import { z } from 'zod'
import { Assistant, RemoteProvider, Settings } from '@audre/library'
import { EXPORT_FORMATS, SOUND_TYPES, type SoundFormat } from '@audre/narration'

export const Session = z.object({ password: z.string().max(1000) })
export const ModelChoice = z.object({ variant: z.enum(['standard', 'high']) })
export const VoiceQuery = z.object({ provider: z.string().max(60), voice: z.string().max(100), rate: z.coerce.number().min(0.5).max(2).default(1) })
// Remote providers change only through /providers, which requires consent.
const { remoteProviders: _remote, assistant: _assistant, modelVariant: _variant, sync: _sync, ...changeable } = Settings.shape
/** The defaults are taken off. Zod fills them in even when a field may be missing, so changing one setting would put all the others back. */
export const SettingsChange = z.object(Object.fromEntries(Object.entries(changeable).map(([name, field]) => [name, (field instanceof z.ZodDefault ? field.unwrap() as z.ZodType : field as z.ZodType).optional()]))).strict() as unknown as z.ZodType<Partial<Pick<Settings, keyof typeof changeable>>>
export const NewProvider = RemoteProvider.omit({ consentedAt: true }).extend({ apiKey: z.string().max(500).optional(), consent: z.literal(true, 'You must agree that text will be sent to this service.') })
export const NewAssistant = Assistant.omit({ consentedAt: true }).extend({ apiKey: z.string().max(500).optional(), consent: z.literal(true, 'You must agree that parts of your books will be sent to this service.') })
export const NewQuestion = z.object({
  question: z.string().trim().min(2, 'Type a question.').max(1000), scope: z.enum(['book', 'sofar', 'chapter']).default('book').describe('Where to look: everywhere, up to `sentence`, or in the chapter of `sentence`'), sentence: z.number().int().min(0).default(0),
  earlier: z.array(z.object({ question: z.string().max(1000), answer: z.string().max(8000) })).max(4).default([]).describe('What was just asked and answered, so a follow-up makes sense. Nothing is remembered between requests'),
})
const Answer = z.object({ answer: z.string().describe('Numbers in square brackets point to `passages`'), passages: z.array(z.object({ n: z.number(), sentence: z.number(), endSentence: z.number(), chapter: z.string(), text: z.string() })), read: z.object({ passages: z.number(), of: z.number(), characters: z.number() }).describe('How much of the book the service was given'), cut: z.boolean().describe('The answer was too long and stops early') })
export const NewSync = z.object({ url: z.url({ protocol: /^https?$/ }).max(500), key: z.string().trim().min(1).max(200), include: z.enum(['places', 'books']), consent: z.literal(true, 'You must agree to what will be sent.') })
export const SyncInclude = z.object({ include: z.enum(['places', 'books']), consent: z.literal(true, 'You must agree to what will be sent.') })
const SyncStatus = z.object({ url: z.string(), include: z.enum(['places', 'books']), busy: z.boolean(), lastAt: z.string().nullable(), error: z.string().nullable(), moving: z.string().nullable() }).nullable()
export const NewUrl = z.object({ url: z.string().max(2000), feed: z.string().max(2000).optional().describe('The saved feed it came from. A feed on your own network may hand out files from the same computer') })
export const FeedAddress = z.object({ url: z.string().max(2000), from: z.string().max(2000).optional().describe('The feed whose link this is. Leave it out for an address a person typed') })
export const NewText = z.object({ title: z.string().trim().max(200).default(''), text: z.string().min(1).max(20e6) })
export const Details = z.object({ title: z.string().trim().min(1).max(300), author: z.string().trim().max(300), tags: z.array(z.string().trim().min(1).max(50)).max(30), folder: z.string().trim().max(100).describe('Empty takes the book out of its folder') }).partial().strict()
export const Position = z.object({ sentence: z.number().int().min(0), at: z.iso.datetime().optional().describe('When the person was there, if that was earlier. An older place never replaces a newer one') })
/** Never in the future, or a wrong clock would hold the place there. */
export const placedAt = (at: string | undefined) => new Date(Math.min(Date.now(), at ? Date.parse(at) : Infinity))
export const NewAnnotation = z.object({ kind: z.enum(['bookmark', 'highlight']), sentence: z.number().int().min(0), endSentence: z.number().int().min(0), note: z.string().max(10_000).default('') })
export const Note = z.object({ note: z.string().max(10_000) })
export const SpeechQuery = VoiceQuery.extend({ compact: z.literal('1').optional().describe('A small MP3 in place of WAV. A hosted account also sends one if you ask with Accept: audio/mpeg. Word times are then in the X-Audre-Words header') })
export const NewExport = VoiceQuery.extend({ format: z.enum(EXPORT_FORMATS), sections: z.array(z.number().int().min(0)).max(10_000).optional() })

/** The shape other speech services use, so programs made for them can use Audre by changing the address. */
export const NewSpeech = z.object({
  input: z.string().max(4096, 'Send up to 4,096 characters at a time.').refine(s => s.trim(), 'Send some text.'), voice: z.string().max(100).optional().describe('A voice from /voices. The one in Settings, unless you name another'),
  model: z.string().max(100).optional().describe('The id of a voice service from /voices. Any other name means the built-in voices'),
  response_format: z.enum(Object.keys(SOUND_TYPES) as [SoundFormat, ...SoundFormat[]]).default('mp3').describe('pcm is 24 kHz, 16-bit, mono'), speed: z.number().min(0.5).max(2).default(1), stream_format: z.literal('audio').optional(),
})
export const SearchQuery = z.object({ q: z.string().trim().min(2, 'Type at least two letters.').max(200) })
const Found = z.object({ results: z.array(z.object({ documentId: z.string(), title: z.string(), sentence: z.number(), text: z.string() })), more: z.boolean().describe('There may be more than these') })

const id = z.string(), Summary = z.object({ id, revision: z.string(), title: z.string(), author: z.string(), language: z.string(), sourceName: z.string(), sourceUrl: z.string().nullable(), hasCover: z.boolean(), sentenceCount: z.number(), characterCount: z.number(), createdAt: z.string(), openedAt: z.string().nullable(), position: z.number().describe('The sentence last read'), tags: z.array(z.string()), folder: z.string().describe('Empty when it is in no folder') })
const Annotation = NewAnnotation.extend({ id, documentId: id, createdAt: z.string() })
const Export = z.object({ id, documentId: id, status: z.enum(['queued', 'running', 'done', 'failed', 'cancelled']), done: z.number(), total: z.number(), file: z.string().nullable(), error: z.string().nullable(), format: z.enum(EXPORT_FORMATS), createdAt: z.string() })
const Added = z.object({ document: Summary, existing: z.boolean(), updated: z.boolean().optional().describe('The book was here, and its text was read again and replaced'), warnings: z.array(z.string()), unread: z.number().optional().describe('Pages that are pictures. POST /scans can read them') })
const Scan = z.object({ id, name: z.string(), state: z.enum(['reading', 'done', 'failed']), done: z.number().describe('Pages read'), total: z.number(), document: Summary.optional(), warnings: z.array(z.string()).optional(), error: z.string().optional() })
const Sentence = z.object({ id: z.number(), start: z.number(), end: z.number() }).describe('Offsets into the text of its block')
const Book = z.object({ summary: Summary, annotations: z.array(Annotation), document: z.object({ title: z.string(), language: z.string(), warnings: z.array(z.string()), sections: z.array(z.object({ id: z.number(), title: z.string(), blocks: z.array(z.object({ id: z.number(), kind: z.string(), text: z.string(), sentences: z.array(Sentence) }).loose()) })) }).loose() })

export interface Route { summary: string; query?: z.ZodObject; body?: z.ZodType; upload?: string; status?: number; gives?: z.ZodType | string; also?: Record<number, string> }
const any = z.looseObject({}), WAV = 'audio/wav', FILE = 'application/octet-stream'
export const ROUTES: Record<string, Route> = {
  'GET /health': { summary: 'Whether Audre is running, and its version', gives: z.object({ ok: z.boolean(), version: z.string() }) },
  'GET /openapi.json': { summary: 'This description', gives: any },
  'GET /session': { summary: 'Whether a password is needed', gives: z.object({ signedIn: z.boolean(), passwordRequired: z.boolean() }) },
  'POST /session': { summary: 'Sign in with the password, for browsers', body: Session, gives: z.object({ signedIn: z.boolean() }) },
  'DELETE /session': { summary: 'Sign out', status: 204 },
  'GET /status': { summary: 'The voice model, storage, FFmpeg and voice services', gives: any },
  'POST /model': { summary: 'Download the voice model, or switch to another', body: ModelChoice, status: 202, gives: z.object({ started: z.boolean() }) },
  'DELETE /model/download': { summary: 'Stop the download', status: 204 },
  'DELETE /model/:variant': { summary: 'Delete a downloaded voice model', status: 204 },
  'GET /voices': { summary: 'All voices, grouped by where they come from', gives: z.array(z.object({ provider: any, ready: z.boolean(), voices: z.array(z.object({ id, name: z.string(), locale: z.string() }).loose()) })) },
  'GET /voices/sample': { summary: 'Hear a voice that runs on this computer', query: VoiceQuery, gives: WAV },
  'GET /settings': { summary: 'Reading settings', gives: any },
  'PATCH /settings': { summary: 'Change reading settings', body: SettingsChange, gives: any },
  'POST /providers': { summary: 'Connect an online voice service. Consent is required', body: NewProvider, status: 201, gives: any },
  'DELETE /providers/:id': { summary: 'Disconnect a service and delete its key', status: 204 },
  'PUT /assistant': { summary: 'Connect an AI service for questions about books, in the OpenAI chat format. Consent is required', body: NewAssistant, gives: any },
  'DELETE /assistant': { summary: 'Disconnect it and delete its key', status: 204 },
  'GET /documents': { summary: 'List the library', gives: z.array(Summary) },
  'POST /documents': { summary: 'Add a file. The request body is the file itself', query: z.object({ name: z.string().min(1).max(255).describe('File name, with its extension') }), upload: FILE, status: 201, gives: Added, also: { 200: 'It was already in the library' } },
  'POST /scans': { summary: 'Add a PDF made of pictures, by recognizing its text on this computer. It takes a while, so ask for its progress', query: z.object({ name: z.string().min(1).max(255) }), upload: FILE, status: 202, gives: Scan },
  'GET /scans/:id': { summary: 'How far that is. The document is there when the state is done', gives: Scan },
  'DELETE /scans/:id': { summary: 'Cancel it', status: 204 },
  'POST /documents/url': { summary: 'Add a web page', body: NewUrl, status: 201, gives: Added, also: { 200: 'It was already in the library' } },
  'POST /feeds/read': { summary: 'Read an RSS or Atom feed, or an OPDS book catalog', body: FeedAddress, gives: z.object({ title: z.string(), url: z.string(), next: z.string().nullable(), entries: z.array(z.object({ title: z.string(), author: z.string(), summary: z.string(), published: z.string().nullable(), url: z.string(), kind: z.enum(['page', 'book', 'catalog', 'other']) })) }) },
  'POST /documents/text': { summary: 'Add pasted text', body: NewText, status: 201, gives: Added, also: { 200: 'It was already in the library' } },
  'GET /documents/:id': { summary: 'The full text, with notes', gives: Book },
  'PATCH /documents/:id': { summary: 'Change the title, author, tags or folder', body: Details, gives: Summary },
  'DELETE /documents/:id': { summary: 'Delete a book with its notes and audio', status: 204 },
  'POST /documents/:id/reread': { summary: 'Read the original file again. The title, place and notes stay', gives: Added },
  'GET /documents/:id/cover': { summary: 'The cover picture', gives: 'image/*' },
  'PUT /documents/:id/cover': { summary: 'Set the cover to a JPEG, PNG or WebP picture', upload: 'image/*', status: 204 },
  'GET /documents/:id/assets/:name': { summary: 'A picture from the book', gives: 'image/*' },
  'GET /documents/:id/original': { summary: 'The file as it was added', gives: FILE },
  'PUT /documents/:id/position': { summary: 'Save the reading place', body: Position, status: 204 },
  'POST /documents/:id/annotations': { summary: 'Add a bookmark or highlight', body: NewAnnotation, status: 201, gives: Annotation },
  'PATCH /documents/:id/annotations/:annotation': { summary: 'Change a note', body: Note, status: 204 },
  'DELETE /documents/:id/annotations/:annotation': { summary: 'Delete a bookmark or highlight', status: 204 },
  'GET /documents/:id/sentences/:n/audio': { summary: 'Speech for one sentence, counted from zero', query: SpeechQuery, gives: WAV, also: { 204: 'The sentence has nothing to say' } },
  'POST /documents/:id/questions': { summary: 'Ask the connected AI service about a book. It is sent the question and the passages that fit it, never the whole book unless the book is that short', body: NewQuestion, gives: Answer },
  'POST /audio/speech': { summary: 'Speech for any text, sent as it is made. Nothing is added to the library', body: NewSpeech, gives: 'audio/mpeg' },
  'GET /search': { summary: 'Find words in the text of every book', query: SearchQuery, gives: Found },
  'DELETE /documents/:id/audio': { summary: 'Delete the saved audio of one book', status: 204 },
  'DELETE /audio': { summary: 'Delete all saved audio', status: 204 },
  'GET /exports': { summary: 'All audiobook exports and their progress', gives: z.array(Export.loose()) },
  'POST /documents/:id/exports': { summary: 'Start an audiobook', body: NewExport, status: 202, gives: z.object({ id }) },
  'POST /exports/:id/cancel': { summary: 'Stop an export', status: 204 },
  'POST /exports/:id/retry': { summary: 'Start a stopped export again. Finished sentences are kept', status: 204 },
  'DELETE /exports/:id': { summary: 'Delete an export and its file', status: 204 },
  'GET /exports/:id/file': { summary: 'The finished audiobook, or its sentence times', query: z.object({ part: z.literal('timings').optional() }), gives: FILE },
  'GET /sync': { summary: 'The connected account, or null', gives: SyncStatus },
  'PUT /sync': { summary: 'Connect a hosted account with its access key. Consent is required', body: NewSync, gives: SyncStatus },
  'PATCH /sync': { summary: 'Change whether whole books are included', body: SyncInclude, gives: SyncStatus },
  'POST /sync': { summary: 'Sync now, and wait for it', gives: SyncStatus },
  'DELETE /sync': { summary: 'Disconnect. Nothing is deleted on either side', status: 204 },
  'GET /backup': { summary: 'Download the library as one file', gives: 'application/zip' },
  'POST /restore': { summary: 'Add the books from a backup', upload: 'application/zip', gives: z.object({ added: z.number(), skipped: z.number() }) },
}

const schema = (s: z.ZodType, io: 'input' | 'output') => { const { $schema: _, ...rest } = z.toJSONSchema(s, { io }) as Record<string, unknown>; return rest }
export interface About { title: string; description: string; server: string; key: string; routes: Record<string, Route> }
const LOCAL: About = { title: 'Audre local API', description: 'Runs on your own computer. May change until version 1.0.', server: 'http://localhost:4747/api/v1', key: 'The password you set with AUDRE_PASSWORD. Not needed without one.', routes: ROUTES }
export function openapi(version: string, about: About = LOCAL): object {
  const paths: Record<string, Record<string, object>> = {}, problem = { description: 'What went wrong, in words a person can read', content: { 'application/json': { schema: schema(z.object({ error: z.object({ code: z.string(), message: z.string() }) }), 'output') } } }
  for (const [key, r] of Object.entries(about.routes)) {
    const [method, path] = key.split(' ') as [string, string], fields = r.query ? schema(r.query, 'input') as { properties: Record<string, object>; required?: string[] } : undefined
    const type = typeof r.gives === 'string' ? r.gives : 'application/json'
    ;(paths[path.replace(/:(\w+)/g, '{$1}')] ??= {})[method.toLowerCase()] = {
      operationId: `${method.toLowerCase()}${path.replace(/[/:.](\w)/g, (_, c: string) => c.toUpperCase())}`, summary: r.summary,
      parameters: [...[...path.matchAll(/:(\w+)/g)].map(m => ({ name: m[1], in: 'path', required: true, schema: { type: m[1] === 'n' ? 'integer' : 'string' } })), ...Object.entries(fields?.properties ?? {}).map(([name, s]) => ({ name, in: 'query', required: fields!.required?.includes(name) ?? false, schema: s }))],
      ...(r.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(r.body, 'input') } } } } : r.upload ? { requestBody: { required: true, content: { [r.upload]: { schema: { type: 'string', format: 'binary' } } } } } : {}),
      responses: { [r.status ?? 200]: { description: r.status === 204 ? 'Done' : 'OK', ...(r.gives ? { content: { [type]: { schema: typeof r.gives === 'string' ? { type: 'string', format: 'binary' } : schema(r.gives, 'output') } } } : {}) }, ...Object.fromEntries(Object.entries(r.also ?? {}).map(([code, description]) => [code, { description }])), default: problem },
    }
  }
  return { openapi: '3.1.0', info: { title: about.title, version, description: about.description, license: { name: 'AGPL-3.0-only', identifier: 'AGPL-3.0-only' } }, servers: [{ url: about.server }], security: [...(about === LOCAL ? [{}] : []), { password: [] }], components: { securitySchemes: { password: { type: 'http', scheme: 'bearer', description: about.key } } }, paths }
}
