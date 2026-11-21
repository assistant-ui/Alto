// packages/appos-host/src/ai-call.ts
/** Call options an app may set. Headers and signals stay the shell's. */
var AI_OPTION_KEYS = [
	"prompt",
	"maxOutputTokens",
	"temperature",
	"stopSequences",
	"topP",
	"topK",
	"presencePenalty",
	"frequencyPenalty",
	"responseFormat",
	"seed",
	"tools",
	"toolChoice",
	"reasoning",
	"providerOptions"
];
var AiError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.name = "AiError";
		this.code = code;
	}
};
/**
* The options a shell passes on to its model: only AI_OPTION_KEYS, and no
* Anthropic options that change where requests go or what they cost beyond
* the prompt (container, mcpServers). Throws AiError ("bad-request",
* "too-large").
*/
function sanitizeAiOptions(options) {
	if (!options || typeof options !== "object") throw new AiError("bad-request", "ai needs call options.");
	const o = options;
	if (!Array.isArray(o.prompt)) throw new AiError("bad-request", "ai needs a prompt.");
	if (JSON.stringify(o).length > 4194304) throw new AiError("too-large", "The AI request is over 4 MB.");
	const out = {};
	for (const k of AI_OPTION_KEYS) if (o[k] !== void 0) out[k] = o[k];
	const provider = out.providerOptions;
	if (provider?.anthropic) {
		const { container: _c, mcpServers: _m, ...rest } = provider.anthropic;
		out.providerOptions = {
			...provider,
			anthropic: rest
		};
	}
	return out;
}
/** Any error as { code, message }: its own string code (an AiError, or one off the wire), else "provider". */
function plainAiError(e) {
	const err = e;
	if (typeof err?.code === "string" && typeof err.message === "string") return {
		code: err.code,
		message: err.message.slice(0, 2e3)
	};
	return {
		code: "provider",
		message: String(err?.message ?? e).slice(0, 2e3)
	};
}
/** A part as plain data: no raw chunks, errors as { code, message }. */
function plainPart(part) {
	if (part.type === "raw") return void 0;
	if (part.type === "error") return {
		type: "error",
		error: plainAiError(part.error)
	};
	return part;
}
export { sanitizeAiOptions as i, plainAiError as n, plainPart as r, AiError as t };
