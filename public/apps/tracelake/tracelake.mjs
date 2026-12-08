#!/usr/bin/env node
import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
// packages/atif/src/atif.ts
/** The draft this package follows: RFC 0004 at this commit of its pull request (Dec 5, 2026), the one atif-ui's types
* follow. A sync of atif-ui that moves the draft fails tests/unit/tracelake.test.ts until this moves with it. */
var RFC = {
	rfc: "0004",
	url: "https://github.com/harbor-framework/harbor/pull/4134",
	revision: "67d6cacab343b5c376222409a9466fa01ed6cf53"
};
/** The extension namespace this package writes its own fields under (where a step came from in the raw file). */
var NAMESPACE = "com.assistant-ui.tracelake";
/** What every converter's document says about itself: the draft revision it follows and the converter that wrote it. */
function documentMeta(converter) {
	return {
		schema_version: "ATIF-v2.0",
		document_type: "trajectories",
		extensions: { [NAMESPACE]: {
			converter,
			atif_rfc: { ...RFC }
		} }
	};
}
/**
* Phase 3 of the draft's consolidation for one trajectory whose steps are final: step ids 1..N, start and end time,
* step count, the rollup of the steps' metrics, and a status from the last step when none was set.
*/
function finish(t, reported) {
	t.steps.forEach((s, i) => s.step_id = i + 1);
	const sorted = t.steps.flatMap((s) => [
		s.start_time,
		s.end_time,
		...(s.actions ?? []).flatMap((a) => [a.start_time, a.end_time])
	]).filter((x) => !!x).map((x) => [Date.parse(x), x]).filter(([n]) => Number.isFinite(n)).sort((a, b) => a[0] - b[0]);
	const tr = t.trajectory;
	if (sorted.length) {
		tr.start_time = sorted[0][1];
		tr.end_time = sorted[sorted.length - 1][1];
	}
	tr.step_count = t.steps.length;
	if (t.steps.length) tr.first_step_id = 1;
	const fm = { total_steps: t.steps.length };
	const sum = (key, into) => {
		const values = t.steps.map((s) => s.metrics?.[key]).filter((v) => typeof v === "number");
		if (values.length) fm[into] = values.reduce((a, b) => a + b, 0);
	};
	sum("input_tokens", "total_input_tokens");
	sum("output_tokens", "total_output_tokens");
	sum("cache_read_tokens", "total_cache_read_tokens");
	sum("cache_write_tokens", "total_cache_write_tokens");
	sum("reasoning_tokens", "total_reasoning_tokens");
	fm.total_llm_calls = t.steps.filter((s) => s.metrics || s.source === "agent" && (s.content?.some((c) => c.type !== "action") || s.stop_reason)).length;
	if (sorted.length) fm.total_duration_ms = sorted[sorted.length - 1][0] - sorted[0][0];
	tr.final_metrics = {
		...fm,
		...reported
	};
	if (!tr.status) {
		const last = t.steps[t.steps.length - 1];
		const reason = last?.source === "agent" ? last.stop_reason : void 0;
		tr.status = reason === "completed" || reason === "cancelled" || reason === "context_limit" ? reason : reason && [
			"max_tokens",
			"errored",
			"timed_out",
			"refused"
		].includes(reason) ? "failed" : "running";
	}
	return t;
}
/**
* Lineage the draft derives across a document's trajectories: each one's ancestors, depth and direct children, and
* the step of its parent that started it (the step holding parent_action_id).
*/
function link(doc) {
	const byId = new Map(doc.trajectories.map((t) => [t.trajectory_id, t]));
	for (const t of doc.trajectories) {
		const ancestors = [];
		for (let p = t.trajectory.parent_trajectory_id; p && byId.has(p) && !ancestors.includes(p); p = byId.get(p).trajectory.parent_trajectory_id) ancestors.unshift(p);
		t.trajectory.ancestor_trajectory_ids = ancestors;
		t.trajectory.trajectory_depth = ancestors.length;
		const parent = t.trajectory.parent_trajectory_id ? byId.get(t.trajectory.parent_trajectory_id) : void 0;
		const at = parent && t.trajectory.parent_action_id ? parent.steps.find((s) => s.actions?.some((a) => a.action_id === t.trajectory.parent_action_id)) : void 0;
		if (at) t.trajectory.parent_step_id = at.step_id;
	}
	for (const t of doc.trajectories) {
		const children = doc.trajectories.filter((c) => c.trajectory.parent_trajectory_id === t.trajectory_id).sort((a, b) => (a.trajectory.start_time ?? "").localeCompare(b.trajectory.start_time ?? ""));
		if (children.length) t.trajectory.child_trajectory_ids = children.map((c) => c.trajectory_id);
	}
	return doc;
}
/** A session's rollup over its trajectories' steps (the draft's Session.final_metrics: native steps only). */
function sessionOf(session_id, title, trajectories, reported) {
	const all = trajectories.filter((t) => t.session_id === session_id);
	const fm = {};
	for (const key of [
		"total_input_tokens",
		"total_output_tokens",
		"total_cache_read_tokens",
		"total_cache_write_tokens",
		"total_reasoning_tokens",
		"total_steps",
		"total_llm_calls"
	]) {
		const values = all.map((t) => t.trajectory.final_metrics?.[key]).filter((v) => typeof v === "number");
		if (values.length) fm[key] = values.reduce((a, b) => a + b, 0);
	}
	const starts = all.map((t) => t.trajectory.start_time).filter((x) => !!x).sort();
	const ends = all.map((t) => t.trajectory.end_time).filter((x) => !!x).sort();
	const session = {
		...title && { title },
		...starts[0] && { start_time: starts[0] },
		...ends.length && { end_time: ends[ends.length - 1] }
	};
	if (session.start_time && session.end_time) fm.total_duration_ms = Date.parse(session.end_time) - Date.parse(session.start_time);
	session.final_metrics = {
		...fm,
		...reported
	};
	return {
		type: "session",
		session_id,
		session
	};
}
// packages/atif/src/antigravity.ts
var CONVERTER$1 = "antigravity-cli@1";
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var LOG = ".system_generated/logs/transcript_full.jsonl";
function roleOf$1(path) {
	const parts = path.split("/");
	if (parts.some((p) => !p || p === "." || p === "..")) return void 0;
	if (parts[0] === "conversations" && parts.length === 2) {
		const m = /^(.+?)\.db(-wal)?$/.exec(parts[1]);
		return m && ID.test(m[1]) ? {
			session: m[1].toLowerCase(),
			role: "part",
			log: false
		} : void 0;
	}
	if (parts[0] === "brain" && parts.length > 2 && ID.test(parts[1])) {
		const main = parts.slice(2).join("/") === LOG;
		return {
			session: parts[1].toLowerCase(),
			role: main ? "main" : "part",
			log: main
		};
	}
}
var isObj$1 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str$1 = (v) => typeof v === "string" ? v : void 0;
var num$1 = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
function summarize$1(s, line) {
	if (!line.trim()) return;
	let o;
	try {
		o = JSON.parse(line);
	} catch {
		return;
	}
	s.lines++;
	const at = str$1(o.created_at);
	if (at) {
		if (!s.first || at < s.first) s.first = at;
		if (!s.last || at > s.last) s.last = at;
	}
	const input = num$1(o.input_tokens);
	const output = num$1(o.output_tokens);
	if (input === void 0 && output === void 0) return;
	s.usage.input += input ?? 0;
	s.usage.output += output ?? 0;
	s.usage.cacheRead += num$1(o.cache_read_tokens) ?? 0;
	const model = str$1(o.model);
	if (model) s.models[model] = (s.models[model] ?? 0) + (output ?? 0);
}
function convert$1(files, options = {}) {
	const parse = options.parse ?? JSON.parse;
	const trajectories = [];
	for (const [path, text] of files) {
		const role = roleOf$1(path);
		if (role?.role !== "main") continue;
		const dir = path.slice(0, -44);
		const steps = [];
		let pending;
		const lines = text.split("\n");
		for (let i = 0; i < lines.length; i++) {
			if (!lines[i].trim()) continue;
			let o;
			try {
				const v = parse(lines[i]);
				if (!isObj$1(v)) continue;
				o = v;
			} catch {
				continue;
			}
			const at = str$1(o.created_at);
			const index = num$1(o.step_index) ?? i;
			const content = str$1(o.content) ?? "";
			const source = str$1(o.source) ?? "";
			const type = str$1(o.type) ?? "";
			const ext = { [NAMESPACE]: { lines: [i + 1, i + 1] } };
			const times = at ? {
				start_time: at,
				end_time: at
			} : {};
			if (source === "MODEL" && type === "GENERIC" && pending) {
				const full = files.get(`${dir}.system_generated/steps/${index}/output.txt`);
				pending.output = [{
					type: "text",
					text: full ?? content
				}];
				if (o.status === "DONE" && at) pending.end_time = at;
				const owner = steps.find((s) => s.actions?.includes(pending));
				if (owner && at) owner.end_time = at;
				const x = owner?.extensions?.[NAMESPACE];
				if (x) x.lines[1] = i + 1;
				pending = void 0;
				continue;
			}
			if (source === "MODEL") {
				const step = {
					step_id: 0,
					source: "agent",
					...times,
					content: content ? [{
						type: "text",
						text: content
					}] : [],
					extensions: ext
				};
				const model = str$1(o.model);
				if (model) step.model = {
					name: model,
					provider: "google"
				};
				const input = num$1(o.input_tokens);
				const output = num$1(o.output_tokens);
				if (input !== void 0 || output !== void 0) step.metrics = {
					...input !== void 0 && { input_tokens: input },
					...output !== void 0 && { output_tokens: output },
					...num$1(o.cache_read_tokens) !== void 0 && { cache_read_tokens: o.cache_read_tokens }
				};
				const calls = Array.isArray(o.tool_calls) ? o.tool_calls.filter(isObj$1) : [];
				calls.forEach((call, n) => {
					const name = str$1(call.name) ?? "tool";
					const args = isObj$1(call.args) ? { ...call.args } : {};
					const command = name === "run_command" ? str$1(args.CommandLine) : void 0;
					const action = {
						action_id: `${index}.${n}`,
						type: "tool",
						executor: "environment",
						name,
						arguments: args,
						...at && { start_time: at },
						...command && { canonical: {
							type: "shell_command",
							shell_command: { command }
						} }
					};
					(step.actions ??= []).push(action);
					step.content.push({
						type: "action",
						action_id: action.action_id
					});
					pending = action;
				});
				step.stop_reason = calls.length ? "tools" : o.status === "DONE" ? "completed" : void 0;
				if (!step.stop_reason) delete step.stop_reason;
				steps.push(step);
				continue;
			}
			const user = source === "USER_EXPLICIT";
			steps.push({
				step_id: 0,
				source: user ? "user" : "system",
				...times,
				content: content ? [{
					type: "text",
					text: content
				}] : [],
				extensions: ext
			});
		}
		const models = {};
		for (const s of steps) if (s.model?.name) models[s.model.name] = (models[s.model.name] ?? 0) + (s.metrics?.output_tokens ?? 0);
		const top = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0];
		for (const s of steps) if (s.model?.name === top) delete s.model;
		trajectories.push(finish({
			type: "trajectory",
			session_id: role.session,
			trajectory_id: role.session,
			trajectory: {
				agent: {
					name: "antigravity-cli",
					...top && { model: {
						name: top,
						provider: "google"
					} }
				},
				extensions: { [NAMESPACE]: { raw: path } }
			},
			steps
		}));
	}
	const doc = {
		meta: documentMeta(CONVERTER$1),
		trajectories
	};
	link(doc);
	const session = trajectories[0]?.session_id;
	if (session) doc.sessions = [sessionOf(session, void 0, trajectories)];
	return doc;
}
var antigravity = {
	agent: "antigravity-cli",
	roleOf: roleOf$1,
	summarize: summarize$1,
	convert: convert$1
};
// packages/atif/src/claude-code.ts
/** The converter's version: a document records which one wrote it. */
var CONVERTER = "claude-code@1";
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How many messages a summary keeps open: lines of one message come close together, but not always next to each other. */
var OPEN = 16;
function roleOf(path) {
	const parts = path.split("/");
	if (parts.length < 2 || parts.some((p) => !p || p === "." || p === "..")) return void 0;
	const [, second, ...rest] = parts;
	if (rest.length === 0 && second.endsWith(".jsonl") && UUID.test(second.slice(0, -6))) return {
		session: second.slice(0, -6).toLowerCase(),
		role: "main",
		log: true
	};
	if (rest.length === 0 || !UUID.test(second)) return void 0;
	const log = rest[0] === "subagents" && /^agent-[^/]+\.jsonl$/.test(rest[rest.length - 1]);
	return {
		session: second.toLowerCase(),
		role: "part",
		log
	};
}
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str = (v) => typeof v === "string" ? v : void 0;
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
/** An Anthropic usage as the draft counts it: input inclusive of the cache reads and writes. */
function usageFrom(u) {
	if (!isObj(u)) return void 0;
	const input = num(u.input_tokens) ?? 0;
	const cacheRead = num(u.cache_read_input_tokens) ?? 0;
	const cacheWrite = num(u.cache_creation_input_tokens) ?? 0;
	return {
		input: input + cacheRead + cacheWrite,
		output: num(u.output_tokens) ?? 0,
		cacheRead,
		cacheWrite
	};
}
var field = (line, name) => {
	const m = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)"`).exec(line);
	if (!m) return void 0;
	try {
		return JSON.parse(`"${m[1]}"`);
	} catch {
		return;
	}
};
/** Folds one line of a log into its summary. Reads JSON only for the lines it needs (messages and titles). */
function summarize(s, line) {
	if (!line.trim()) return;
	s.lines++;
	const at = field(line, "timestamp");
	if (at) {
		if (!s.first || at < s.first) s.first = at;
		if (!s.last || at > s.last) s.last = at;
	}
	if (!s.cwd) s.cwd = field(line, "cwd");
	const kind = line.includes("\"type\":\"assistant\"") ? "assistant" : line.includes("\"type\":\"custom-title\"") ? "custom" : line.includes("\"type\":\"ai-title\"") ? "ai" : void 0;
	if (!kind) return;
	let o;
	try {
		o = JSON.parse(line);
	} catch {
		return;
	}
	if (kind === "custom" && o.type === "custom-title" && str(o.customTitle)) Object.assign(s, {
		title: o.customTitle,
		titleFrom: "custom"
	});
	if (kind === "ai" && o.type === "ai-title" && str(o.aiTitle) && s.titleFrom !== "custom") Object.assign(s, {
		title: o.aiTitle,
		titleFrom: "ai"
	});
	if (o.type !== "assistant" || !isObj(o.message)) return;
	const id = str(o.message.id);
	const usage = usageFrom(o.message.usage);
	if (!id || !usage) return;
	const model = str(o.message.model);
	const i = s.open.findIndex(([k]) => k === id);
	const entry = model && model !== "<synthetic>" ? [
		id,
		usage,
		model
	] : [id, usage];
	if (i >= 0) s.open[i] = entry;
	else s.open.push(entry);
	while (s.open.length > OPEN) close(s, s.open.shift());
}
/** Counts a message whose lines are all in. */
function close(s, [, u, model]) {
	s.usage.input += u.input;
	s.usage.output += u.output;
	s.usage.cacheRead += u.cacheRead;
	s.usage.cacheWrite += u.cacheWrite;
	if (model) s.models[model] = (s.models[model] ?? 0) + u.output;
}
/** The text of a tool result's content, as Harbor's converter makes it. */
function textOf(content) {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) return content.map((c) => isObj(c) && typeof c.text === "string" ? c.text : JSON.stringify(c)).join("\n");
	return content === void 0 || content === null ? "" : JSON.stringify(content);
}
/** A message's content (a string, or blocks) as output parts: text, images and documents; anything else as data. */
function partsOf(content) {
	if (typeof content === "string") return content ? [{
		type: "text",
		text: content
	}] : [];
	if (!Array.isArray(content)) return [];
	const out = [];
	for (const c of content) {
		if (!isObj(c)) continue;
		if (c.type === "text" && typeof c.text === "string") out.push({
			type: "text",
			text: c.text
		});
		else if ((c.type === "image" || c.type === "document") && isObj(c.source)) {
			const s = c.source;
			const media = str(s.media_type) ?? (c.type === "image" ? "image/png" : "application/pdf");
			const uri = s.type === "base64" && typeof s.data === "string" ? `data:${media};base64,${s.data}` : str(s.url);
			out.push({
				type: c.type,
				source: {
					media_type: media,
					...uri && { uri }
				}
			});
		} else if (c.type !== "tool_result") out.push({
			type: "data",
			data: { ...c }
		});
	}
	return out;
}
var STOP = {
	end_turn: "completed",
	tool_use: "tools",
	max_tokens: "max_tokens",
	stop_sequence: "completed",
	refusal: "refused",
	pause_turn: "tools",
	model_context_window_exceeded: "context_limit"
};
/** The lines an edit adds and deletes: its old and new text, less the lines they share at either end. */
function changed(before = "", after = "") {
	const lines = (text) => text ? text.replace(/\n$/, "").split("\n") : [];
	const a = lines(before);
	const b = lines(after);
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) head++;
	let tail = 0;
	while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
	return [b.length - head - tail, a.length - head - tail];
}
/** A tool call's canonical overlay (the draft's Supplemental 0004-A), for the tools Claude Code ships. */
function canonicalOf(name, input, cwd) {
	const s = (k) => str(input[k]);
	const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
	if (mcp) return {
		canonical: {
			type: "mcp_tool",
			mcp: {
				server_name: mcp[1],
				tool_name: mcp[2]
			}
		},
		executor: "external"
	};
	switch (name) {
		case "Bash": {
			const command = s("command");
			if (!command) break;
			const timeout = num(input.timeout);
			return {
				canonical: {
					type: "shell_command",
					shell_command: {
						command,
						...cwd && { cwd },
						...timeout && { timeout_sec: timeout / 1e3 }
					}
				},
				executor: "environment"
			};
		}
		case "Read": {
			const path = s("file_path");
			if (!path) break;
			const start = num(input.offset);
			const limit = num(input.limit);
			return {
				canonical: {
					type: "file_read",
					file_read: {
						path,
						...start !== void 0 && { line_start: start },
						...start !== void 0 && limit !== void 0 && { line_end: start + limit }
					}
				},
				executor: "environment"
			};
		}
		case "Write":
		case "Edit":
		case "MultiEdit":
		case "NotebookEdit": {
			const path = s("file_path") ?? s("notebook_path");
			if (!path) break;
			const edits = name === "Write" ? [{
				old_string: "",
				new_string: s("content")
			}] : name === "MultiEdit" ? Array.isArray(input.edits) ? input.edits : [] : [input];
			const [added, deleted] = edits.map((e) => changed(str(e?.old_string), str(e?.new_string))).reduce((n, [a, d]) => [n[0] + a, n[1] + d], [0, 0]);
			const counted = name !== "NotebookEdit" && edits.every((e) => str(e?.new_string) !== void 0);
			return {
				canonical: {
					type: "file_write",
					file_write: {
						path,
						operation: name === "Write" ? "create" : "edit",
						...counted && {
							lines_added: added,
							lines_deleted: deleted
						}
					}
				},
				executor: "environment"
			};
		}
		case "Grep": {
			const query = s("pattern");
			if (!query) break;
			return {
				canonical: {
					type: "file_search",
					file_search: {
						query,
						...s("path") && { directory: s("path") }
					}
				},
				executor: "environment"
			};
		}
		case "Glob": {
			const directory = s("path") ?? cwd;
			if (!directory) break;
			return {
				canonical: {
					type: "file_list",
					file_list: {
						directory,
						...s("pattern") && { glob_pattern: s("pattern") }
					}
				},
				executor: "environment"
			};
		}
		case "Task":
		case "Agent": return {
			canonical: {
				type: "subagent",
				subagent: {
					...s("subagent_type") && { agent_name: s("subagent_type") },
					...s("prompt") && { prompt: s("prompt") }
				}
			},
			executor: "client"
		};
		case "WebFetch":
			if (s("url")) return {
				canonical: {
					type: "web_fetch",
					web_fetch: { url: s("url") }
				},
				executor: "environment"
			};
			break;
		case "WebSearch":
			if (s("query")) return {
				canonical: {
					type: "search",
					search: {
						query: s("query"),
						source: "web"
					}
				},
				executor: "environment"
			};
			break;
		case "Skill":
			if (s("skill")) return {
				canonical: {
					type: "skill_activate",
					skill_activate: { skill_name: s("skill") }
				},
				executor: "client"
			};
			break;
		case "AskUserQuestion": {
			const q = Array.isArray(input.questions) && isObj(input.questions[0]) ? str(input.questions[0].question) : s("question");
			if (q) return {
				canonical: {
					type: "elicitation",
					elicitation: { question: q }
				},
				executor: "client"
			};
			break;
		}
		case "TaskOutput":
		case "BashOutput": {
			const id = s("task_id") ?? s("bash_id");
			if (id) return {
				canonical: {
					type: "task_status",
					task_status: { task_id: id }
				},
				executor: "environment"
			};
			break;
		}
		case "TaskStop":
		case "KillShell": {
			const id = s("task_id") ?? s("shell_id");
			if (id) return {
				canonical: {
					type: "task_stop",
					task_stop: { task_id: id }
				},
				executor: "environment"
			};
			break;
		}
	}
	return { executor: "environment" };
}
/** The lines of a log, parsed; a line that isn't JSON is left out. */
function parse(text, options) {
	const p = options.parse ?? JSON.parse;
	const out = [];
	const lines = text.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!line.trim()) continue;
		try {
			const o = p(line);
			if (isObj(o)) out.push({
				n: i + 1,
				o
			});
		} catch {}
	}
	return out;
}
var STEP_TYPES = /* @__PURE__ */ new Set([
	"user",
	"assistant",
	"system"
]);
/** The lines on the session's current path (see the top of this file). */
function winningPath(recs) {
	const byUuid = /* @__PURE__ */ new Map();
	for (const r of recs) if (typeof r.o.uuid === "string") byUuid.set(r.o.uuid, r);
	const stepLines = recs.filter((r) => STEP_TYPES.has(r.o.type) && typeof r.o.uuid === "string");
	const at = new Map(stepLines.map((r, i) => [r, i]));
	const chain = /* @__PURE__ */ new Set();
	for (let r = stepLines[stepLines.length - 1]; r && !chain.has(r.o.uuid);) {
		chain.add(r.o.uuid);
		const parent = str(r.o.parentUuid) ?? str(r.o.logicalParentUuid);
		r = parent ? byUuid.get(parent) ?? stepLines[at.get(r) - 1] : void 0;
	}
	const messages = /* @__PURE__ */ new Set();
	const calls = /* @__PURE__ */ new Set();
	for (const id of chain) {
		const o = byUuid.get(id).o;
		if (o.type !== "assistant" || !isObj(o.message)) continue;
		if (str(o.message.id)) messages.add(o.message.id);
		if (Array.isArray(o.message.content)) {
			for (const c of o.message.content) if (isObj(c) && c.type === "tool_use" && str(c.id)) calls.add(c.id);
		}
	}
	for (const r of recs) if (r.o.type === "assistant" && isObj(r.o.message) && messages.has(r.o.message.id) && Array.isArray(r.o.message.content)) {
		for (const c of r.o.message.content) if (isObj(c) && c.type === "tool_use" && str(c.id)) calls.add(c.id);
	}
	const on = /* @__PURE__ */ new Set();
	for (const r of recs) {
		const o = r.o;
		if (!STEP_TYPES.has(o.type)) continue;
		if (chain.has(o.uuid)) on.add(r);
		else if (o.type === "assistant" && isObj(o.message) && messages.has(o.message.id)) on.add(r);
		else if (o.type === "user" && isObj(o.message) && Array.isArray(o.message.content) && o.message.content.length && o.message.content.every((c) => isObj(c) && c.type === "tool_result" && calls.has(c.tool_use_id))) on.add(r);
		else if (o.type === "system" && typeof o.parentUuid === "string" && chain.has(o.parentUuid)) on.add(r);
	}
	return on;
}
/** The trajectory of one log: the session's own (`parent` undefined) or a sub-agent's. */
function trajectoryOf(path, text, files, session, options, sub) {
	const recs = parse(text, options);
	const on = winningPath(recs);
	const dir = path.replace(/\/subagents\/.*$/, "").replace(/\.jsonl$/, "");
	const steps = [];
	const actions = /* @__PURE__ */ new Map();
	const byResponse = /* @__PURE__ */ new Map();
	const requests = /* @__PURE__ */ new Map();
	const ownerOf = /* @__PURE__ */ new Map();
	let version;
	let cwd;
	let branch;
	let custom;
	let ai;
	let cost;
	const lines = (s, n) => {
		const x = (s.extensions ??= {})[NAMESPACE] ??= {};
		x.lines = x.lines ? [Math.min(x.lines[0], n), Math.max(x.lines[1], n)] : [n, n];
	};
	const later = (a, b) => !a ? b : !b ? a : Date.parse(b) > Date.parse(a) ? b : a;
	const push = (s, n) => {
		lines(s, n);
		steps.push(s);
		return s;
	};
	for (const r of recs) {
		const o = r.o;
		const type = o.type;
		if (type === "api-request") {
			if (str(o.id) && str(o.timestamp)) requests.set(o.id, o.timestamp);
			continue;
		}
		if (type === "custom-title") custom = str(o.customTitle) ?? custom;
		else if (type === "ai-title") ai = str(o.aiTitle) ?? ai;
		else if (type === "cost-state") cost = num(o.totalCostUSD) ?? cost;
		if (!on.has(r)) continue;
		version ??= str(o.version);
		cwd ??= str(o.cwd);
		branch ??= str(o.gitBranch);
		const at = str(o.timestamp);
		if (type === "assistant" && isObj(o.message)) {
			const m = o.message;
			const id = str(m.id) ?? `line-${r.n}`;
			let step = byResponse.get(id);
			if (!step) {
				const started = str(o.requestRef) ? requests.get(o.requestRef) : void 0;
				step = {
					step_id: 0,
					source: "agent",
					...(started ?? at) && { start_time: started ?? at },
					content: []
				};
				if (str(m.model) && m.model !== "<synthetic>") step.model = {
					name: m.model,
					provider: "anthropic"
				};
				steps.push(step);
				byResponse.set(id, step);
			}
			lines(step, r.n);
			step.end_time = later(step.end_time, at);
			for (const c of Array.isArray(m.content) ? m.content : []) {
				if (!isObj(c)) continue;
				if (c.type === "text" && typeof c.text === "string") step.content.push({
					type: "text",
					text: c.text
				});
				else if (c.type === "thinking") step.content.push({
					type: "reasoning",
					reasoning: {
						...typeof c.thinking === "string" && { text: c.thinking },
						...str(c.signature) && { signature: c.signature }
					}
				});
				else if (c.type === "redacted_thinking") {
					const data = str(c.data) ?? "";
					let plain;
					if (data.startsWith("openrouter.reasoning:")) try {
						plain = str(JSON.parse(atob(data.slice(21))).text);
					} catch {
						plain = void 0;
					}
					step.content.push({
						type: "reasoning",
						reasoning: plain ? { text: plain } : { signature: data }
					});
				} else if ((c.type === "tool_use" || c.type === "server_tool_use") && str(c.id)) {
					const input = isObj(c.input) ? c.input : {};
					const name = str(c.name) ?? "tool";
					const { canonical, executor } = c.type === "server_tool_use" ? {
						canonical: void 0,
						executor: "provider"
					} : canonicalOf(name, input, cwd);
					const action = {
						action_id: c.id,
						type: "tool",
						executor,
						name,
						arguments: { ...input },
						...at && { start_time: at },
						...canonical && { canonical }
					};
					if (name === "Bash" && input.run_in_background === true) action.task_detached = true;
					actions.set(c.id, action);
					ownerOf.set(action, step);
					(step.actions ??= []).push(action);
					step.content.push({
						type: "action",
						action_id: c.id
					});
				} else if (c.type === "web_search_tool_result" && str(c.tool_use_id)) {
					const action = actions.get(c.tool_use_id);
					if (action) action.output = [{
						type: "data",
						data: { content: c.content }
					}];
				} else step.content.push({
					type: "data",
					data: { ...c }
				});
			}
			const usage = usageFrom(m.usage);
			if (usage) {
				const metrics = {
					input_tokens: usage.input,
					output_tokens: usage.output,
					cache_read_tokens: usage.cacheRead,
					cache_write_tokens: usage.cacheWrite,
					response_id: id
				};
				const thinking = isObj(m.usage.output_tokens_details) ? num(m.usage.output_tokens_details.thinking_tokens) : void 0;
				if (thinking !== void 0) metrics.reasoning_tokens = thinking;
				step.metrics = metrics;
			}
			if (step.start_time && step.end_time && step.metrics) step.metrics.duration_ms = Math.max(0, Date.parse(step.end_time) - Date.parse(step.start_time));
			const stop = str(m.stop_reason);
			if (stop) step.stop_reason = STOP[stop] ?? stop;
			if (o.isApiErrorMessage === true) step.error = {
				code: "api_error",
				message: textOf(m.content)
			};
			continue;
		}
		if (type === "user" && isObj(o.message)) {
			const content = o.message.content;
			const blocks = Array.isArray(content) ? content : [];
			const results = blocks.filter((c) => isObj(c) && c.type === "tool_result");
			for (const c of results) {
				const action = actions.get(c.tool_use_id);
				if (!action) continue;
				let parts = partsOf(c.content);
				const preview = textOf(c.content);
				if (preview.includes("<persisted-output>")) {
					const name = (isObj(o.toolUseResult) ? str(o.toolUseResult.persistedOutputPath) : /saved to: (\S+)/.exec(preview)?.[1])?.split("/").pop();
					const full = name ? files.get(`${dir}/tool-results/${name}`) : void 0;
					if (full !== void 0) {
						parts = [{
							type: "text",
							text: full
						}];
						((action.extensions ??= {})[NAMESPACE] ??= {}).persisted_output = `tool-results/${name}`;
					}
				}
				action.output = [...action.output ?? [], ...parts];
				if (c.is_error === true) {
					action.errored = true;
					action.error = { message: preview.slice(0, 2e3) };
				}
				if (at) action.end_time = at;
				const agentId = isObj(o.toolUseResult) ? str(o.toolUseResult.agentId) : void 0;
				if (agentId && action.canonical?.subagent) action.canonical.subagent.trajectory_id = agentId;
				const owner = ownerOf.get(action);
				if (owner) {
					owner.end_time = later(owner.end_time, at);
					lines(owner, r.n);
				}
			}
			const rest = typeof content === "string" ? partsOf(content) : partsOf(blocks.filter((c) => !(isObj(c) && c.type === "tool_result")));
			if (!rest.length) continue;
			const text = rest.filter((p) => p.type === "text").map((p) => p.text).join("\n");
			const prev = steps[steps.length - 1];
			if (o.isCompactSummary === true) {
				if (prev?.compaction && !prev.compaction.summary) {
					prev.compaction.summary = text;
					lines(prev, r.n);
				} else push({
					step_id: 0,
					source: "system",
					...at && {
						start_time: at,
						end_time: at
					},
					compaction: {
						boundary: "replace",
						summary: text
					}
				}, r.n);
				continue;
			}
			push({
				step_id: 0,
				source: o.isMeta === true || o.promptSource === "system" ? "system" : "user",
				...at && {
					start_time: at,
					end_time: at
				},
				content: rest
			}, r.n);
			continue;
		}
		if (type === "system") {
			const sub = str(o.subtype);
			const text = str(o.content);
			if (sub === "compact_boundary") {
				const meta = isObj(o.compactMetadata) ? o.compactMetadata : {};
				const trigger = str(meta.trigger);
				push({
					step_id: 0,
					source: "system",
					...at && {
						start_time: at,
						end_time: at
					},
					compaction: {
						trigger: trigger === "auto" ? "limit" : trigger ?? "limit",
						boundary: "replace",
						...num(meta.preTokens) !== void 0 && { tokens_before: meta.preTokens },
						...num(meta.postTokens) !== void 0 && { tokens_after: meta.postTokens }
					}
				}, r.n);
			} else if (sub === "api_error") push({
				step_id: 0,
				source: "system",
				...at && {
					start_time: at,
					end_time: at
				},
				error: {
					code: "api_error",
					...text && { message: text }
				}
			}, r.n);
			else if (text && (sub === "local_command" || sub === "informational" || sub === "away_summary" || sub === "model_refusal_fallback")) push({
				step_id: 0,
				source: "system",
				...at && {
					start_time: at,
					end_time: at
				},
				content: [{
					type: "text",
					text
				}]
			}, r.n);
		}
	}
	const models = {};
	for (const s of steps) if (s.model?.name) models[s.model.name] = (models[s.model.name] ?? 0) + (s.metrics?.output_tokens ?? 0);
	const top = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0] ?? (sub?.meta && str(sub.meta.model));
	for (const s of steps) if (s.model && s.model.name === top) delete s.model;
	const title = custom ?? ai;
	return {
		trajectory: finish({
			type: "trajectory",
			session_id: session,
			trajectory_id: sub ? sub.id : session,
			trajectory: {
				...sub && {
					parent_trajectory_id: sub.parent,
					parent_reason: "subagent",
					...sub.meta && str(sub.meta.toolUseId) && { parent_action_id: sub.meta.toolUseId }
				},
				...(title ?? (sub?.meta && str(sub.meta.description))) && { title: title ?? sub.meta.description },
				agent: {
					name: "claude-code",
					...version && { version },
					...sub?.meta && str(sub.meta.agentType) && { role: sub.meta.agentType },
					...top && { model: {
						name: top,
						provider: "anthropic"
					} }
				},
				...cwd && { environments: [{
					cwd,
					...branch && { vcs: {
						system: "git",
						branch
					} }
				}] },
				extensions: { [NAMESPACE]: { raw: path } }
			},
			steps
		}, cost !== void 0 && !sub ? {
			total_cost_usd: cost,
			cost_source: "reported"
		} : void 0),
		...title && { title },
		...cost !== void 0 && { cost }
	};
}
/**
* A session's document from whichever of its files `files` holds (path in the store → text): its own log's trajectory
* and one per sub-agent log given. A sub-agent whose log isn't given still shows as its parent's action, naming it.
*/
function convert(files, options = {}) {
	const trajectories = [];
	let title;
	let cost;
	let session;
	const main = [...files.keys()].find((p) => roleOf(p)?.role === "main");
	if (main) {
		session = roleOf(main).session;
		const built = trajectoryOf(main, files.get(main), files, session, options);
		trajectories.push(built.trajectory);
		title = built.title;
		cost = built.cost;
	}
	for (const [path, text] of files) {
		const role = roleOf(path);
		if (!role?.log || role.role !== "part") continue;
		session ??= role.session;
		const id = /agent-([^/]+)\.jsonl$/.exec(path)[1];
		let meta;
		const metaText = files.get(path.replace(/\.jsonl$/, ".meta.json"));
		if (metaText !== void 0) try {
			const m = (options.parse ?? JSON.parse)(metaText);
			if (isObj(m)) meta = m;
		} catch {
			meta = void 0;
		}
		trajectories.push(trajectoryOf(path, text, files, role.session, options, {
			id,
			parent: role.session,
			...meta && { meta }
		}).trajectory);
	}
	const owner = /* @__PURE__ */ new Map();
	for (const t of trajectories) for (const s of t.steps) for (const a of s.actions ?? []) owner.set(a.action_id, t.trajectory_id);
	for (const t of trajectories) {
		const by = t.trajectory.parent_action_id ? owner.get(t.trajectory.parent_action_id) : void 0;
		if (by && by !== t.trajectory_id) t.trajectory.parent_trajectory_id = by;
	}
	const doc = {
		meta: documentMeta(CONVERTER),
		trajectories
	};
	link(doc);
	const reported = cost !== void 0 ? {
		total_cost_usd: cost,
		cost_source: "reported"
	} : void 0;
	if (session) doc.sessions = [sessionOf(session, title, trajectories, reported)];
	return doc;
}
var claudeCode = {
	agent: "claude-code",
	roleOf,
	summarize,
	convert
};
// packages/atif/src/index.ts
var converters = {
	[claudeCode.agent]: claudeCode,
	[antigravity.agent]: antigravity
};
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/encoding-DEmKyjrJ.js
function e$1(e) {
	let t = ``;
	for (let n of e) t += String.fromCharCode(n);
	return btoa(t).replace(/\+/g, `-`).replace(/\//g, `_`).replace(/=+$/g, ``);
}
function t$2(t) {
	return e$1(crypto.getRandomValues(new Uint8Array(t)));
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/env-Cc6tO1Ea.js
function t$1(e) {
	let t;
	try {
		t = new URL(e);
	} catch {
		return !1;
	}
	return t.origin === e ? t.protocol === `https:` ? t.port === `` : t.protocol === `http:` && t.hostname === `localhost` && t.port !== `` : !1;
}
function n$1(e) {
	return t$1(e) ? e : `urn:aui:${e}`;
}
function i() {
	return globalThis.process?.env ?? {};
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/resource-wi7kQr_b.js
var e = /* @__PURE__ */ new Set([`/api/auth/oauth2/token`, `/api/auth/device/code`]);
function t(e) {
	return e instanceof URLSearchParams ? e : typeof e == `string` ? new URLSearchParams(e) : null;
}
function n(n, r) {
	return r ? (async (i, a) => {
		let o = new URL(i instanceof Request ? i.url : i);
		if (e.has(o.pathname)) {
			let e = t(a?.body);
			if (e && e.get(`resource`) !== r) return Response.json({
				error: `invalid_target`,
				error_description: `aui-auth asks only for ${r}, which accounts refused`
			}, { status: 503 });
		}
		return n(i, a);
	}) : n;
}
// node_modules/.pnpm/authical@0.0.4/node_modules/authical/dist/provider-Cg7p7ccJ.js
/**
* A request to the provider that failed: `status` is the HTTP status it
* answered with, or 0 when the request's deadline passed before it was sent.
*/
var ProviderError = class extends Error {
	status;
	constructor(message, status) {
		super(message);
		this.name = "ProviderError";
		this.status = status;
	}
};
var OAuthTokenError = class extends ProviderError {
	code;
	description;
	constructor(status, code, description) {
		super(`Token request failed: ${status} ${code} ${description}`, status);
		this.name = "OAuthTokenError";
		this.code = code;
		this.description = description;
	}
};
var TRANSIENT_STATUSES = /* @__PURE__ */ new Set([
	408,
	425,
	429
]);
/**
* Whether the provider rejected the token, the client, or the user, which
* ends the login built on them, as opposed to failing to answer, which keeps
* it. Any 4xx but a timeout or a rate limit counts: a provider answers a
* revoked token or a disabled client with 400 as readily as with 401.
*/
function isAccessDenied(error) {
	return error instanceof ProviderError && error.status >= 400 && error.status < 500 && !TRANSIENT_STATUSES.has(error.status);
}
var DEFAULT_REQUEST_TIMEOUT_MS = 1e4;
function providerEndpoint(issuer, path) {
	return new URL(path, issuer).toString();
}
/**
* The provider's API base, `<issuer>/api/auth`: the issuer identifier it
* stamps on tokens and authorization responses as `iss`, and the resource it
* accepts by default.
*/
function apiBase(issuer) {
	return providerEndpoint(issuer, "/api/auth");
}
async function providerFetch(options, path, init = {}, deadline) {
	const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
	const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
	const remaining = deadline === void 0 ? timeoutMs : Math.min(timeoutMs, deadline - Date.now());
	if (remaining <= 0) throw new ProviderError("Provider request deadline passed", 0);
	return doFetch(providerEndpoint(options.issuer, path), {
		...init,
		cache: "no-store",
		signal: AbortSignal.timeout(remaining)
	});
}
// node_modules/.pnpm/authical@0.0.4/node_modules/authical/dist/token-BuVsE-xv.js
async function tokenErrorFrom(response) {
	const text = await response.text().catch(() => "");
	let code = "unknown_error";
	let description = text;
	try {
		const parsed = JSON.parse(text);
		code = parsed.error ?? code;
		description = parsed.error_description ?? description;
	} catch {}
	return new OAuthTokenError(response.status, code, description);
}
/** Whether the provider refused the `resource` itself rather than the grant. */
function refusesResource(error) {
	return error.code === "invalid_target" || error.code === "invalid_request" && /resource/i.test(error.description);
}
/**
* Posts a grant to the token endpoint, with `client_secret` when the client
* has one (client_secret_post) and `resource` when it names an audience.
* Rejects with `OAuthTokenError` for an OAuth error response.
*/
function requestToken(options, params, deadline) {
	return postToken(options, params, deadline, true);
}
async function postToken(options, params, deadline, withAudience) {
	const body = new URLSearchParams({
		client_id: options.clientId,
		...params
	});
	if (options.clientSecret) body.set("client_secret", options.clientSecret);
	if (options.audience && withAudience) body.set("resource", options.audience);
	const response = await providerFetch(options, "/api/auth/oauth2/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body
	}, deadline);
	if (!response.ok) {
		const error = await tokenErrorFrom(response);
		if (withAudience && options.audience && refusesResource(error)) return postToken(options, params, deadline, false);
		throw error;
	}
	return await response.json();
}
/**
* How long a refused refresh waits before its one retry. Better Auth marks a
* refresh token rotated before it stores the answer it replays inside its
* reuse window, so a refresh racing one in flight is refused until then.
*/
var REFRESH_REFUSAL_RETRY_MS = 1e3;
/**
* Spends a refresh token, trying once more after a refusal (see
* `REFRESH_REFUSAL_RETRY_MS`). A second refusal rejects, and is the end of
* the login; an outage rejects at once, with no retry.
*/
async function refreshTokens(options, refreshToken, sleep = (ms) => new Promise((done) => setTimeout(done, ms))) {
	const grant = () => requestToken(options, {
		grant_type: "refresh_token",
		refresh_token: refreshToken
	});
	try {
		return await grant();
	} catch (error) {
		if (!isAccessDenied(error)) throw error;
	}
	await sleep(REFRESH_REFUSAL_RETRY_MS);
	return grant();
}
async function fetchUserInfo(options, accessToken) {
	const response = await providerFetch(options, "/api/auth/oauth2/userinfo", { headers: { Authorization: `Bearer ${accessToken}` } });
	if (!response.ok) throw new ProviderError(`Failed to load user info: ${response.status}`, response.status);
	const data = await response.json();
	return {
		id: data.sub,
		email: data.email ?? "",
		name: data.name ?? data.email ?? data.sub,
		image: data.picture ?? null
	};
}
function tokensFromResponse(response, previous, now) {
	return {
		accessToken: response.access_token,
		refreshToken: response.refresh_token ?? previous?.refreshToken ?? null,
		idToken: response.id_token ?? previous?.idToken ?? null,
		accessTokenExpiresAt: typeof response.expires_at === "number" ? response.expires_at * 1e3 : now + (response.expires_in ?? 3600) * 1e3
	};
}
// node_modules/.pnpm/authical@0.0.4/node_modules/authical/dist/device.js
var DEVICE_CODE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
var SLOW_DOWN_STEP_MS = 5e3;
var DEFAULT_REFRESH_BEFORE_EXPIRY_MS = 3e5;
function timerSleep(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason ?? /* @__PURE__ */ new Error("Device login aborted"));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", abort);
			resolve();
		}, ms);
		function abort() {
			clearTimeout(timer);
			reject(signal?.reason ?? /* @__PURE__ */ new Error("Device login aborted"));
		}
		signal?.addEventListener("abort", abort, { once: true });
	});
}
/**
* The RFC 8628 device authorization grant, for a desktop app, a CLI, or any
* process without a browser of its own: `start` asks for a code, the person
* approves it on the provider's device page, `wait` polls the token endpoint
* until the approval lands, and `refresh` and `ensureFresh` keep the token set
* alive afterwards. The credentials the flow hands back belong to the device,
* not to the browser session that approved them, so they outlive it. Where
* they are stored is the app's decision.
*/
function createDeviceLogin(config) {
	const now = config.now ?? Date.now;
	const sleep = config.sleep ?? timerSleep;
	const scope = config.scope ?? "openid profile email offline_access";
	const audience = config.audience === void 0 ? apiBase(config.issuer) : config.audience || null;
	const deviceName = config.deviceName?.trim();
	const refreshBeforeExpiryMs = config.refreshBeforeExpiryMs ?? DEFAULT_REFRESH_BEFORE_EXPIRY_MS;
	const fetchOptions = {
		issuer: config.issuer,
		fetch: config.fetch,
		timeoutMs: config.requestTimeoutMs
	};
	const tokenOptions = (resource) => ({
		...fetchOptions,
		clientId: config.clientId,
		audience: resource
	});
	const refreshing = /* @__PURE__ */ new Map();
	async function requestCode(resource) {
		const body = new URLSearchParams({
			client_id: config.clientId,
			scope
		});
		if (resource) body.set("resource", resource);
		if (deviceName) body.set("device_name", deviceName);
		const response = await providerFetch(fetchOptions, "/api/auth/device/code", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body
		});
		if (!response.ok) {
			const error = await tokenErrorFrom(response);
			if (resource && refusesResource(error)) return requestCode(null);
			throw error;
		}
		const data = await response.json();
		return {
			deviceCode: data.device_code,
			userCode: data.user_code,
			verificationUri: data.verification_uri,
			verificationUriComplete: data.verification_uri_complete,
			expiresAt: now() + data.expires_in * 1e3,
			intervalMs: (data.interval ?? 5) * 1e3,
			resource
		};
	}
	async function credentialsFrom(response, previous) {
		const tokens = tokensFromResponse(response, previous?.tokens ?? null, now());
		return {
			user: previous?.user ?? await fetchUserInfo(fetchOptions, tokens.accessToken),
			tokens
		};
	}
	return {
		/** Asks the provider for a device code and the user code to show. */
		start() {
			return requestCode(audience);
		},
		/**
		* Polls until the person approves, at the interval the provider asked for
		* (`slow_down` adds five seconds), and resolves with the token set and the
		* profile from userinfo. Rejects with `OAuthTokenError` `access_denied`
		* when the person refuses and `expired_token` when nobody answers in time.
		*/
		async wait(authorization, options = {}) {
			let intervalMs = authorization.intervalMs;
			for (;;) {
				if (now() >= authorization.expiresAt) throw new OAuthTokenError(400, "expired_token", "The device code expired before it was approved");
				await sleep(intervalMs, options.signal);
				try {
					return await credentialsFrom(await requestToken(tokenOptions(authorization.resource), {
						grant_type: DEVICE_CODE_GRANT_TYPE,
						device_code: authorization.deviceCode
					}), null);
				} catch (error) {
					if (error instanceof OAuthTokenError) {
						if (error.code === "authorization_pending") continue;
						if (error.code === "slow_down") {
							intervalMs += SLOW_DOWN_STEP_MS;
							continue;
						}
					}
					throw error;
				}
			}
		},
		/**
		* Spends the refresh token for a new token set. A provider that rotates
		* refresh tokens, as Better Auth does, hands back a new one on every use,
		* so the credentials this resolves with replace the ones passed in. Calls
		* for one refresh token share one request, and a refusal is tried once
		* more (`refreshTokens`), because another process may be rotating the same
		* token. A rejection that `isAccessDenied` accepts means the login is
		* over; anything else says nothing about it.
		*/
		async refresh(credentials) {
			const { refreshToken } = credentials.tokens;
			if (!refreshToken) throw new OAuthTokenError(400, "invalid_grant", "The credentials carry no refresh token");
			let pending = refreshing.get(refreshToken);
			if (!pending) {
				pending = refreshTokens(tokenOptions(audience), refreshToken, (ms) => sleep(ms)).then((response) => credentialsFrom(response, credentials)).finally(() => refreshing.delete(refreshToken));
				refreshing.set(refreshToken, pending);
			}
			return pending;
		},
		/** The credentials as they are while the access token has time left, refreshed otherwise. */
		async ensureFresh(credentials) {
			if (credentials.tokens.accessTokenExpiresAt - refreshBeforeExpiryMs > now()) return credentials;
			return this.refresh(credentials);
		},
		/**
		* Revokes the refresh token at the provider (RFC 7009), which ends the
		* login there; forgetting the credentials stays the caller's part. A
		* login without a refresh token has nothing to revoke.
		*/
		async revoke(credentials) {
			const { refreshToken } = credentials.tokens;
			if (!refreshToken) return;
			const response = await providerFetch(fetchOptions, "/api/auth/oauth2/revoke", {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					client_id: config.clientId,
					token: refreshToken,
					token_type_hint: "refresh_token"
				})
			});
			if (!response.ok) throw await tokenErrorFrom(response);
		}
	};
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/device.js
function s(n$2) {
	let r = n$2.audience === void 0 ? apiBase(n$2.issuer) : n$2.audience || null;
	return createDeviceLogin({
		...n$2,
		fetch: n(n$2.fetch ?? globalThis.fetch.bind(globalThis), r)
	});
}
var c = {
	"/api/auth/device/code": `/device/code`,
	"/api/auth/oauth2/token": `/device/token`,
	"/api/auth/oauth2/revoke": `/device/revoke`
};
function l(e, t, n = globalThis.fetch.bind(globalThis)) {
	let r = new URL(e).origin, i = new URL(t), a = i.pathname === `/` ? `/api/auth` : i.pathname.replace(/\/$/, ``);
	return (async (e, t) => {
		let o = new URL(e instanceof Request ? e.url : e), s = o.origin === r ? c[o.pathname] : void 0;
		return n(s ? new URL(`${a}${s}`, i.origin) : e, t);
	});
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/cli.js
function _(e, t) {
	let r = i().XDG_CONFIG_HOME ?? join(homedir(), `.config`), i$1 = encodeURIComponent(`${new URL(e).origin} ${t}`);
	return join(r, `aui`, `credentials`, `${i$1}.json`);
}
async function v(e) {
	let t;
	try {
		t = await readFile(e, `utf8`);
	} catch (e) {
		if (e.code === `ENOENT`) return null;
		throw e;
	}
	try {
		return JSON.parse(t);
	} catch {
		return null;
	}
}
async function y(t, n) {
	await mkdir(dirname(t), {
		recursive: !0,
		mode: 448
	});
	let r = `${t}.${t$2(8)}.tmp`;
	await writeFile(r, JSON.stringify(n, null, 2), { mode: 384 }), await chmod(r, 384), await rename(r, t);
}
function b(e) {
	let t = e.file ?? _(e.issuer, e.clientId), n = s({
		issuer: e.issuer,
		clientId: e.clientId,
		audience: e.audience ?? n$1(e.clientId),
		scope: e.scope ?? `openid profile email offline_access`,
		deviceName: (e.deviceName ?? hostname()).trim().slice(0, 64),
		fetch: e.app ? l(e.issuer, e.app, e.fetch) : e.fetch,
		sleep: e.sleep
	}), s$1 = null;
	async function c() {
		let e = await v(t);
		if (!e) return null;
		try {
			let r = await n.ensureFresh(e);
			return r !== e && await y(t, r), r.tokens.accessToken;
		} catch (e) {
			if (!isAccessDenied(e)) throw e;
		}
		return (await v(t))?.tokens.refreshToken === e.tokens.refreshToken ? (await rm(t, { force: !0 }), null) : c();
	}
	return {
		async login(e, r) {
			let i = await n.start();
			await e(i);
			let a = await n.wait(i, { signal: r });
			return await y(t, a), a.user;
		},
		token() {
			return s$1 ??= c().finally(() => {
				s$1 = null;
			}), s$1;
		},
		async whoami() {
			return (await v(t))?.user ?? null;
		},
		async logout() {
			let e = await v(t);
			if (e) try {
				await n.revoke(e);
			} finally {
				await rm(t, { force: !0 });
			}
		}
	};
}
// packages/appos-cli/src/edition.ts
/**
* Which CLI runs the Board module's code: this one, the appOS CLI. The Board CLI's own copy of this file
* (assistant-ui/board packages/cli/src/edition.ts) says "board" and what asks it; `pnpm sync:board` leaves this one out.
*/
/** `cli` is also the command, as the CLI's own lines name it. */
var edition = { cli: "appos" };
/** The appOS CLI runs this code. */
var appos = () => edition.cli === "appos";
// packages/appos-cli/src/config.ts
/**
* What the client keeps on this machine, under `~/.config/board` (`BOARD_CONFIG_DIR` moves it); the appOS CLI's under
* `~/.config/appos` (`APPOS_CONFIG_DIR`, edition.ts), which its first command copies from `~/.config/board`:
* - `boards.json`: the boards attached here, prefix → actor URL (its CLI URL, by its id: a rename or a move of its file
*   doesn't change it; never its address, address.ts). The client's own list; no board stores another's address.
* - `positions.json`: how far each agent has read each board's events lane. The client owns its position.
* - `opened.json`: which session's stream last started with what already waited on its agent on each board (stream.ts).
* - `sessions/<session>.json`: which agent a harness session is (a session agent is itself; a named agent keeps its id).
* - `joined/<session>.json`, `plugins/<session>.json`: a session that joined the board, and one whose SessionStart ran
*   the board plugin's hooks (join.ts, AUI-489: a session with the plugin is dormant until it joins).
* - `tokens.json`: cached app tokens (0600, auth.ts).
* - `hosts.json`: the issuer each host named at its last sign-in (auth.ts).
* - `update-nudge.json`: when this machine last said a newer board CLI is out, and that the CLI moved to appOS (update.ts).
* - `update-check.json`, `update-news.json`, `update.lock`: when this CLI last checked its boards for a newer one, what
*   the background update left to say, and the lock that keeps it to one at a time (self-update.ts).
* - `devices.json`, `nonces/`, `delivered/`, `signed-files.json`: the owner's devices paired here, the signatures seen
*   (a file each), what each agent was handed as it came, and the hashes signed messages gave their files (trust.ts,
*   AUI-465).
* - `coding-agent.json`: the coding agent last picked in `board agent`'s picker, its default next time (AUI-488).
*/
var configDir = () => (appos() ? process.env.APPOS_CONFIG_DIR : process.env.BOARD_CONFIG_DIR) ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), appos() ? "appos" : "board");
function readJson(file, fallback) {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return fallback;
	}
}
/** Written to a sibling and renamed, so a reader never sees half a file. */
function writeJson(file, value, mode = 384) {
	mkdirSync(dirname(file), {
		recursive: true,
		mode: 448
	});
	const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode });
	chmodSync(temporary, mode);
	renameSync(temporary, file);
}
// packages/appos-cli/src/auth.ts
/**
* Sign-in. A board lives on a host, and the board's URL names it: the CLI signs in with that host and nobody else.
* Every appOS host serves the same door for a CLI (appOS docs/host-contract.md, "People" and "Clients"):
* - the device grant (`/api/auth/device/*`) on the host's own origin, so the person approves the code where the host
*   says (`aui-auth/cli` with the host's origin as client and app, and as audience, except on a personal host: `auth`);
* - the issuer whose userinfo names the person: the one the host's `/.well-known/oauth-protected-resource` lists
*   (RFC 9728, `authorization_servers`), else the host itself (a personal host is its own provider);
* - `POST <host>/api/cloud/cli/token`, which trades the device access token for an app token for one actor.
* Logins are kept in `~/.config/aui/credentials/` (0600), per issuer and host, and on a personal host per app (`auth`);
* app tokens last an hour, so one is cached per board and replaced five minutes before it expires. The device access
* token lasts ten minutes and is renewed with the refresh token, which rotates on every use; `guardRefresh` keeps a
* renewal from ending a login it shouldn't.
*
* A local development board (`board dev-server`) takes no sign-in: the entry names the member to act as.
*
* One module for every CLI that signs in with an appOS host: this one, the harvest CLI (apps/harvest/cli) and the Board
* CLI (assistant-ui/board packages/cli, whose copy its `pnpm sync:appos` makes from here). Change it here. It needs
* nothing of its CLI but config.ts's folder, its JSON files and a board's entry (`configDir`, `readJson`, `writeJson`,
* `BoardEntry`).
*/
var REFRESH_BEFORE_MS = 3e5;
var CLI_PATH = "/api/cloud/cli/";
var tokensFile = () => join(configDir(), "tokens.json");
var cachedToken = (url) => readJson(tokensFile(), {})[url];
function saveToken(url, token) {
	const all = readJson(tokensFile(), {});
	if (token) all[url] = token;
	else delete all[url];
	writeJson(tokensFile(), all);
}
var hostsFile = () => join(configDir(), "hosts.json");
var hostIssuer = (host) => readJson(hostsFile(), {})[host]?.issuer;
function saveHostIssuer(host, issuer) {
	const all = readJson(hostsFile(), {});
	if (all[host]?.issuer === issuer) return;
	all[host] = { issuer };
	writeJson(hostsFile(), all);
}
var isLoopback = (url) => {
	const host = new URL(url).hostname;
	return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
};
/** A host's origin from a board's URL, or from the host's own URL. */
var hostOf = (url) => new URL(url).origin;
/** The Board's app in appOS. */
var BOARD_APP = "did:web:assistant-ui.com:apps:board";
/** The app a URL names: an actor's CLI URL's (`…/api/cloud/cli/app/<DID>/…`) or a page's (`/a/<DID>/…`); else the Board. */
function appIn(url) {
	const path = new URL(url).pathname;
	const named = /\/api\/cloud\/cli\/app\/([^/]+)/.exec(path) ?? /^\/a\/([^/]+)\//.exec(path);
	try {
		const did = named ? decodeURIComponent(named[1]) : "";
		if (did.startsWith("did:")) return did;
	} catch {}
	return BOARD_APP;
}
/** Where a device access token becomes an app token: the CLI door beside the board's URL, else at the host's root. */
function tokenRoute(url) {
	const at = url.indexOf(CLI_PATH);
	return `${at >= 0 ? url.slice(0, at) : hostOf(url)}${CLI_PATH}token`;
}
/** The issuer a host names (RFC 9728), or the host itself when it names none. Checked again at each sign-in. */
async function discoverIssuer(host, fetcher = fetch) {
	let issuer = host;
	try {
		const response = await fetcher(`${host}/.well-known/oauth-protected-resource`, { headers: { accept: "application/json" } });
		if (response.ok && (response.headers.get("content-type") ?? "").includes("json")) {
			const named = (await response.json()).authorization_servers;
			const first = Array.isArray(named) && typeof named[0] === "string" ? new URL(named[0]) : void 0;
			if (first && (first.protocol === "https:" || first.protocol === "http:" && isLoopback(first.href))) issuer = first.origin;
		}
	} catch {}
	saveHostIssuer(host, issuer);
	return issuer;
}
/** How long a renewal that got no answer waits before its one retry. */
var REFRESH_RETRY_MS = 1e3;
/** The token endpoint's answers that end a login: the refresh token itself was refused. */
var REFUSALS = /* @__PURE__ */ new Set([
	"invalid_grant",
	"invalid_token",
	"access_denied"
]);
var pause$1 = (ms) => new Promise((done) => setTimeout(done, ms));
/** Hosts whose renewal was refused in this process, so the next message can say so. */
var refusedHosts = /* @__PURE__ */ new Set();
function isRefresh(init) {
	const body = init?.body;
	return (typeof body === "string" || body instanceof URLSearchParams) && new URLSearchParams(body.toString()).get("grant_type") === "refresh_token";
}
/**
* The fetch a host's sign-in renews through. aui-auth forgets the stored login when a renewal is answered with any 4xx
* twice, and accounts revokes every one of the person's logins with this host when a spent refresh token comes back
* after its 60-second grace. So:
* - only an OAuth refusal (400 or 401 with `invalid_grant`, `invalid_token` or `access_denied`) reads as one; any other
*   4xx (a route lost in a deploy, a proxy's page, the host's own client refused) answers as a 503, which keeps the login;
* - a renewal that got no answer, or a 5xx, is tried once more a second later: inside the grace the same refresh token
*   gets the same answer, so an answer lost on the way costs nothing.
*/
function guardRefresh(host, fetcher = fetch, sleep = pause$1) {
	return (async (input, init) => {
		if (!isRefresh(init)) return fetcher(input, init);
		const once = () => fetcher(input, init).catch((error) => error instanceof Error ? error : new Error(String(error)));
		let response = await once();
		if (response instanceof Error || response.status >= 500) {
			await sleep(REFRESH_RETRY_MS);
			response = await once();
		}
		if (response instanceof Error) throw response;
		if (response.ok) refusedHosts.delete(host);
		if (response.ok || response.status >= 500 || [
			408,
			425,
			429
		].includes(response.status)) return response;
		const code = (await response.clone().json().catch(() => null))?.error;
		if ((response.status === 400 || response.status === 401) && typeof code === "string" && REFUSALS.has(code)) {
			refusedHosts.add(host);
			return response;
		}
		return Response.json({
			error: "temporarily_unavailable",
			error_description: `${host} answered a renewal with ${response.status}${typeof code === "string" ? ` ${code}` : ""}.`
		}, { status: 503 });
	});
}
/**
* The sign-in (`aui-auth/cli`) for the host of a URL, and the app the URL names (`appIn`), the host's issuer as last
* discovered (or discovered now). In the cloud one sign-in serves every app on the host. A host that is its own provider
* (a personal host) signs a CLI in as an agent for one app (appOS docs/host-contract.md, "People"), so there the CLI
* keeps one sign-in per app and names the app as the grant's resource, which the host's approve page shows. The one
* sign-in kept for such a host before still answers for an app that has none of its own, until it gets one (the host
* refuses it for any app but its own: `bearer`). Signing out ends the sign-in that answers for the app.
*/
async function auth(url, fetcher = fetch, sleep) {
	const host = hostOf(url);
	const issuer = hostIssuer(host) ?? await discoverIssuer(host, fetcher);
	const options = {
		issuer,
		clientId: host,
		app: host,
		fetch: guardRefresh(host, fetcher, sleep),
		...sleep && { sleep }
	};
	const hostWide = b({
		...options,
		audience: host
	});
	if (issuer !== host) return hostWide;
	const app = appIn(url);
	const file = _(issuer, `${host} ${app}`);
	const own = b({
		...options,
		audience: app,
		file
	});
	const current = () => existsSync(file) ? own : hostWide;
	return {
		login: (...args) => own.login(...args),
		token: () => current().token(),
		whoami: () => current().whoami(),
		logout: () => current().logout()
	};
}
var userName = (user) => {
	const u = user ?? {};
	return String(u.name ?? u.email ?? u.sub ?? "?");
};
/**
* Signs in with the host of a URL, for the app it names (`auth`): the host's issuer is looked up again, then the device
* grant runs on the host's origin, and `say` gets the link and the code to approve, then who signed in. The board
* command's `board login` and the harvest CLI's `harvest login` (appOS apps/harvest/cli) both run this.
*/
async function signIn(url, say) {
	const host = hostOf(url);
	await discoverIssuer(host);
	const user = await (await auth(url)).login((authorization) => {
		const a = authorization;
		say(`Open ${a.verificationUriComplete ?? a.verification_uri_complete ?? a.verificationUri ?? a.verification_uri} and confirm the code ${a.userCode ?? a.user_code}. Waiting…`);
	});
	say(`Signed in to ${host}${user ? ` as ${userName(user)}` : ""}.`);
}
/**
* What to sign in at for a URL (`board login <it>`): its host, where one sign-in serves every app (a host that names
* another provider) or for the Board; else, on a personal host, the URL itself, whose app the sign-in is for.
*/
function signInAt(url) {
	const host = hostOf(url);
	return (hostIssuer(host) ?? host) !== host || appIn(url) === "did:web:assistant-ui.com:apps:board" ? host : url;
}
/**
* Runs a renewal to the end even if the process is asked to stop meanwhile: a refresh token spent at accounts but not
* yet saved here would come back later, after the grace, and end every login the person has with the host. The signal
* is delivered once the new tokens are on disk.
*/
async function unstoppable(work) {
	const signals = [
		"SIGINT",
		"SIGTERM",
		"SIGHUP"
	];
	const caught = [];
	const hold = (signal) => void caught.push(signal);
	const alone = signals.filter((signal) => process.listenerCount(signal) === 0);
	for (const signal of alone) process.on(signal, hold);
	try {
		return await work();
	} finally {
		for (const signal of alone) process.off(signal, hold);
		if (caught[0]) process.kill(process.pid, caught[0]);
	}
}
var SignedOut = class extends Error {
	constructor(host, message = host ? `Not signed in to ${host}. Run: board login ${host}` : "Not signed in. Run: board login") {
		super(message);
	}
};
/** Signed out because the host refused to renew the login just now. */
var ended = (url) => new SignedOut(hostOf(url), `${hostOf(url)} ended this sign-in: it refused to renew it. Sign in again: board login ${signInAt(url)}`);
/** The device login's access token for a URL's host and app (`auth`), renewed when due: what the host's CLI routes take. */
async function deviceToken(url, fetcher = fetch, sleep) {
	const login = await auth(url, fetcher, sleep);
	const access = await unstoppable(() => login.token());
	if (!access) throw refusedHosts.has(hostOf(url)) ? ended(url) : new SignedOut(signInAt(url));
	return access;
}
/** The Authorization header's value for a board. */
async function bearer(entry, fetcher = fetch, sleep) {
	if (entry.dev !== void 0) {
		if (!isLoopback(entry.url)) throw new Error("A development sign-in only works for a board on this machine.");
		return `dev:${entry.dev}`;
	}
	const cached = cachedToken(entry.url);
	if (cached && cached.expiresAt - REFRESH_BEFORE_MS > Date.now()) return cached.token;
	const host = hostOf(entry.url);
	const access = await deviceToken(entry.url, fetcher, sleep);
	const response = await fetcher(tokenRoute(entry.url), {
		method: "POST",
		headers: {
			authorization: `Bearer ${access}`,
			"content-type": "application/json"
		},
		body: JSON.stringify({ url: entry.url })
	});
	if (response.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: board login ${signInAt(entry.url)}`);
	if (response.status === 403 && (await response.clone().json().catch(() => null))?.error === "wrong-app") throw new SignedOut(host, `Not signed in to ${host} for this app. Run: board login ${signInAt(entry.url)}`);
	if (!response.ok) throw new Error(`${host} refused a token for this board (${response.status}): ${(await response.text()).slice(0, 200)}`);
	const body = await response.json();
	if (!body.token) throw new Error(`${host}'s token answer has no token.`);
	const expiresAt = typeof body.expiresAt === "number" ? body.expiresAt : typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : Date.now() + (body.expires_in ?? 3600) * 1e3;
	saveToken(entry.url, {
		token: body.token,
		expiresAt
	});
	return body.token;
}
/** Forget a cached token (after a 401, so the next call trades for a new one). */
var forgetToken = (entry) => saveToken(entry.url, void 0);
// packages/appos-cli/src/file-grant.ts
/**
* A CLI signed in to one file (appOS docs/oauth.md, "Device sign-in"): the device grant (RFC 8628) at the host's OAuth
* server, for a resource at the file's address (or under it, `…/<name>/api`), as appOS's own CLI client (`appos-cli`).
* The person approves on appOS's page, from any device, and nothing else of theirs is reached: no other file, and in
* this file only what is under the resource, with at most their role there. So an agent with no terminal and no
* browser can ask: it prints the link, its owner approves it, and it goes on.
*
* - `fileHost(url)`: whether the host of a URL signs CLIs in this way (its RFC 8414 metadata names a device
*   authorization endpoint, every endpoint on its own origin). The appOS cloud does; a personal host doesn't yet.
* - `signInToFile(resource, …)`: the device grant, start to end. `say` gets the line to show the person:
*   "Open <link> and confirm the code <code>. Waiting…".
* - `fileFetch(resource)`: a fetch for paths under the resource, with its token, renewed when due. A 401 on a token
*   that was good means the grant ended (revoked, the file renamed or moved, the person's access gone): `FileSignedOut`.
* - `signOutOfFile(resource)`: ends the grant at the host (RFC 7009) and forgets it here.
*
* Kept in `<config>/files/<hash of the resource>.json` (0600, its folder 0700): the token endpoint, the refresh token
* and the access token with its expiry. A refresh token rotates on every use, and one used twice ends the grant, so
* renewing runs under a lock (`<file>.lock`, an exclusive create holding the pid) and reads the file again inside it:
* two imports at once renew once.
*/
/** appOS's own client for CLIs (cloud/oauth.ts APPOS_CLIENTS). */
var CLI_CLIENT = "appos-cli";
var DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
var RENEW_BEFORE_MS = 3e5;
/** The file's grant ended, or there is none here: sign in again. */
var FileSignedOut = class extends Error {};
var fileOf = (resource) => join(configDir(), "files", `${createHash("sha256").update(resource).digest("hex").slice(0, 32)}.json`);
var kept = (resource) => {
	const k = readJson(fileOf(resource), null);
	return k?.resource === resource ? k : void 0;
};
/**
* Whether the host of `url` signs a CLI in to one file (its OAuth metadata names a device authorization endpoint), and
* its endpoints. Undefined for a host that doesn't, or doesn't answer as one: its own CLI sign-in is the way there.
*/
async function fileHost(url, fetcher = fetch) {
	const origin = new URL(url).origin;
	try {
		const res = await fetcher(`${origin}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" } });
		if (!res.ok) return void 0;
		const m = await res.json();
		const on = (u) => typeof u === "string" && URL.canParse(u) && new URL(u).origin === origin;
		if (m.issuer !== origin || !on(m.token_endpoint) || !on(m.device_authorization_endpoint)) return void 0;
		return {
			issuer: origin,
			token_endpoint: m.token_endpoint,
			device_authorization_endpoint: m.device_authorization_endpoint,
			...on(m.revocation_endpoint) && { revocation_endpoint: m.revocation_endpoint }
		};
	} catch {
		return;
	}
}
var form = (fields) => ({
	method: "POST",
	headers: {
		"content-type": "application/x-www-form-urlencoded",
		accept: "application/json"
	},
	body: new URLSearchParams(fields).toString()
});
var pause = (ms) => new Promise((done) => setTimeout(done, ms));
/**
* The device grant for `resource`, start to end: asks the host, tells the person (`say`) where to approve, and waits
* until they do (or deny, or the code expires: an Error saying so). `name` is the program, shown with this machine's
* name as the CLI's own words on appOS's page ("tracelake on mac-mini").
*/
async function signInToFile(resource, options) {
	const fetcher = options.fetcher ?? fetch;
	const sleep = options.sleep ?? pause;
	const meta = await fileHost(resource, fetcher);
	if (!meta) throw new Error(`${new URL(resource).origin} doesn't sign a CLI in to one file.`);
	const device = options.device ?? `${options.name} on ${hostname().split(".")[0]}`;
	const res = await fetcher(meta.device_authorization_endpoint, form({
		client_id: CLI_CLIENT,
		resource,
		device_name: device
	}));
	const started = await res.json().catch(() => ({}));
	if (!res.ok || typeof started.device_code !== "string") throw new Error(`${meta.issuer} didn't start the sign-in: ${String(started.error_description ?? started.error ?? res.status)}`);
	const link = String(started.verification_uri_complete ?? started.verification_uri);
	options.say(`Open ${link} and confirm the code ${String(started.user_code)}. Waiting…`);
	let interval = Math.max(1, Number(started.interval) || 5) * 1e3;
	const until = Date.now() + (Number(started.expires_in) || 1800) * 1e3;
	while (Date.now() < until) {
		await sleep(interval);
		const t = await fetcher(meta.token_endpoint, form({
			grant_type: DEVICE_GRANT,
			device_code: started.device_code,
			client_id: CLI_CLIENT
		}));
		const body = await t.json().catch(() => ({}));
		if (t.ok && typeof body.access_token === "string" && typeof body.refresh_token === "string") {
			writeJson(fileOf(resource), {
				resource,
				tokenEndpoint: meta.token_endpoint,
				...meta.revocation_endpoint && { revocationEndpoint: meta.revocation_endpoint },
				refresh: body.refresh_token,
				access: body.access_token,
				expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1e3
			});
			return;
		}
		if (body.error === "authorization_pending") continue;
		if (body.error === "slow_down") {
			interval += 5e3;
			continue;
		}
		if (body.error === "access_denied") throw new Error("The sign-in was declined.");
		if (body.error === "expired_token") break;
	}
	throw new Error("The code expired before anyone approved it. Start again.");
}
/** Holds `<file>.lock` while `work` runs: an exclusive create with this pid; one left by a dead process, or older than two minutes, is taken over. */
async function locked(file, work) {
	const lock = `${file}.lock`;
	mkdirSync(join(configDir(), "files"), {
		recursive: true,
		mode: 448
	});
	for (let tries = 0;; tries++) try {
		const fd = openSync(lock, "wx", 384);
		writeSync(fd, String(process.pid));
		closeSync(fd);
		break;
	} catch (error) {
		if (error.code !== "EEXIST" || tries > 600) throw error;
		let stale = false;
		try {
			const pid = Number(readFileSync(lock, "utf8"));
			stale = statSync(lock).mtimeMs < Date.now() - 12e4 || !alive(pid);
		} catch {
			stale = false;
		}
		if (stale) rmSync(lock, { force: true });
		else await pause(100);
	}
	try {
		return await work();
	} finally {
		rmSync(lock, { force: true });
	}
}
function alive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
}
/** The access token for `resource`, renewed when it has less than five minutes left (`force`: now). */
async function fileToken(resource, options = {}) {
	const fetcher = options.fetcher ?? fetch;
	const fresh = (k) => k?.access && (k.expiresAt ?? 0) - RENEW_BEFORE_MS > Date.now();
	const before = kept(resource);
	if (!before) throw new FileSignedOut("Not signed in to this file.");
	if (!options.force && fresh(before)) return before.access;
	const file = fileOf(resource);
	return locked(file, () => unstoppable(async () => {
		const k = kept(resource);
		if (!k) throw new FileSignedOut("Not signed in to this file.");
		if (fresh(k) && (!options.force || k.access !== before.access)) return k.access;
		const res = await fetcher(k.tokenEndpoint, form({
			grant_type: "refresh_token",
			refresh_token: k.refresh,
			client_id: CLI_CLIENT,
			resource
		}));
		const body = await res.json().catch(() => ({}));
		if (res.ok && typeof body.access_token === "string" && typeof body.refresh_token === "string") {
			writeJson(file, {
				...k,
				refresh: body.refresh_token,
				access: body.access_token,
				expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1e3
			});
			return body.access_token;
		}
		if (res.status === 400 || res.status === 401) {
			rmSync(file, { force: true });
			throw new FileSignedOut(`The host ended this sign-in (${String(body.error_description ?? body.error ?? res.status)}).`);
		}
		throw new Error(`${new URL(k.tokenEndpoint).origin} didn't renew the sign-in (${res.status}). Try again.`);
	}));
}
/** Whether this machine holds a sign-in to `resource`. */
var signedInToFile = (resource) => kept(resource) !== void 0;
/**
* A fetch for `<resource><path>` with its token. A 401 renews the token once and tries again; a second 401 is
* FileSignedOut (and the sign-in here is forgotten).
*/
function fileFetch(resource, fetcher = fetch) {
	return async (path, init = {}) => {
		for (let attempt = 0;; attempt++) {
			const token = await fileToken(resource, {
				fetcher,
				force: attempt > 0
			});
			const res = await fetcher(`${resource}${path}`, {
				...init,
				headers: {
					...init.headers,
					authorization: `Bearer ${token}`
				}
			});
			if (res.status !== 401) return res;
			if (attempt > 0) {
				rmSync(fileOf(resource), { force: true });
				throw new FileSignedOut("The file refused this sign-in: it was ended, or the file was renamed or moved.");
			}
		}
	};
}
// packages/appos-cli/src/args.ts
var Usage = class extends Error {};
// packages/appos-cli/src/address.ts
/**
* The address in a board URL: a path of a handle and a name at least, outside the host's /api/ (a CLI URL is under it)
* and the page's own /a/ (pageCliUrl; "a" is never a handle, which has 2 to 32 characters).
*/
function addressOf(url) {
	if (url.pathname.includes("/api/") || pageOf(url)) return void 0;
	return url.pathname.split("/").filter(Boolean).length >= 2 ? url.pathname : void 0;
}
/** The app's DID and the LiveWorker's id in the address bar of a file appOS opened: `/a/<DID>/<id>`. */
var pageOf = (url) => /^\/a\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
// packages/appos-cli/src/surface.ts
/**
* How the CLI reaches a file of any app (docs/appos-cli.md, "What moves, what stays the app's"): `GET <file>/agent`.
*   - `mcp`: the platform answers for a build that declares `appos.mcp` (docs/backend.md, "MCP"): the file's MCP
*     server, which this CLI calls at `<file>/mcp` with its sign-in (the file's CLI URL, which its app token covers).
*   - `cli`: the app answers itself: its commands at `cli` (a URL relative to the file's, or one on its origin), run as
*     `command`. The Board's (its Board module, cli.ts).
* The files attached here that aren't boards (boards.json, the Board module's) are in `files.json`, by command.
*/
var NOTHING_THERE = "No file at that address you can open.";
/** A file's app and CLI URL, from its CLI URL, the page's URL appOS opened it at, or its address (looked up as you). */
async function lookupFile(raw, fetcher = fetch) {
	let url;
	try {
		url = new URL(raw);
	} catch {
		throw new Usage(`Not a URL: ${raw.slice(0, 200)}`);
	}
	const host = url.origin;
	const cli = /^\/api\/cloud\/cli\/app\/([^/]+)\/actor\/([^/]+)\/?$/.exec(url.pathname);
	const page = /^\/a\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
	const found = cli ?? page;
	const make = (app, id) => {
		if (!app.startsWith("did:") || !/^[A-Za-z0-9._:-]+$/.test(id)) throw new Usage(NOTHING_THERE);
		return {
			url: `${host}/api/cloud/cli/app/${encodeURIComponent(app)}/actor/${id}`,
			app,
			id
		};
	};
	if (found) try {
		return make(decodeURIComponent(found[1]), decodeURIComponent(found[2]));
	} catch (error) {
		if (error instanceof Usage) throw error;
		throw new Usage(NOTHING_THERE);
	}
	const path = addressOf(url);
	if (!path) throw new Usage(NOTHING_THERE);
	const response = await fetcher(`${host}/api/cloud/cli/path?p=${encodeURIComponent(path)}`, { headers: {
		authorization: `Bearer ${await deviceToken(host, fetcher)}`,
		accept: "application/json"
	} });
	if (response.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: appos login ${host}`);
	if (response.status === 404) throw new Usage(NOTHING_THERE);
	if (!response.ok) throw new Error(`${host} didn't look the address up (${response.status}).`);
	const file = await response.json().catch(() => null);
	if (typeof file?.app !== "string" || typeof file.id !== "string") throw new Usage(NOTHING_THERE);
	return make(file.app, file.id);
}
// apps/tracelake/cli/tracelake.ts
var USAGE = `usage:
  tracelake login <link>        the Tracelake file to import into (its address: Tracelake's page shows the command)
  tracelake import [--since <14d|2026-11-20>] [--agent claude-code|antigravity-cli] [--machine <name>]
                                this machine's sessions' new bytes, newest first`;
/** The most raw bytes in one frame, and the most a frame may take compressed (appOS takes 1 MB a request). */
var FRAME_RAW = 8388608;
var FRAME_MAX = 1024e3;
var TAIL = 4096;
var LEVEL = 9;
/** An Antigravity conversation changed this recently is still running: its store waits for the next run. */
var SETTLE_MS = 12e4;
/** The agents' stores on this machine. */
function stores(env = process.env, home = homedir()) {
	return [{
		agent: "claude-code",
		root: join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "projects")
	}, {
		agent: "antigravity-cli",
		root: join(home, ".gemini", "antigravity-cli")
	}];
}
function walk(dir, out, depth = 0) {
	let entries;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const e of entries) {
		const p = join(dir, e.name);
		if (e.isDirectory() && depth < 12) walk(p, out, depth + 1);
		else if (e.isFile()) out.push(p);
	}
	return out;
}
/** The session files in a store, by its converter. Antigravity keeps more than sessions; only its sessions' folders are walked. */
function find(store) {
	const converter = converters[store.agent];
	const top = store.agent === "antigravity-cli" ? ["conversations", "brain"].map((d) => join(store.root, d)) : [store.root];
	const out = [];
	for (const abs of top.flatMap((d) => walk(d, []))) {
		const path = relative(store.root, abs).split(sep).join("/");
		const role = converter.roleOf(path);
		if (!role) continue;
		let st;
		try {
			st = statSync(abs);
		} catch {
			continue;
		}
		out.push({
			agent: store.agent,
			path,
			abs,
			size: st.size,
			mtime: st.mtimeMs,
			session: role.session,
			log: path.endsWith(".jsonl"),
			main: role.role === "main"
		});
	}
	return out;
}
/** Sessions newest first (by their files' latest change), each its main file first; only those active since `since`. */
function sessionsOf(files, since = 0) {
	const by = /* @__PURE__ */ new Map();
	for (const f of files) {
		const k = `${f.agent}\n${f.session}`;
		by.set(k, [...by.get(k) ?? [], f]);
	}
	const latest = (fs) => Math.max(...fs.map((f) => f.mtime));
	return [...by.values()].filter((fs) => latest(fs) >= since).sort((a, b) => latest(b) - latest(a)).map((fs) => fs.sort((a, b) => Number(b.main) - Number(a.main) || a.path.localeCompare(b.path)));
}
function read(abs, start, length) {
	const buf = Buffer.alloc(length);
	const fd = openSync(abs, "r");
	try {
		let n = 0;
		while (n < length) {
			const got = readSync(fd, buf, n, length - n, start + n);
			if (!got) break;
			n += got;
		}
		return n === length ? buf : buf.subarray(0, n);
	} finally {
		closeSync(fd);
	}
}
/** Where a log's last complete line ends: the bytes the importer may send of it now. */
function completeLength(abs, size) {
	for (let end = size; end > 0;) {
		const start = Math.max(0, end - 65536);
		const nl = read(abs, start, end - start).lastIndexOf(10);
		if (nl !== -1) return start + nl + 1;
		end = start;
	}
	return 0;
}
var tailHash = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** Where to start sending a file from, given what the Tracelake file holds of it: past what is held, or 0 to send it whole. */
function startOf(file, limit, held) {
	if (!held || held.size === 0 || held.size > limit) return 0;
	const from = Math.max(0, held.size - TAIL);
	return tailHash(read(file.abs, from, held.size - from)) === held.tail ? held.size : 0;
}
/** The next frame of [start, limit): raw bytes cut at a line end where the file is a log, compressed under FRAME_MAX. */
function nextFrame(file, start, limit) {
	let want = Math.min(FRAME_RAW, limit - start);
	for (;;) {
		const raw = read(file.abs, start, want);
		let cut = raw.length;
		if (file.log && start + raw.length < limit) {
			const nl = raw.lastIndexOf(10);
			if (nl !== -1) cut = nl + 1;
		}
		const frame = zstdCompressSync(raw.subarray(0, cut), { params: {
			[constants.ZSTD_c_compressionLevel]: LEVEL,
			[constants.ZSTD_c_contentSizeFlag]: 1
		} });
		if (frame.length <= 1024e3 || cut <= 4096) return {
			raw: cut,
			frame
		};
		want = Math.max(4096, Math.floor(cut / 2));
	}
}
var Full = class extends Error {};
/** The raw bytes past what the file holds, over every session since `since`: what a full file still lacks room for. */
function pendingRaw(files, held, since) {
	let n = 0;
	for (const session of sessionsOf(files, since)) for (const f of session) n += Math.max(0, f.size - (held.get(`${f.agent}\n${f.path}`)?.size ?? 0));
	return n;
}
/**
* Sends every file's new bytes, sessions newest first. Stops at the first refusal that says the Tracelake file is full
* (Report.full); any other failure throws, and a rerun resumes.
*/
async function importAll(remote, files, options) {
	const say = options.say ?? (() => {});
	const now = options.now ?? Date.now();
	const { files: heldList } = await remote.held(options.machine);
	const held = new Map(heldList.map((h) => [`${h.agent}\n${h.path}`, h]));
	const report = {
		sessions: 0,
		files: 0,
		changed: 0,
		raw: 0,
		sent: 0,
		frames: 0,
		skipped: 0
	};
	for (const session of sessionsOf(files, options.since)) {
		report.sessions++;
		let sessionRaw = 0;
		for (const file of session) {
			report.files++;
			if (file.agent === "antigravity-cli" && now - Math.max(...session.map((f) => f.mtime)) < SETTLE_MS) {
				report.skipped++;
				continue;
			}
			const limit = file.log ? completeLength(file.abs, file.size) : file.size;
			let start = startOf(file, limit, held.get(`${file.agent}\n${file.path}`));
			if (start >= limit) continue;
			report.changed++;
			for (let guard = 0; start < limit && guard < 1e5; guard++) {
				const { raw, frame } = nextFrame(file, start, limit);
				let answer;
				try {
					answer = await remote.append(options.machine, file, start, frame);
				} catch (error) {
					if (error instanceof Full) {
						report.full = error.message;
						report.left = pendingRaw(files, held, options.since);
						return report;
					}
					throw error;
				}
				if ("offset" in answer) {
					start = startOf(file, limit, answer.offset ? {
						size: answer.offset,
						tail: await heldTail(remote, options.machine, file)
					} : void 0);
					continue;
				}
				start += raw;
				report.frames++;
				report.raw += raw;
				report.sent += frame.length;
				sessionRaw += raw;
			}
		}
		if (sessionRaw) say(`${session[0].agent} ${session[0].session.slice(0, 8)} ${projectOf(session[0])}: +${mb(sessionRaw)}`);
	}
	return report;
}
/** The tail hash the file holds for one file, asked again after it refused an offset. */
async function heldTail(remote, machine, file) {
	const { files } = await remote.held(machine);
	return files.find((h) => h.agent === file.agent && h.path === file.path)?.tail ?? "";
}
var projectOf = (f) => f.agent === "claude-code" ? f.path.split("/")[0].replace(/^-+/, "").split("-").slice(-2).join("-") : "antigravity";
var mb = (n) => `${(n / 1e6).toFixed(n < 1e7 ? 2 : 0)} MB`;
/** The Tracelake file at its CLI URL, signed in as the appOS CLI is: its routes over HTTP. */
function remoteAt(url, fetcher = fetch) {
	const entry = {
		url,
		name: "tracelake"
	};
	return remoteOver(async (path, init = {}) => {
		for (let attempt = 0;; attempt++) {
			const token = await bearer(entry, fetcher);
			const res = await fetcher(`${url}${path}`, {
				...init,
				headers: {
					...init.headers,
					authorization: `Bearer ${token}`
				}
			});
			if (res.status === 401 && attempt === 0) {
				forgetToken(entry);
				continue;
			}
			return res;
		}
	});
}
/** The file's routes over any way of calling them (`call` sends a request to one of its paths): what each answer means. */
function remoteOver(call) {
	const fail = async (res) => {
		const body = await res.json().catch(() => ({}));
		return /* @__PURE__ */ new Error(`Tracelake answered ${res.status}${body.message ? `: ${body.message}` : ""}`);
	};
	return {
		async held(machine) {
			const res = await call(`/api/files?machine=${encodeURIComponent(machine)}`);
			if (!res.ok) throw await fail(res);
			return await res.json();
		},
		async append(machine, file, offset, frame) {
			const res = await call(`/api/append?${new URLSearchParams({
				machine,
				agent: file.agent,
				path: file.path,
				offset: String(offset)
			})}`, {
				method: "POST",
				headers: { "content-type": "application/zstd" },
				body: new Uint8Array(frame)
			});
			if (res.status === 409) return { offset: Number((await res.json()).size ?? 0) };
			if (res.status === 507) throw new Full((await res.json().catch(() => ({}))).message ?? "The Tracelake file is full.");
			if (!res.ok) throw await fail(res);
			return await res.json();
		}
	};
}
var configFile = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "tracelake", "config.json");
function die(message, code = 1) {
	process.stderr.write(`${message}\n`);
	process.exit(code);
}
var signInFirst = (url) => `Not signed in to this Tracelake file. Sign in again: tracelake login ${url}`;
/** The Tracelake file at `resource` (`<address>/api`), signed in to that file alone (file-grant.ts). */
var remoteOfFile = (resource, fetcher = fetch) => {
	const call = fileFetch(resource, fetcher);
	return remoteOver((path, init) => call(path.replace(/^\/api/, ""), init));
};
/** A file's address on its host: a path of a handle and a name at least, outside /api/ and the page's /a/ and /apps/. */
var addressIn = (url) => {
	const parts = url.pathname.split("/").filter(Boolean);
	return parts.length >= 2 && ![
		"api",
		"a",
		"apps"
	].includes(parts[0]) && !url.search && !url.hash ? `${url.origin}/${parts.join("/")}` : void 0;
};
/** `--since 14d` (days or hours ago) or a date: the time in ms. */
function sinceOf(text, now = Date.now()) {
	const m = /^(\d+)([dh])$/.exec(text);
	if (m) return now - Number(m[1]) * (m[2] === "d" ? 864e5 : 36e5);
	const t = Date.parse(text);
	if (!Number.isFinite(t)) die(`--since is like 14d, 12h or 2026-11-20, not ${JSON.stringify(text)}.`, 2);
	return t;
}
/** `tracelake login <link>`: the file at the link, signed in to as the appOS CLI signs in, saved as the one to import into. */
async function login(raw) {
	if (!URL.canParse(raw)) die("That isn't a link: tracelake login <the file's address> (Tracelake's page shows the whole command).", 2);
	const say = (line) => process.stdout.write(`${line}\n`);
	const url = new URL(raw);
	if (/^\/apps\/[^/]+\/?$/.test(url.pathname)) die("That is appOS's link to an open tab, which only your browser knows. Copy the command from Tracelake's page instead: it names the file by its address.", 2);
	const address = addressIn(url);
	if (address && await fileHost(address)) return loginToFile(address, say);
	const signingIn = async (at, work) => {
		try {
			return await work();
		} catch (error) {
			if (!(error instanceof SignedOut)) throw error;
			await signIn(at, say);
			return work();
		}
	};
	let found;
	try {
		found = await signingIn(hostOf(raw), () => lookupFile(raw));
	} catch (error) {
		die(error instanceof Error ? error.message : String(error), error instanceof SignedOut ? 1 : 2);
	}
	const remote = remoteAt(found.url);
	await signingIn(signInAt(found.url), () => remote.held(machineName())).catch((error) => die(`That file didn't answer as a Tracelake: ${error instanceof Error ? error.message : String(error)}`));
	const config = configFile();
	mkdirSync(dirname(config), { recursive: true });
	writeFileSync(config, `${JSON.stringify({ file: found.url }, null, 2)}\n`, { mode: 384 });
	const user = await (await auth(found.url)).whoami();
	say(`Signed in${user ? ` as ${userName(user)}` : ""}: tracelake imports into ${found.url}.`);
}
/**
* `tracelake login <address>` on a host that signs a CLI in to one file (the appOS cloud): the device grant for the
* file's /api (file-grant.ts), unless this machine holds one that still works; then the file is checked as a Tracelake
* and kept as the one to import into.
*/
async function loginToFile(address, say) {
	const resource = `${address}/api`;
	const remote = remoteOfFile(resource);
	if (!(signedInToFile(resource) && await remote.held(machineName()).then(() => true, () => false))) try {
		await signInToFile(resource, {
			name: "tracelake",
			say
		});
	} catch (error) {
		die(error instanceof Error ? error.message : String(error));
	}
	await remote.held(machineName()).catch((error) => die(`That file didn't answer as a Tracelake: ${error instanceof Error ? error.message : String(error)}`));
	const config = configFile();
	mkdirSync(dirname(config), { recursive: true });
	writeFileSync(config, `${JSON.stringify({
		file: resource,
		grant: "file"
	}, null, 2)}\n`, { mode: 384 });
	say(`Signed in to this file only: tracelake imports into ${address}. Run: tracelake import`);
}
var machineName = () => hostname().split(".")[0].replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64) || "machine";
async function run(flags) {
	let file;
	let grant;
	try {
		({file, grant} = JSON.parse(readFileSync(configFile(), "utf8")));
	} catch {
		file = void 0;
	}
	if (typeof file !== "string" || !file) die("tracelake needs the file to import into first: tracelake login <its address> (Tracelake's page shows the command).");
	const own = grant === "file";
	const again = own ? file.replace(/\/api$/, "") : file;
	const machine = flags.machine ?? machineName();
	const agents = flags.agent ? [flags.agent] : Object.keys(converters);
	for (const a of agents) if (!converters[a]) die(`--agent is one of ${Object.keys(converters).join(", ")}.`, 2);
	const local = stores().filter((s) => agents.includes(s.agent)).flatMap(find);
	const started = Date.now();
	const say = (line) => process.stdout.write(`${line}\n`);
	const remote = own ? remoteOfFile(file) : remoteAt(file);
	let report;
	try {
		report = await importAll(remote, local, {
			machine,
			...flags.since && { since: sinceOf(flags.since) },
			say
		});
	} catch (error) {
		if (error instanceof SignedOut || error instanceof FileSignedOut) die(signInFirst(again));
		die(`Import stopped (run it again to resume): ${error instanceof Error ? error.message : String(error)}`);
	}
	const { stored, blobs } = await remote.held(machine);
	say(`${report.sessions} sessions, ${report.files} files on ${machine}: ${report.changed} had new bytes, ${mb(report.raw)} raw sent as ${mb(report.sent)} in ${report.frames} frames, ${Math.round((Date.now() - started) / 1e3)} s.${report.skipped ? ` ${report.skipped} files of active Antigravity conversations wait for the next run.` : ""} The Tracelake file holds ${mb(stored)} in ${blobs} files.`);
	if (report.full) {
		const left = report.left ? ` About ${mb(report.left)} raw (roughly ${mb(report.left / 5)} stored) is still to send.` : "";
		die(`Stopped: ${report.full}${left} It stays on this machine; the file's owner can give the file more room on its page in appOS (Make room), and the next run goes on from here.`);
	}
}
async function main(argv) {
	const words = [];
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "-h" || a === "--help" || a === "help") return void process.stdout.write(`${USAGE}\n`);
		const [flag, inline] = a.startsWith("--") ? a.slice(2).split(/=(.*)/s) : [];
		if (flag && [
			"since",
			"agent",
			"machine"
		].includes(flag)) flags[flag] = inline ?? argv[++i] ?? die(USAGE, 2);
		else if (a.startsWith("--")) die(`tracelake doesn't take ${a}.\n${USAGE}`, 2);
		else words.push(a);
	}
	if (words[0] === "login" && words.length === 2 && !Object.keys(flags).length) return login(words[1]);
	if (words[0] === "import" && words.length === 1) return run(flags);
	die(USAGE, 2);
}
if (import.meta.main) {
	process.stdout.on("error", (e) => process.exit(e.code === "EPIPE" || e.code === "ENOTCONN" ? 0 : 1));
	await main(process.argv.slice(2));
}
export { FRAME_MAX, FRAME_RAW, Full, completeLength, find, importAll, nextFrame, remoteAt, remoteOver, sessionsOf, sinceOf, startOf, stores, tailHash };
