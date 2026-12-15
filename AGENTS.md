- appOS is an OS on top of web app bundles. It rethinks what software looks like when developers don't host it.
- Without hosting, apps no longer have to be data islands or walled gardens. They can be simple screens over data people own.
- Every app still runs on its own; working with other apps is optional.

## How we build

- Less is more correct; systems naturally accumulate unless there is pressure to cut.
- Agents check correctness better than people can. People check that it's what they meant.
- Push to main with `pnpm land`, not git push: it rebases onto main and pushes again when main moved (scripts/land.mjs). No typecheck at land or push (Simon, Dec 12): a build error is caught when the release builds; `pnpm typecheck` is there to run by hand. A code-review bot runs on main and opens GitHub issues; fix them forward.
- One-way doors (public API, data people own, npm releases other than 0.0.x patches) wait for a person. Everything else ships.
- No tests in the repo. We test in prod: an automation watches production data and triggers an agent to fix forward when something goes wrong.

## Notes for coding agents

- AGENTS.md files are overrides of a coding agent's defaults. If a line is already a default, it doesn't belong there.
- People own the AGENTS.md files. Agents own everything else, and may change it.
- To see or screenshot an app's page, run `pnpm app:stub <app>`. scripts/app-stub.mjs says how to act as an agent under the page.
