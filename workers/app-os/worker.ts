// app-os.assistant-ui.workers.dev, where appOS's page lived Dec 2-11 (AUI-602): every request goes to the same path
// on appos.assistant-ui.workers.dev (AUI-853). A GET or HEAD gets 301; anything else gets 308, which keeps its method
// and body. Deployed by hand: `pnpm exec wrangler deploy -c workers/app-os/wrangler.jsonc`.
//
// The appOS CLI's release files are the exception: a CLI built Dec 2-11 updates from here and fetches them with
// redirect: "error" (packages/appos-cli/src/self-update.ts), so they are answered with appos's own bytes and status.
// The installed release then updates from appos. This goes once no CLI names app-os.
const TO = "https://appos.assistant-ui.workers.dev";
const CLI_RELEASE = new Set(["/appos-cli.json", "/appos-cli.tgz"]);

export default {
  async fetch(request: Request, env: { APPOS: { fetch(url: string, init?: RequestInit): Promise<Response> } }): Promise<Response> {
    const { pathname, search } = new URL(request.url);
    if (CLI_RELEASE.has(pathname) && (request.method === "GET" || request.method === "HEAD")) {
      const res = await env.APPOS.fetch(`${TO}${pathname}${search}`, { method: request.method, redirect: "manual" });
      const headers = new Headers();
      for (const name of ["content-type", "content-length", "cache-control", "etag", "last-modified"]) {
        const value = res.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(res.body, { status: res.status, headers });
    }
    const status = request.method === "GET" || request.method === "HEAD" ? 301 : 308;
    return new Response(null, { status, headers: { Location: `${TO}${pathname}${search}` } });
  },
};
