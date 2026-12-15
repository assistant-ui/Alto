# What is appOS

appOS is an operating system on top of web app bundles. It rethinks what software looks like when developers don't host it.

Today, shipping a web app means operating a service around it. Even a simple notes app, whiteboard or issue tracker ends up needing servers, multi-tenant databases, login flows, API keys, billing and uptime, all just to keep other people's data online.

Because the developer hosts the app, the developer holds the data. Every app becomes a data island and a walled garden. Users have no say in where their files live, which AI model runs on them, or how their agents reach them.

appOS splits the stack the other way around.

<!-- diagram:hosted-vs-appos -->

## An app is a file, not a server

An appOS app is a **Signed Web Bundle** (`.swbn`): static frontend code and optional backend code packed into one file and signed by the app's Decentralized Identifier (`did:web`, `did:key` or `did:plc`).

There is no install step. Open a `.swbn` by its URL, or a share link, and it runs on a sandboxed origin of its own for the page that opened it (`https://<hash of the DID, that page's origin and its salt, if it has one>.apps.auiusercontent.com`), so every site that runs it keeps its own copy, with its own data. The file can sit on any website, and the website doesn't need to be trusted: the sandbox checks the signature against the DID before it serves a single byte. Distributing an app is putting a file online.

## Files live on hosts you choose

An app is code; your data lives in **files**.

A file lives on a host you pick: appOS Cloud, a host you run yourself (like a Mac at home), or your device. On a host, each file is a **LiveWorker**: the app's backend running for that one file, with its own SQLite database. The app's code stays the same wherever the file runs. You can use one app across several hosts, share a file by link or with people by role, and delete your data without asking a vendor.

## Capabilities belong to the OS

Apps never ask for your API keys. Instead, they ask appOS for a **capability**, such as a language model, voice transcription or the microphone, by type, never by provider.

You set up your provider once in appOS, approve each app once, and set a daily spend limit per app. Apps that call AI never see your keys, only the results. A website can be an app's shell too: it [embeds the app](03-embed-an-app.md) and answers its calls with its own services.

## Built for people and their agents

A file in appOS Cloud has an address, like `https://<host>/<you>/notes/plan`. Agents reach the file there, not by scraping a page or pasting a token. A file can serve an **MCP server** from its LiveWorker at its address plus `/mcp`, which any MCP client signs in to with OAuth. The `appos` CLI attaches a coding agent to a file with `appos attach <address>`, after you approve the sign-in in appOS.

---

Without hosting, apps no longer have to be data islands or walled gardens. They can be simple screens over data people own. Every app still runs on its own; working with other apps is optional.
