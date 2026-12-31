---
title: Documentation
heading: Using Audre
description: From installing it to backing it up. Each section takes a minute or two.
group: docs
---
## Install and open it

[Get Audre](/download) lists the ways to run it today. When it opens for the first time, it offers to download the voice, about 107 MB. You can add and read books before that finishes, but not hear them.

## Add something to read

Drop files anywhere on the library, or choose **Add** to pick files, enter a web address or paste text. Audre opens EPUB, PDF, `.docx`, Markdown, HTML and plain text, up to 250 MB.

If you add the same file twice, Audre opens the one you have.

There is a guide for each kind: [EPUB](/epub-to-audio), [PDF](/pdf-to-audio), [Word](/word-to-audio) and [web pages](/website-to-audio).

## Listen

| Key | What it does |
|---|---|
| Space or K | Play or pause |
| Left and right arrows | Previous or next sentence |
| J and L | Back 15 seconds, ahead 30 seconds |
| B | Bookmark |
| H | Highlight |
| / | Search |
| C | Contents |

The speed control changes playback at once. **Speaking pace when audio is made**, in Settings, changes how the voice itself speaks, and makes new audio.

## Fix how it sounds

Open Settings and find **Pronunciation**. Enter the word as it is written, then the way it should sound: "Siobhan" and "Shivawn". Audre makes new audio only for the sentences that contain it.

In **What to read aloud** you can turn footnotes and side notes, formulas, citations, lists of references, web addresses, tables and code on or off. They are all skipped unless you turn them on. The text stays on the page, so you can read them by eye.

## Make an audiobook

Open a book and choose **Export audio**. [The audiobook guide](/audiobook-maker) explains the formats. For M4B or MP3, install FFmpeg:

- **Mac:** `brew install ffmpeg`
- **Debian or Ubuntu:** `apt install ffmpeg`
- **Windows:** `winget install ffmpeg`

Then restart Audre.

## Back up and move

**Back up library** in Settings makes one file with your books, notes and places. On another computer, choose **Restore a backup**. Restoring adds books and never replaces any.

## Free up space

Audio is kept so that it need not be made again. Settings shows how much there is, lets you set a limit, and can delete it all. Your books and notes are not affected.

## When something goes wrong

**"This PDF has no text in it."** It is a scan. Choose **Read the pictures**, and Audre recognizes the text on your computer. From the command line, use `audre add --scans`.

**M4B is grayed out.** Audre has not found FFmpeg. Install it and restart.

**"This book is protected by DRM."** Audre cannot open that book. Look for an edition without DRM.

**The voice will not download.** Check your connection and that there is about 200 MB free. A download that was interrupted can be started again.

**Audre says it is already open.** The desktop app and the browser version cannot use one library at the same time. Close one.

## More

- [Run it on a server](/self-hosted)
- [Use the command line](/cli)
- [Use the API](/api)
