#!/usr/bin/env node
// pnpm land: puts this worktree's commits on main. Run it from a builder's worktree, with everything committed.
// pnpm land --run <agent id> gives each landed commit a `Run: <id>` trailer. How a land goes is packages/appos-land
// (the Board lands with it too). appOS's land checks nothing: no typecheck (Simon, Dec 12), since a build error is
// caught when the release builds (the app release job, the deploy runner). The pre-push hook (scripts/pre-push.sh)
// still runs its export and Board CLI checks. `pnpm typecheck` is there to run by hand.
import { land } from "../packages/appos-land/land.mjs";

await land({ name: "appOS" });
