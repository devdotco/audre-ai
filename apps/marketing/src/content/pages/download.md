---
title: Get Audre
heading: Get Audre
description: Audre is in early development. This page says exactly what you can and cannot get today.
group: product
---
[[get]]

## Downloads

| | State |
|---|---|
| Mac app, Apple silicon | Works. Waiting for Apple signing before we publish it |
| Windows app | Builds and passes an automatic test. No download yet |
| Linux app | Builds and passes an automatic test. No download yet |
| Docker | Works on x64 and ARM servers. Not tried on a Raspberry Pi |
| From source | Works on Mac, Windows and Linux with Node.js 24 or later |
| iPhone and Android | [Not started](/mobile) |

When there is a download, it will be here, with a checksum so you can verify it. If you find an "Audre installer" anywhere else, it is not ours.

## Running it from source

You need [Git](https://git-scm.com) and [Node.js 24](https://nodejs.org) or later.

```
git clone https://github.com/devdotco/audre-ai
cd audre-ai
npx pnpm install
npx pnpm build
npx pnpm start
```

The first command may ask to install pnpm. Say yes. Then open `http://localhost:4747`. Audre offers to download the voice the first time, about 107 MB.

To export M4B or MP3 audiobooks, also install [FFmpeg](https://ffmpeg.org). Without it you can still export WAV.

## Before you rely on it

Audre is version 0.1.0. Back up your library from Settings now and then, and before each update. [What works today](/status) lists what has been tested and what has not.
