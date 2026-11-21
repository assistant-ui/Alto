import { i as sanitizeAiOptions, n as plainAiError, r as plainPart, t as AiError } from "./chunks/ai-call.js";
// packages/appos-host/src/server.ts
/** A failed call as the embed reads it: { error: { code, message } }. */
function aiErrorResponse(status, code, message, headers) {
	const h = new Headers(headers);
	h.set("content-type", "application/json");
	h.set("cache-control", "no-store");
	return new Response(JSON.stringify({ error: {
		code,
		message
	} }), {
		status,
		headers: h
	});
}
/**
* Runs one AI call and streams it: NDJSON lines { part } …, then { done }
* or { error }. A body that isn't a valid call answers 400 (or 413).
*/
async function aiResponse(body, { model, signal, headers }) {
	const b = body;
	let options;
	try {
		options = sanitizeAiOptions(b?.options);
	} catch (e) {
		const err = plainAiError(e);
		return aiErrorResponse(err.code === "too-large" ? 413 : 400, err.code, err.message);
	}
	const hint = typeof b?.model === "string" ? b.model : void 0;
	const encoder = new TextEncoder();
	const line = (m) => encoder.encode(`${JSON.stringify(m)}\n`);
	const abort = new AbortController();
	signal?.addEventListener("abort", () => abort.abort(), { once: true });
	let reader;
	const stream = new ReadableStream({
		async pull(controller) {
			try {
				if (!reader) {
					const { stream: parts } = await (await model(hint)).doStream({
						...options,
						abortSignal: abort.signal
					});
					reader = parts.getReader();
				}
				for (;;) {
					const { done, value } = await reader.read();
					if (done) {
						controller.enqueue(line({ done: true }));
						controller.close();
						return;
					}
					const p = plainPart(value);
					if (p) {
						controller.enqueue(line({ part: p }));
						return;
					}
				}
			} catch (e) {
				controller.enqueue(line({ error: plainAiError(e) }));
				controller.close();
			}
		},
		cancel() {
			abort.abort();
			reader?.cancel().catch(() => {});
		}
	});
	const h = new Headers(headers);
	h.set("content-type", "application/x-ndjson; charset=utf-8");
	h.set("cache-control", "no-store");
	h.set("x-content-type-options", "nosniff");
	return new Response(stream, {
		status: 200,
		headers: h
	});
}
export { AiError, aiErrorResponse, aiResponse };
