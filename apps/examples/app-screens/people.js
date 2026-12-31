import { DurableObject } from "cloudflare:workers";

const roles = [
  { id: "r_1", title: "Engineer" },
  { id: "r_2", title: "Designer" },
];

const people = [
  { id: "c_12", name: "Iris Bell", roleId: "r_1" },
  { id: "c_25", name: "Sam Finch", roleId: "r_2" },
  { id: "c_31", name: "Ari Vale", roleId: "r_1" },
  { id: "c_32", name: "Mina Reed", roleId: "r_1" },
  { id: "c_33", name: "Bo Moss", roleId: "r_1" },
  { id: "c_34", name: "Nell Lake", roleId: "r_1" },
  { id: "c_35", name: "Kit Gale", roleId: "r_1" },
];

export class People extends DurableObject {
  list() {
    return people.map(person => this.candidate(person.id));
  }

  candidate(id) {
    if (!["owner", "editor", "viewer"].includes(this.env.alto.caller()?.role)) throw new Error("No access");
    const person = people.find(p => p.id === id);
    if (!person) return null;
    const role = roles.find(r => r.id === person.roleId);
    return { id, name: person.name, role: role.title, step: this.ctx.storage.kv.get(id) ?? "new" };
  }

  interview(id) {
    if (!["owner", "editor"].includes(this.env.alto.caller()?.role)) throw new Error("View only");
    if (!this.candidate(id)) throw new Error("Not found");
    this.ctx.storage.kv.put(id, "interview");
    return { id, step: "interview" };
  }

  role(id) {
    if (!["owner", "editor", "viewer"].includes(this.env.alto.caller()?.role)) throw new Error("No access");
    const role = roles.find(r => r.id === id);
    if (!role) return null;
    const names = people.filter(p => p.roleId === id).map(p => p.name);
    return { ...role, state: this.ctx.storage.kv.get(id) ?? "open", people: names };
  }

  pause(id) {
    if (!["owner", "editor"].includes(this.env.alto.caller()?.role)) throw new Error("View only");
    if (!this.role(id)) throw new Error("Not found");
    this.ctx.storage.kv.put(id, "paused");
    return { id, state: "paused" };
  }
}
