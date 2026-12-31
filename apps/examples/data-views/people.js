import { DurableObject } from "cloudflare:workers";

const people = [
  { id: "c_12", name: "Iris Bell", role: "Engineer" },
  { id: "c_25", name: "Sam Finch", role: "Designer" },
];

export class People extends DurableObject {
  candidate(id) {
    const role = this.env.alto.caller()?.role;
    if (!["owner", "editor", "viewer"].includes(role)) throw new Error("No access");
    const person = people.find(p => p.id === id);
    return person ? { ...person, step: this.ctx.storage.kv.get(id) ?? "new" } : null;
  }

  interview(id) {
    if (!["owner", "editor"].includes(this.env.alto.caller()?.role)) throw new Error("View only");
    if (!this.candidate(id)) throw new Error("Not found");
    this.ctx.storage.kv.put(id, "interview");
    return { id, step: "interview" };
  }
}
