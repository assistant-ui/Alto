// The cloud's JSON answers: never cached, never sniffed. A refusal is { error, message } (and any more fields).

export const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...NO_STORE, ...headers } });
}

export function fail(error: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return json({ error, message, ...extra }, status);
}
