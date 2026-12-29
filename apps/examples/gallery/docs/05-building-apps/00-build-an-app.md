# Build an app

Start with one screen and one thing you want to do on it. An Alto app can be as small as an HTML page. You can try it without an account and add a backend when you need to save or share data.

## Pick a starting point

| I want to… | Follow this guide | You’ll need |
| --- | --- | --- |
| Try an idea right now | [Make a tally in Alto](01-build-in-alto.md) | A browser on a computer |
| Describe my app and see it take shape | [Make an app with Chat](../03-ai-and-agents/04-make-an-app.md) | An account and AI set up |
| Have a coding agent write it | [Build with agents](04-build-with-agents.md) | A coding agent and a project folder |
| Use my own editor | [Build a reading-time calculator](../06-developer-tools/02-local-development.md) | Node.js, npm and the Alto CLI |
| Adapt a web project | [Start with Next.js](../06-developer-tools/04-nextjs-app.md) or [pack an existing site](../06-developer-tools/02-local-development.md#use-an-existing-project) | A build you can run locally |
| Change an app I already have | [Fork an installed app](03-fork-an-app.md) | A copy you can edit |
| Run an app inside my website | [Embed a counter](../03-embed-an-app.md) | Node.js and npm |
| Test an AI budget on my site | [Set a spend limit with a free echo model](#/spend-limit) | Node.js and npm |
| Let people edit the same file | [Save a shared counter](../07-app-development/03-live-files.md) | Node.js, npm, the Alto CLI and an account with a file host |

**Which counter?** The embedded counter starts over when you reload. The shared counter keeps the total for everyone on that file. Choose **Download project** in either guide for the source.

## What you’re building

A **bundle** (`.wbn`) holds the files that run. You can open a build in Alto, give someone a signed copy or serve it from your own website. Keep the project you built it from. Recovering the original source from a bundle can be difficult.

Use ordinary HTML, CSS and JavaScript for the page. The [manifest](../07-app-development/01-manifest.md) describes the app to Alto. Use [`@alto-os/sdk`](../07-app-development/02-sdk.md) inside the app to open files and ask for permissions. The separate [`@alto-os/shell`](../08-embedding/01-embed-options.md) package is for a website displaying an app.

## When someone needs to save

Decide what **one file** represents. In a guest counter, it could be one event. Two people at the same event should count together. [Try two doors at one event](../02-web-apps-as-files.md#two-doors-one-file) to see what changes when you share a file.

1. [Save a shared counter](../07-app-development/03-live-files.md) with a database for each event. Give a viewer access and check that only editors can change the count.
2. [Sync both screens](../07-app-development/04-statewire.md) when someone arrives.
3. [Add tools](../07-app-development/07-mcp.md) so a connected agent can report the count or record a guest with the same rules.

A page’s local storage is a cache. It can disappear. Use [a file backend](../07-app-development/06-backends.md) for work people expect to keep.

## Get it to someone else

- **I built in Alto.** [Send a copy directly](../02-apps-and-files/06-send-an-app.md) or [publish a page](02-publish-an-app.md) for everyone.
- **I built in a project folder.** [Sign the app](../06-developer-tools/03-distribute.md) and send the bundle or host an update feed.
- **I want to work on the same event.** [Share the file](../02-apps-and-files/03-sharing.md). Sending the app alone gives the other person an empty counter.

If you’ll start in Alto and release with the CLI, [move the draft before sending anyone a copy](../06-developer-tools/02-local-development.md#start-from-an-alto-draft). The browser and CLI versions install as separate apps.

Before sharing a build, [test a fresh copy](../06-developer-tools/05-debug-an-app.md). Test the first open, a declined permission and reopening a file after an update.
