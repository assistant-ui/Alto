import { CloudError, aiCall } from "./src.js";
// packages/appos-client/src/ai-sdk.ts
/**
* A language model the shell serves. The id is a hint: the shell's provider
* decides. Errors carry a stable `code` ("not-configured", "denied",
* "rate-limited", "unavailable", …).
*/
function apposModel(modelId = "default") {
	return {
		specificationVersion: "v4",
		provider: "appos",
		modelId,
		supportedUrls: {},
		async doGenerate(options) {
			const { stream } = await this.doStream(options);
			return collect(stream);
		},
		async doStream(options) {
			const { abortSignal, headers: _headers, includeRawChunks: _raw, ...call } = options;
			return { stream: aiCall(call, modelId === "default" ? void 0 : modelId, abortSignal) };
		}
	};
}
/** Collects stream parts into one generate result. */
async function collect(stream) {
	const content = [];
	const open = /* @__PURE__ */ new Map();
	let finish;
	let warnings = [];
	const reader = stream.getReader();
	for (let r = await reader.read(); !r.done; r = await reader.read()) {
		const p = r.value;
		if (p.type === "text-start" || p.type === "reasoning-start") {
			const part = {
				type: p.type === "text-start" ? "text" : "reasoning",
				text: ""
			};
			open.set(p.type + p.id, part);
			content.push(part);
		} else if (p.type === "text-delta" || p.type === "reasoning-delta") {
			const key = (p.type === "text-delta" ? "text-start" : "reasoning-start") + p.id;
			let part = open.get(key);
			if (!part) {
				part = {
					type: p.type === "text-delta" ? "text" : "reasoning",
					text: ""
				};
				open.set(key, part);
				content.push(part);
			}
			part.text += p.delta;
		} else if (p.type === "stream-start") warnings = p.warnings;
		else if (p.type === "finish") finish = p;
		else if (p.type === "error") throw p.error;
		else if (p.type === "tool-call" || p.type === "tool-result" || p.type === "file" || p.type === "source") content.push(p);
	}
	if (!finish) throw new CloudError("unavailable", "The model stream ended without finishing.");
	return {
		content,
		finishReason: finish.finishReason,
		usage: finish.usage,
		providerMetadata: finish.providerMetadata,
		warnings
	};
}
export { apposModel };
