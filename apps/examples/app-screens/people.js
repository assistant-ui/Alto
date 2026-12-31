import { DurableObject } from "cloudflare:workers";

const people = [
  { id: "c_12", name: "Iris Bell", role: "Engineer" },
  { id: "c_25", name: "Sam Finch", role: "Designer" },
  { id: "c_31", name: "Ari Vale", role: "Engineer" },
  { id: "c_32", name: "Mina Reed", role: "Engineer" },
  { id: "c_33", name: "Bo Moss", role: "Engineer" },
  { id: "c_34", name: "Nell Lake", role: "Engineer" },
  { id: "c_35", name: "Kit Gale", role: "Engineer" },
];

export class People extends DurableObject {
  list() {
    return people.map(person => this.candidate(person.id));
  }

  candidate(id) {
    if (!["owner", "editor", "viewer"].includes(this.env.alto.caller()?.role)) throw new Error("No access");
    const person = people.find(p => p.id === id);
    if (!person) return null;
    return { ...person, step: this.ctx.storage.kv.get(id) ?? "new" };
  }

  /** `request` is the card it was pressed in. Pressed again there, it changes nothing and gives the first result. */
  interview(id, request) {
    if (!["owner", "editor"].includes(this.env.alto.caller()?.role)) throw new Error("View only");
    if (!this.candidate(id)) throw new Error("Not found");
    const first = request && this.ctx.storage.kv.get("request:" + request);
    if (first) return first;
    const result = { step: "interview" };
    this.ctx.storage.kv.put(id, result.step);
    if (request) this.ctx.storage.kv.put("request:" + request, result);
    return result;
  }
}
