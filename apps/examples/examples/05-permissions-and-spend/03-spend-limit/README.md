# Set an AI spend limit

Use a free echo service to see what happens when a request would exceed an app’s budget. [The site](host/src/host.tsx) sets `spendLimit` in US dollars per UTC day. The default is $5. Here it starts at one cent.

The site estimates a request before it begins. It reserves room for running calls and records an estimate from usage when they finish. This example uses `sessionStorage` for the current tab. The default store uses `localStorage`.

## Try it

1. Leave **$0.01** selected. Replace the prompt with **Postcards** and press **Ask**. A conservative estimate can trigger `over-limit` even on the first call. If a call fits, repeat until you see the limit.
2. Choose **$1** and retry. The echo should come through without a reload.
3. Switch back to **$0.01**. Changing the limit doesn’t erase today’s usage.

**none** passes `null`, which removes the browser limit. To block all spending, pass `0`. For paid models, [set a budget on the server](#/provide-ai/test-your-limits) as well.
