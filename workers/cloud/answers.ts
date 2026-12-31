// The cloud's JSON answers: never cached, never sniffed. A refusal is { error, message } (and any more fields).
import type { DraftAnswer } from "../../packages/protocol/src/guest-calls";

export const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...NO_STORE, ...headers } });
}

export function fail(error: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return json({ error, message, ...extra }, status);
}

/** A draft made without an account doesn't take a call: one of the answers its page and Alto read (DraftAnswer). */
export const draftFail = (error: DraftAnswer, message: string, status: number, extra?: Record<string, unknown>): Response => fail(error, message, status, extra);
