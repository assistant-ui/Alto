# Spend limit

An embedded app gets a daily AI spend limit, as in appOS, and the host sets it: `spendLimit` in US dollars per UTC day (`5` when left out, `null` for none). It can change while the app runs.

- The page meters each finished call: its token usage times the model's list price. [The stand-in model](host/src/echo-model.ts) reports usage like a real one; its id isn't in the price table, so it is priced like the dearest model. At $0.01 a few questions use it up, and the next call fails with `over-limit`.
- What the app spent is kept per visitor, in `localStorage` by default. `spendStore` keeps it elsewhere; this host keeps it for the tab.
- The limit stops a runaway app, not an attacker: budget your AI endpoint on the server too.
- The app is [a copy of the one from "AI in an app"](app/main.tsx), unchanged.
