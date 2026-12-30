---
title: How Audre handles your files
heading: How Audre handles your files
description: What stays on your computer, what can leave it, how books are opened safely, and what is not protected yet.
group: cloud
---
## What stays, and what can leave

Your books, notes, places and audio are kept in one folder on your computer. The app has no server of ours that receives them. If you save a book for offline listening in a phone's browser, that browser keeps a copy until you remove it.

Three things use the internet, and you start each one:

1. **Getting the voice.** Audre downloads it from Hugging Face, and checks each file's size and SHA-256 fingerprint before using it.
2. **Fetching something you ask for.** Audre contacts the address of the web page, feed or free book.
3. **Using a service you connect.** An online voice gets the sentences you listen to. An AI service gets your question and passages from the book. A server you sync with gets the books you choose to share, with your places and notes.

## How a book is opened

A book is a file from a stranger, so Audre treats it with care.

- Archives are checked for unreasonable sizes before they are unpacked.
- Files are read in a separate worker with a limit on memory and time.
- Books become plain text and pictures. Scripts and styling inside them never reach the page.
- Web pages are fetched without running their scripts, and addresses on private networks are refused.

## When Audre is on a network

- It answers only to its own computer until you say otherwise.
- It will not start on a network without a password of 12 characters or more.
- It refuses requests that other websites try to make through your browser.
- Ten wrong passwords cause a pause of one minute.

## If you connect an online voice

The Mac app encrypts your key with the system keychain. Everywhere else it is in a file only your user account can read. Audre never shows it again. Each request is counted against your monthly limit before it is sent.

## What is not protected

- **The library is not encrypted.** Someone who can use your account on the computer can read it. Turn on disk encryption.
- **Without the desktop app, keys are not in a system keychain.** They are in a private file.
- **The desktop app opens files under limits, not in a full sandbox.** The browser version and the server use a separate process that cannot read your other files.
- **There is no virus scan.** Audre keeps the original file as it came.
- **Nobody outside the project has reviewed the security yet.**

## Reporting a problem

Please report security problems privately. Use [private vulnerability reporting on GitHub](https://github.com/devdotco/audre-ai/security/advisories/new). Include what you did, what happened and which version you used. Only the newest version gets fixes.
