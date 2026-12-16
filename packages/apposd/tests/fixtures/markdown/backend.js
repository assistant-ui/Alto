import { DurableObject as e } from "cloudflare:workers";
// apps/markdown/backend/index.ts
var t = 921600, n = class extends e {
	read() {
		return {
			text: this.ctx.storage.kv.get("text") ?? "",
			rev: this.ctx.storage.kv.get("rev") ?? 0
		};
	}
	write(e) {
		let n = this.env.appos.identity.roles;
		if (!n.includes("owner") && !n.includes("editor")) throw Error("Only the document's owner and editors change it.");
		if (typeof e != "string") throw Error("A document is text.");
		if (new TextEncoder().encode(e).length > t) throw Error(`A document holds at most ${t / 1024} KB.`);
		let r = (this.ctx.storage.kv.get("rev") ?? 0) + 1;
		return this.ctx.storage.kv.put("text", e), this.ctx.storage.kv.put("rev", r), { rev: r };
	}
	title() {
		return /^#[ \t]+(.+?)[ \t#]*$/m.exec(this.ctx.storage.kv.get("text") ?? "")?.[1]?.trim() || void 0;
	}
};
export { n as Doc };
