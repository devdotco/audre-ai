---
title: OpenReader alternative: Audre compared
heading: Audre and OpenReader
description: Two separate projects use the name OpenReader. Both are open source and further along than Audre in several ways. Here is how they differ.
group: cloud
---
## Two projects, one name

**OpenReader at [openreader.io](https://openreader.io/)** is a local-first reader for PDFs, EPUBs, articles, RSS feeds and OPDS catalogs. Its site lists Mac, Windows, Linux and web versions.

**OpenReader by [richardr1126](https://github.com/richardr1126/openreader)** is a reader for EPUB, PDF, text, Markdown and Word files. You can host it yourself or use its desktop app. It was once called OpenReader-WebUI, and is a different program.

Audre is not connected with either.

## Side by side

Taken from each project's own site or README on December 28, 2026.

| | Audre | openreader.io | richardr1126/openreader |
|---|---|---|---|
| Voice on your computer | Kokoro, and your Mac's voices | Kokoro, system voices and several larger models | Kokoro, or servers you run |
| Online voices | Any OpenAI-style service, with your key | Not mentioned | Several, including OpenAI and Replicate |
| Marks as it reads | The sentence | The word | The word |
| Audiobook export | M4B, MP3, M4A, Opus, WAV | Not mentioned on its home page | M4B and MP3 |
| RSS and OPDS | No | Yes | Not mentioned |
| MCP server | Yes, on your computer | Not mentioned | Yes |
| API | On your computer | Not mentioned | Yes |
| Installer today | No | Yes | Yes, signed for Mac |
| License | AGPL-3.0 | Open source, by its own description | MIT |

"Not mentioned" means we did not find it on the page we read. It does not mean the feature is missing.

## Where they are ahead

Both can be installed today, and Audre cannot. Both mark single words as they are spoken. openreader.io offers more kinds of local voices and follows feeds. The richardr1126 project handles several languages, and has an API and an MCP server.

If you need any of those, use them. They are good projects.

## Where Audre differs

- **It tells you what it skipped.** Audre reports pages without text, and how many headers and page numbers it left out.
- **It treats online voices as a serious step.** You agree before any text is sent, a monthly limit is set aside before each request, and an audiobook export will not pay twice for the same sentence.
- **Its claims come with tests.** The offline promise is checked with the internet blocked. [What has been tested](/status)
- **Its license requires sharing back.** Anyone who runs a changed Audre as a service must offer the changes to its users.

These are choices, not proof that Audre is better. Try more than one if you can.

[[get]]
