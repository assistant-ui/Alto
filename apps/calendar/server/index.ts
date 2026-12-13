// Calendar's server (appos.server): the page's /api/events and /api/event, answered by Google Calendar Connector's
// actions. The call goes from this server to appOS (POST https://services.appos.invalid/<DID>/<action>), which knows
// this app and the person it serves, checks the connector's signed list of apps that may call it, and hands the call
// to the person's own home file of the connector (workers/dashboard/src/lib/services.ts). Nothing here sees a token.
import { CONNECTOR } from "../connector";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** One action of the connector's, answered as it came: its events, or its refusal ({ error, message }). */
async function action(name: string, args: Record<string, unknown>): Promise<Response> {
  const res = await fetch(`https://services.appos.invalid/${encodeURIComponent(CONNECTOR)}/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => ({ error: "bad-answer", message: `The connector answered ${res.status}.` }));
  return json(body, res.status);
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const q = url.searchParams;
    if (url.pathname === "/api/events" && request.method === "GET") {
      return action("listEvents", { timeMin: q.get("from") ?? undefined, timeMax: q.get("to") ?? undefined, maxResults: 250 });
    }
    if (url.pathname === "/api/event" && request.method === "GET") {
      return action("getEvent", { eventId: q.get("id") ?? "" });
    }
    return json({ error: "not-found", message: "Not found" }, 404);
  },
};
