---
title: Build on Audre
heading: Build on Audre
description: An API, a command line, an MCP server and a small client library. All of them run on your own computer.
group: dev
---
| | State | |
|---|---|---|
| Local HTTP API | Works. Not yet a stable promise | [Reference](/api) |
| Speech for any text | Works. Takes the same requests as OpenAI's speech service | [Example](/api#speech-for-any-text) |
| Command line | Works | [Reference](/cli) |
| MCP server | Works | [Reference](/mcp) |
| Client library for TypeScript | Works. Part of the source code, not on npm | [Example](/api#from-typescript) |
| Hosted API, with signed messages to your server | Built. Opens with [TLK.ai Books](/cloud) | [Differences](/api#on-tlk-ai-books) |

## How it is put together

Audre is written in TypeScript and runs directly on Node.js 24. It is split into small packages:

- `document-format` turns any source into the same list of chapters, blocks and sentences.
- `ingest` opens EPUB, PDF, Word, HTML, Markdown and text files, and web pages.
- `tts-contract` says what a voice has to be able to do.
- `kokoro` is the built-in voice, and `providers` holds the others.
- `library` stores books, notes and audio in SQLite and plain files.
- `client` calls the local API from your own program.
- `narration` makes speech in the right order and exports audiobooks.

The server, command line, browser interface and Mac app are built on top of these.

## Adding a voice

A voice is a small object that can report its details, list its voices, say if it is ready, and turn a sentence into samples. If your voice already has an OpenAI-style address, no code is needed. Connect it in Settings.

Each piece of audio is stored under a key made from the text, voice, speed and versions involved. Change any of them and new audio is made.

## Before you build

This is version 0.1.0, and the API may change between versions. If you run a changed Audre for other people over a network, the license asks you to offer them your source code.

[[get]]
