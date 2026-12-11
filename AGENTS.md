# Notes for coding agents

## PHILOSOPHY.md files

A PHILOSOPHY.md is Simon's approved intent for the code in its folder: what it's for, what it's not, and the tradeoffs. Read the nearest one before changing an area. Don't edit it; propose changes to Simon.

## Published packages' exports

Every name an entry of a published package's `exports` gives is public API: @assistant-ui/appos (packages/appos-client, the app side; its `publishConfig.exports` are what npm gets) and @assistant-ui/appos-host (packages/appos-host). Each package's public-exports.json lists the names Simon approved, and under `pending` the ones waiting on his decision, each with where he decides it. `node scripts/check-exports.mjs` fails on any other name, or a missing one, in test.yml; npm-publish.yml's `--publish` also fails while a name is pending; scripts/pre-push.sh runs test.yml's check on a push to main and refuses it when it fails. A helper only tests need lives in a module no entry re-exports (packages/appos-client/src/next/config.ts). A change to those files goes to Simon.

## Checking an app's page

To see an app's page live or screenshot it (Blueprints, Harvest), run `pnpm app:stub <app>`: it serves the page against the app's own LiveWorker in memory, with no appOS shell or cloud. scripts/app-stub.mjs says how to act as an agent under the page.

## Production logs

The cloud worker (`appos-cloud`) writes one JSON line per event to Workers Logs (`log()` in cloud/worker.ts: `{"src":"appos-cloud","event":…}`). App code's console output and exceptions come through its Tail as `app-log` and `app-exception`, with the app's did. Read them with `cf o11y telemetry query`, run in this repo: cloudflare.config.ts picks the assistant-ui account for it. That reads logs only, never anyone's files. Times are epoch milliseconds:

```sh
cf o11y telemetry query --body '{"queryId":"adhoc","view":"events","limit":20,
  "timeframe":{"from":<ms>,"to":<ms>},
  "parameters":{"filters":[
    {"key":"$workers.scriptName","operation":"eq","type":"string","value":"appos-cloud"},
    {"key":"$metadata.message","operation":"includes","type":"string","value":"exceeded CPU"}]}}'
```

- CPU-limit errors: the filter above. The AppRunner's line has the request's path in `$workers.event.request.path` (ids redacted), and the Tail's `app-exception` line has the app.
- `{"key":"event","operation":"eq","type":"string","value":"app-invocation"}` in place of the message filter: each app-code invocation that ran out of CPU or memory, threw, or used half its CPU limit (`LIMITS.cpuMs`) or more, with `app`, `outcome`, `cpuMs`, `wallMs` and `route`.
- Any other `log()` event works the same way: filter `event` on its name.
