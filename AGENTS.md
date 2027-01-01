- Alto is an OS on top of web app bundles. It rethinks what software looks like when developers don't host it.
- Without hosting, apps no longer have to be data islands or walled gardens. They can be simple screens over data people own.
- Every app still runs on its own; working with other apps is optional.
- An app's frame storage (cookies, localStorage, IndexedDB) is an ephemeral cache: Safari wipes it at every quit. Real data goes in files or the app's backend.

## How we build
- Minimalism: Less is more correct.
- Agent maintained: People give you direction, but will not supervise the implementation.
- Ship to main as soon as you believe it works. No tests in the repo. Review and production telemetry find what is wrong, as GitHub issues, and agents fix it forward.
- A breaking change moves its callers in the same change.
- One-way doors (a public API many people already use, data people own, npm releases other than 0.0.x patches) wait for a person. Everything else ships; a new API ships first as highly experimental and is corrected afterwards.
- If the person you work for is a code owner of everything you changed (`.github/CODEOWNERS`), push to main with `pnpm land`. Otherwise open a PR.

## Notes for coding agents

- AGENTS.md files are overrides of a coding agent's defaults. If a line is already a default, it doesn't belong there.
- People own the AGENTS.md files. Agents own everything else, and may change it.
- Design anywhere, the shell included, uses the kit (`packages/ui/src/kit`, shown by `pnpm app:stub kit`; `.claude/skills/alto-app/design.md` says how): its components and its motion (IconSwap, Fold, shimmer) before anything new is drawn.
- To see or screenshot an app's page, run `pnpm app:stub <app>`. scripts/app-stub.mjs says how to act as an agent under the page.
