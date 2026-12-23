import { DurableObject } from "cloudflare:workers";
import { examples, readShortcuts, type Library } from "../src/model.ts";

type Env = { alto: { identity: { roles: readonly string[] } } };

export class Shortcuts extends DurableObject<Env> {
  read(): Library {
    return this.ctx.storage.kv.get<Library>("library") ?? { rev: 0, shortcuts: examples };
  }

  save(shortcuts: unknown, rev: number): number {
    const { roles } = this.env.alto.identity;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the file’s owner and editors can save shortcuts.");
    if (rev !== this.read().rev) throw new Error("This library changed elsewhere. Export your edits, then reload to see the latest version.");
    this.ctx.storage.kv.put("library", { shortcuts: readShortcuts(shortcuts), rev: rev + 1 });
    return rev + 1;
  }
}
