---
title: Browser audio reader that runs on your computer
heading: Audre in your browser
description: Run Audre on your computer and open it in a browser tab. The books, the voice and the audio stay on your machine.
group: product
---
## How it works

This is not a website that takes your files. You start Audre on your own computer, and it opens a page at an address only that computer can reach:

```
http://localhost:4747
```

The page shows your library and plays the audio. The work happens in the program behind it. Close the tab and nothing is lost.

## Using it from a phone or tablet

You can put Audre on a computer at home and reach it from other devices. The page adapts to small screens.

[[narrow:reader|The browser version in a narrow window. This is a web page, not a phone app.]]

If you reach it over an encrypted connection, you can add Audre to the phone's home screen, and save books on the phone to play without a connection. [How that works](/mobile)

Audre refuses to open itself to a network without a password of at least 12 characters. Anything beyond your home network also needs an encrypted connection. [The self-hosting guide](/self-hosted) covers both.

## What is different from the desktop app

| | Browser | Desktop app |
|---|---|---|
| Works on | Mac, Windows and Linux with Node.js 24, or Docker | Mac with Apple silicon |
| Starts | With one command | Like any other app |
| Reached from other devices | Yes, with a password | No |
| Features | All | All |

The unit tests pass on Mac, Windows and Linux. The browser tests, which use the real voice, run on Mac and Linux.

## A hosted version

A version that runs on our servers is being tested by invitation. It is not open yet. It will be a separate choice with its own terms, described on [the Cloud page](/cloud).

[[get]]
