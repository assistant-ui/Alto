# Alto

Alto is a desktop in your browser, for web apps that are files. An app is one file, a web bundle (`.wbn`), with its page and its backend inside. Send it to somebody and it opens in a sandbox, with nothing to install. What you make in an app is a file as well, with its own data, its own small server and its own list of people who can use it.

**[Open Alto](https://alto-os.com)**. If you’re asked, choose **Continue as guest**. You don’t need an account to try it.

Alto is a [developer preview](https://alto-os.com/docs/developer-preview): things will break and change, so start with a small project. An account is free for now, and signing in includes joining Alto’s Discord.

- **Try it.** [Make a board](https://alto-os.com/docs/first-board), then [sign in to keep it and share it](https://alto-os.com/docs/sign-in).
- **Make an app.** [Start in the browser](https://alto-os.com/docs/build-in-alto) or [build a Vite app from an empty folder](https://alto-os.com/docs/local-development). You don’t need this repository for either.
- **Embed an app.** [Put a counter on a website](https://alto-os.com/docs/embed-an-app) using React or plain JavaScript.
- **Read more.** [User guides](https://alto-os.com/docs) · [How apps and files fit together](https://alto-os.com/docs/web-apps-as-files) · [API reference](https://alto-os.com/docs/app-sdk)

**Your own server.** Signed out, boards in Canvas and Stickies are drafts in Alto’s cloud, deleted 24 hours after they were last open. Some other apps, such as Markdown, keep their files in your browser, and the rest need an account. Signed in, files are kept in Alto’s cloud, or on a server you run with [altod](packages/altod/README.md). An app without a backend, such as Code, keeps its files in your browser, signed in too. altod is for one person for now, [without sharing, live sockets or notifications](packages/altod/README.md#what-it-doesnt-do-yet).

**AI** is optional. It runs on [your own key from an AI provider](https://alto-os.com/docs/ai-and-voice#add-your-first-key), who bills you for it.

## Run Alto from this repository

You need Node.js 26 and pnpm. In a clone of this repository, run the following.

```sh
pnpm install
pnpm dev
```

Open [Alto](http://localhost:10031) or [the docs](http://localhost:10031/docs). To open apps, also run `pnpm sandbox` in a second terminal. It serves the sandbox on port 10032.

Signing in to a local Alto works for the team only for now. Signed out, you can add Canvas and Stickies from Explore. Their boards are drafts in your local cloud, deleted 24 hours after they were last open.

### Run one app

For an app under [`apps/`](apps), substitute its directory name.

```sh
pnpm app:stub draw    # Page and backend with a local stand-in for Alto
pnpm app dev clock    # Page alone
```

### Add an app to this repository

This is for the team, as the app is published under Alto’s name. To publish an app of your own, [use Alto itself](https://alto-os.com/docs/publish-an-app). Sign in with `node apps/mint/cli/mint.ts login`, then run `pnpm app:new <name>`. Mint creates and holds the app’s signing key. Once the app is on main, `pnpm app publish <name> --first` releases it.

### Work on the docs and packages

The [guides](apps/examples/gallery/docs) and [reference](apps/examples/gallery/api) feed the website and the Alto examples app. [How to edit and check the docs](apps/examples/README.md#edit-the-docs).

Workspace apps import [`@alto-os/sdk`](packages/sdk) and [`@alto-os/shell`](packages/shell) from source. Use `pnpm client:build` and `pnpm shell:build` for the compiled packages. The [npm workflow](.github/workflows/npm-publish.yml) publishes new 0.0.x patch versions from main. The [downloadable projects](apps/examples/gallery/published.ts) track published versions separately.

## Report a problem

[Open an issue](https://github.com/assistant-ui/alto/issues). For a security problem, follow [SECURITY.md](SECURITY.md) instead.
