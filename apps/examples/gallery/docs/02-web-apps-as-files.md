# Web apps as files

When you use a web app today, you don't run it. Someone else's computer does. You get a window into that computer, and it shows you your data for as long as the company behind it keeps it running.

Desktop apps used to work differently. An app was a file. You downloaded it, it ran on your computer, and your documents were files next to it. If the company went away, the app kept working, and your documents were still yours.

appOS brings that model to web apps.

## How web apps became services

The web gave us what desktop apps never had. Open a link and the app runs, on any device, at once. And it runs safely: a website can't read your files or take over your computer. That is why you open a link from a stranger without a second thought, but not an `.exe`.

But the web expects an app's other half to live on a server. Anything that syncs between your devices, or that two people use together, needs a backend. A backend needs someone to run it: servers, databases, accounts, backups, security patches, uptime. People can't do that for every app they use, so the developer does it for them and charges every month.

So web apps became services. The developer runs the app, holds the data, and decides what happens to both. If the price goes up, you pay. If the product gets worse, you live with it. If the company shuts down, the app is gone, and your data may go with it.

## An app is a file

In appOS, a web app is one file: a signed web bundle (`.swbn`). It holds the app's pages and, if the app has one, its backend.

You can put the file on any website, send it to a friend, or keep a copy. Wherever it comes from, it is checked the same way: by its signature, not by where it was downloaded. The developer's key decides what the app is. The app itself needs no server: only your files need a host, and you pick it.

## Your data is files too

An app that needs a backend doesn't get a server of its own. Each file gets one. When you make a board or a repository, appOS starts a small backend for that file alone, with its own database, on a host you choose.

That host can be appOS Cloud or a computer you own, and some apps keep files on your device. It's like a Word document: you can keep it on your laptop or put it on a shared drive, and Word works the same either way. The host runs the app's code for your file. It doesn't own the app, and it doesn't own the file.

A backend for one file is small. It serves a handful of people, not millions. That makes it cheap to run, and simple enough that anyone can host it.

## As safe as opening a website

Running someone else's code used to mean trusting them. Executable files spread more malware than anything else in history.

appOS keeps the web's answer. Every app runs in the browser's sandbox, on an origin of its own, so it can't read another app's data or the shell's. Its backend runs in a sandbox on the host. An app gets your AI provider, your microphone or your files only when you say so, and never sees a key.

## What changes

- **Apps can outlive their developers.** If the company behind an app stops, you can fork it and keep using it.
- **You share an app like a document.** Send the file or a link, and it runs.
- **You can change it.** A bundle is the web's own HTML, CSS and JavaScript. You or your agent can edit it and run your own copy.
- **Your data stays yours.** It sits on a host you picked. Delete it without asking anyone.

## What it isn't

appOS is not local-first. A file lives in one place, like a document on a shared drive, and everyone who opens it talks to that one copy. There are no replicas to keep in sync.

It is not a new platform you have to trust either. It builds on the web: web bundles, origins, service workers, OAuth. Anyone can build an appOS shell or host by following the same standards.

---

Installing an app should be as easy as downloading a file, as safe as opening a website, open to anyone, and work on every device. The web almost got there. appOS adds the rest: apps that are files you can keep.
