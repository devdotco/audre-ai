---
title: Website to audio: listen to articles
heading: Listen to a web page
description: Paste an address and Audre fetches the article, drops the menus and ads around it, and reads it to you.
group: guide
---
## How it works

1. Choose **Add** and paste the address.
2. Audre downloads the page, finds the article and keeps its headings, lists and links.
3. It goes into your library like any other book, so you can listen later without a connection.

This is one of the few times Audre uses the internet. It contacts the website you named, once, and nobody else.

## What it leaves behind

Menus, related stories, cookie banners and footers are not part of the article, so they are not read. Audre uses the same open-source method as the reader view in Firefox. It gets most news and blog pages right. A home page or a list of links has no single article in it, and Audre will tell you it found none.

## When a page does not work

- **Pages behind a login or a paywall.** Audre sees only what a visitor without an account sees. It does not get around paywalls.
- **Pages built entirely by scripts.** Some sites send an empty page and fill it in later. Audre does not run scripts, for safety. Copy the text and use **Paste text** instead.
- **Addresses on your own network.** Audre refuses these on purpose, so that a link cannot be used to reach your router or another private machine.

You can also save a page from your browser as HTML and add the file.

## Building a listening list

Add a few long articles in the morning, export them as MP3 and take them on a walk. From the command line you can add several at once:

```
pnpm audre add https://example.com/one https://example.com/two
```

You can also follow a site. Choose **Add**, then **Feeds and book catalogs**, and give the site's address or its RSS or Atom feed. Audre looks for new articles when you open the list, not by itself. The same page opens book catalogs in the OPDS format.

## A word on rights

Saving an article to listen to yourself is much like printing it. Publishing the audio is not. Ask the author or publisher first. [More about copyright](/copyright)

[[get]]
