// SPDX-License-Identifier: AGPL-3.0-only
import { NAME, named, TLK } from './brand.ts'
import type { AudreDocument } from '../../../packages/document-format/src/types.ts'
import type { Annotation, DocumentSummary, ExportStatus, Settings } from '../../../packages/library/src/index.ts'
import type { ProviderInfo, VoiceInfo } from '../../../packages/tts-contract/src/index.ts'

export type { Annotation, AudreDocument, DocumentSummary, Settings }
export interface Status {
  /** Set when Audre is a hosted service, and not a program on this computer. */
  hosted?: { hoursUsed: number; hours: number; admin?: boolean; account?: string; services?: boolean }
  /** Sent to the AI service for questions this month. */
  assistantCharacters?: number
  version: string; source: string; ffmpeg: boolean; keychain: boolean; audio: { files: number; bytes: number }
  model: { selected: string; ready: boolean; installing?: { variant: string; done: number; total: number }; error?: string; variants: { id: 'standard' | 'high'; label: string; installed: boolean }[] }
  providers: (ProviderInfo & { ready: boolean; detail?: string; charactersThisMonth?: number })[]
}
export interface VoiceGroup { provider: ProviderInfo; ready: boolean; detail?: string; voices: VoiceInfo[] }
export interface ExportInfo { id: string; documentId: string; status: ExportStatus; done: number; total: number; file: string | null; error: string | null; format: string; createdAt: string }
export interface Imported { unread?: number; document: DocumentSummary; existing: boolean; updated?: boolean; warnings: string[] }

export interface Scan { id: string; state: 'reading' | 'done' | 'failed'; done: number; total: number; document?: DocumentSummary; warnings?: string[]; error?: string }
export class ApiError extends Error { readonly status: number; readonly code: string; constructor(status: number, code: string, message: string) { super(named(message)); this.status = status; this.code = code } }

export async function request(path: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try { response = await fetch(`/api/v1${path}`, init) }
  catch (error) { if (init?.signal?.aborted) throw error; throw new ApiError(0, 'offline', `${NAME} could not be reached. ${TLK ? 'Check' : 'Check that it is running and'} that you are connected, then try again.`) }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code: string; message: string } } | null
    if (response.status === 401 && body?.error?.code === 'sign_in') window.dispatchEvent(new Event('audre:signin'))
    throw new ApiError(response.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Something went wrong.')
  }
  return response
}
const json = async <T>(path: string, init?: RequestInit): Promise<T> => { const r = await request(path, init); return (r.status === 204 ? undefined : await r.json()) as T }
const send = <T = void>(method: string, path: string, body?: unknown) => json<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })

export const api = {
  get: json, post: <T = void>(p: string, b?: unknown) => send<T>('POST', p, b), patch: <T = void>(p: string, b: unknown) => send<T>('PATCH', p, b),
  put: <T = void>(p: string, b: unknown) => send<T>('PUT', p, b), delete: (p: string) => send('DELETE', p), remove: (p: string, b: unknown) => send('DELETE', p, b),
  scan: (file: File) => json<Scan>(`/scans?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }),
  upload: (file: File) => json<Imported>(`/documents?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }),
}
export const message = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong.'
