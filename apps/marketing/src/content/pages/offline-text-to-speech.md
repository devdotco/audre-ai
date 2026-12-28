---
title: Offline text to speech, tested offline
heading: Text to speech without the internet
description: After one download, Audre reads and exports with no connection at all. We test it that way.
group: guide
---
## What offline means here

Plenty of apps say offline and mean that finished audio can be saved. With Audre, the voice itself is on your computer. You can add a new book on a plane and have it read to you, because no part of making speech needs a server.

You need a connection once, to get the voice. It is about 107 MB. After that Audre goes online only if you ask it to fetch a web page, or if you connect an online voice yourself.

## How we check

It is easy to claim this and get it wrong. One forgotten request to a font or a statistics service is enough.

So on a Mac, our browser tests start Audre with outgoing internet traffic blocked by the operating system. The tests add a book, listen, change voices and export. If any of that needed the internet, they would fail. A second check fails if the page asks for anything outside your own computer.

## Good reasons to want it

- **Privacy.** Text that never leaves cannot leak from someone else's server.
- **Travel.** Trains, planes and cabins.
- **Permanence.** The program and the voice are files you have. No one can change the price, retire the voice or close the service.
- **Rules at work.** Some documents may not be sent to an outside company.

## What it asks of your computer

About 750 MB of memory while reading, in our tests. An M4 Mac makes speech roughly nine times faster than you listen to it. Slower computers have less room to spare, and we have not yet measured them. [What works today](/status)

## Moving to a computer with no connection

Copy the program and the voice files across. The voice is kept in one folder, and Audre can be told where that is with the `AUDRE_MODEL_DIR` setting. Each file is checked against a known fingerprint when it is downloaded.

[[get]]
