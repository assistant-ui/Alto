import { readErrorReports, type ErrorReport } from "@assistant-ui/appos-host/server";

// The last reports, in this server's memory, so the example page can show what arrived. A real site logs them or
// files them in its error tracker.
const received: ErrorReport[] = [];

// Anyone can call this URL, not only the embed: readErrorReports checks the body and keeps only well-formed reports.
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const reports = readErrorReports(body);
  if (!reports) return new Response(null, { status: 400 });
  const { app } = body as { app?: unknown };
  for (const r of reports) console.error(`app error ${String(app)} ${r.code} x${r.count} ${r.route ?? ""}: ${r.message}`);
  received.unshift(...reports);
  received.splice(20);
  return new Response(null, { status: 202 });
}

export function GET() {
  return Response.json(received);
}
