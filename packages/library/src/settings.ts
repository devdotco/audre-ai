// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

export const RemoteProvider = z.object({
  id: z.string().regex(/^custom-[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(60),
  baseUrl: z.url({ protocol: /^https?$/ }).max(500),
  model: z.string().trim().min(1).max(100),
  voices: z.array(z.string().trim().min(1).max(100)).min(1).max(100),
  usdPerMillionCharacters: z.number().min(0).max(10_000).optional(),
  /** Stops spending when a calendar month reaches this many characters. */
  monthlyCharacterLimit: z.number().int().min(1).max(1e9).default(500_000),
  /** Set only by the person agreeing that text will leave this device. */
  consentedAt: z.iso.datetime(),
})
export type RemoteProvider = z.infer<typeof RemoteProvider>

/** An AI service that answers questions about a book. One at a time, and only when asked. */
export const Assistant = z.object({
  name: z.string().trim().min(1).max(60),
  baseUrl: z.url({ protocol: /^https?$/ }).max(500),
  model: z.string().trim().min(1).max(100),
  /** Stops when this many characters were sent in a calendar month. */
  monthlyCharacterLimit: z.number().int().min(1).max(1e9).default(2_000_000),
  consentedAt: z.iso.datetime(),
})
export type Assistant = z.infer<typeof Assistant>
/** The name its key and use are kept under. Voice services begin with `custom-`, so they never meet. */
export const ASSISTANT = 'assistant'

export const Settings = z.object({
  provider: z.string().max(60).default('kokoro-local'),
  voice: z.string().max(100).default('af_heart'),
  generationRate: z.number().min(0.5).max(2).default(1),
  modelVariant: z.enum(['standard', 'high']).default('standard'),
  skipCitations: z.boolean().default(true),
  skipUrls: z.boolean().default(true),
  /** The list of works at the end of a paper or chapter. */
  skipReferences: z.boolean().default(true),
  /** Footnotes, endnotes and notes in the margin. */
  skipNotes: z.boolean().default(true),
  /** Formulas on lines of their own, and the loose text of charts and tables in a PDF. */
  skipFormulas: z.boolean().default(true),
  readTables: z.boolean().default(false),
  readCode: z.boolean().default(false),
  pronunciations: z.array(z.object({ from: z.string().trim().min(1).max(80), to: z.string().trim().min(1).max(160) })).max(500).default([]),
  audioCacheMegabytes: z.number().int().min(100).max(1_000_000).default(4000),
  remoteProviders: z.array(RemoteProvider).max(10).default([]),
  assistant: Assistant.nullable().default(null),
  /** Websites and book catalogs the person follows. Read only when they open one. */
  feeds: z.array(z.object({ url: z.url({ protocol: /^https?$/ }).max(2000), title: z.string().trim().min(1).max(200) })).max(200).default([]),
  /** What to play after this book, by document number. */
  queue: z.array(z.string().max(60)).max(100).default([]),
  /** Off until the person connects an account. `places` never reveals a book the account does not already have. */
  sync: z.object({ url: z.url({ protocol: /^https?$/ }).max(500), include: z.enum(['places', 'books']), consentedAt: z.iso.datetime() }).nullable().default(null),
})
export type Settings = z.infer<typeof Settings>
