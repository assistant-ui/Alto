// A registry file's Statewire host: the components a team added, for the page and for agents (MCP), in the file's SQLite.
//
//   State   { components }                  in the order they were added
//   Tools   below: each says itself what it does and takes
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { asSeen, notDone } from "alto-ui/as-seen";
import { Once } from "alto-ui/once-host";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { tool, useMcpServer } from "statewire/mcp";
import { elsewhere } from "../../../shared/mcp";
import { draftOf, EXAMPLE, lostNote, MAX, nameFor, sizeOf, type Component, type Draft } from "../../shared/item";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

export type State = { components: Component[] };
export type Commands = {
  /**
   * `id`: the page's, so a press sent again adds one component, and `n` which press of it this is (alto-ui/once). Sent
   * again with something else in it, the component is as it was sent last, until somebody saves or removes it.
   */
  add(id: string, draft: Draft, n?: number): { name: string; version: number };
  save(id: string, version: number, draft: Draft): { version: number };
  /** `saw`: its version for whoever removes it (alto-ui/as-seen); one saved since stays. */
  remove(id: string, saw?: number): { removed: string };
};

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's components, in its SQLite. */
export class Store {
  readonly #sql: Sql;
  readonly once: Once;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS components (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE, title TEXT NOT NULL, about TEXT NOT NULL, files TEXT NOT NULL, version INTEGER NOT NULL)`);
    this.once = new Once(sql);
  }

  all(): Component[] {
    return this.#sql(`SELECT * FROM components ORDER BY seq`).map((r) => ({ id: String(r.id), name: String(r.name), title: String(r.title), about: String(r.about), files: JSON.parse(String(r.files)), version: Number(r.version) }));
  }

  named(name: string): Component | undefined {
    return this.all().find((c) => c.name === name);
  }

  add(c: Component) {
    this.#sql(`INSERT INTO components (id, name, title, about, files, version) VALUES (?, ?, ?, ?, ?, ?)`, c.id, c.name, c.title, c.about, JSON.stringify(c.files), c.version);
  }

  save(c: Component) {
    this.#sql(`UPDATE components SET name = ?, title = ?, about = ?, files = ?, version = ? WHERE id = ?`, c.name, c.title, c.about, JSON.stringify(c.files), c.version, c.id);
  }

  remove(id: string) {
    this.#sql(`DELETE FROM components WHERE id = ?`, id);
  }
}

const refuse = (text: string, code: string) => new StatewireReject(text, { code });
const checked = (draft: unknown): Draft => {
  try {
    return draftOf(draft);
  } catch (e) {
    throw refuse(e instanceof Error ? e.message : String(e), "bad-component");
  }
};

const FIELDS = {
  title: { type: "string", description: `What people call it, up to ${MAX.title} characters.` },
  about: { type: "string", description: `When to use it, up to ${MAX.about} characters.` },
  files: {
    type: "array",
    description: `Its code: React, in TypeScript or JavaScript, with CSS files if it has any. Files import each other by relative paths. ${EXAMPLE} is optional and isn't installed: JSX that uses what the files export, such as <Button>Save</Button>, to show it. An icon is one .svg file by itself.`,
    items: { type: "object", properties: { path: { type: "string", description: "Such as button.tsx." }, text: { type: "string" } }, required: ["path", "text"], additionalProperties: false },
  },
} as const;

const RegistryHost = resource((file: { store: Store; atomic: Atomic }) => {
  const { store } = file;
  const [state, ctl] = useStatewireState<State>(() => ({ components: store.all() }));
  const room = (files: Draft["files"], but?: string) => {
    if (state.components.reduce((sum, c) => sum + (c.id === but ? 0 : sizeOf(c.files)), sizeOf(files)) > MAX.all) throw refuse("This registry is full. Remove a component first, or start another registry.", "full");
  };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    add(id: string, draft: Draft, n?: number) {
      if (!canWrite(this)) throw refuse("Only the registry's owner and editors add components.", "forbidden");
      if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id)) throw refuse("A component's id is 1 to 64 letters, digits, - or _.", "bad-component");
      const made = checked(draft);
      if (!store.once.newest(id, n)) throw refuse("What was sent later came first.", "overtaken");
      const component = { ...made, id, name: nameFor(made.title, state.components.filter((c) => c.id !== id).map((c) => c.name)), version: Math.floor(Date.now() / 1000) };
      const first = () => {
        if (state.components.some((c) => c.id === id)) throw refuse("That id is taken. Send a new one.", "already");
        if (state.components.length >= MAX.components) throw refuse(`A registry holds at most ${MAX.components} components.`, "full");
        room(made.files);
        store.add(component);
        state.components.push(component);
        return { name: component.name, version: component.version };
      };
      return store.once.do(id, made, first, (added) => {
        const i = state.components.findIndex((c) => c.id === id);
        // "already": the page sends the next one with an id of its own, so it is added beside this one.
        if (state.components[i]?.version !== added.version) throw refuse(`This was added before you changed it, and somebody ${i < 0 ? "removed" : "saved"} it since. Add it again to keep yours as a new one.`, "already");
        room(made.files, id);
        // One up, so that whoever has the first one open doesn't save over this.
        component.version = added.version + 1;
        store.save(component);
        state.components[i] = component;
        return { name: component.name, version: component.version };
      });
    },
    save(id: string, version: number, draft: Draft) {
      if (!canWrite(this)) throw refuse("Only the registry's owner and editors change components.", "forbidden");
      const i = state.components.findIndex((c) => c.id === id);
      const was = state.components[i];
      if (!was) throw refuse("Somebody removed this component.", "not-found");
      const made = checked(draft);
      const same = was.title === made.title && was.about === made.about && JSON.stringify(was.files) === JSON.stringify(made.files);
      // The same save sent twice, too.
      if (same) return { version: was.version };
      if (was.version !== version) throw refuse("Somebody else saved this component. Read it again, then save.", "stale");
      room(made.files, id);
      const component = { ...made, id, name: was.name, version: version + 1 };
      store.save(component);
      state.components[i] = component;
      return { version: component.version };
    },
    remove(id: string, saw?: number) {
      if (!canWrite(this)) throw refuse("Only the registry's owner and editors remove components.", "forbidden");
      const there = state.components.find((c) => c.id === id);
      if (there && !asSeen(there.version, saw)) throw refuse("Someone has changed that component since, so it stays.", "changed");
      store.remove(String(id));
      state.components = state.components.filter((c) => c.id !== id);
      return { removed: id };
    },
  }));

  const named = (name: unknown) => {
    const found = state.components.find((c) => c.name === name);
    if (!found) throw refuse("There is no component of that name. list has them all.", "not-found");
    return found;
  };
  const mcp = useMcpServer({
    name: "registry",
    instructions: "A team's React components and icons, which people install with shadcn's command. list names them, read gives one's code, add adds one, save changes one, remove removes one for everyone.",
    tools: {
      list: tool({
        description: "The registry's components, without their code: read has it, and the version that save and remove ask for.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ components: state.components.map(({ name, title, about }) => ({ name, title, about })) }),
      }),
      read: tool({
        description: "One component by its name: its title, note, files and version.",
        parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
        annotations: { readOnlyHint: true },
        execute: ({ name }) => {
          const { id: _, ...component } = named(name);
          return component;
        },
      }),
      add: elsewhere({ name: "The title makes the name. To change a component that is here, use save.", version: "add always adds a component. save changes one that is here." }, tool({
        description: "Adds a component. Answers the name it installs as, made from its title, and its version. A note names any import missing from its files.",
        parameters: { type: "object", properties: FIELDS, required: ["title", "files"], additionalProperties: false },
        execute: async ({ title, about, files }, { caller }) => {
          const draft = { title, about: about ?? "", files: files as Draft["files"] };
          const added = await commands.as(caller).add(crypto.randomUUID(), draft);
          const note = lostNote(draft.files);
          return note ? { ...added, note } : added;
        },
      })),
      save: tool({
        description: "Replaces a component's title, note and all its files. Send the version read gave you: it is refused where somebody saved it since. Answers the new version. Its name stays. A note names any import missing from its files.",
        parameters: { type: "object", properties: { name: { type: "string" }, version: { type: "integer" }, ...FIELDS }, required: ["name", "version", "title", "files"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ name, version, title, about, files }, { caller }) => {
          const was = named(name);
          // Without its note a save is of the note there is, so only over the version that was read: not even one sent again.
          if (about === undefined && version !== was.version) throw refuse("Somebody else saved this component. Read it again, then save.", "stale");
          const draft = { title, about: about ?? was.about, files: files as Draft["files"] };
          const saved = await commands.as(caller).save(was.id, version, draft);
          const note = lostNote(draft.files);
          return note ? { ...saved, note } : saved;
        },
      }),
      remove: tool({
        description: "Removes a component by its name, for everyone on the file. Send the version read, add or save gave you: it is refused where somebody saved it since, with what it is now. One already gone answers as removed.",
        parameters: { type: "object", properties: { name: { type: "string" }, version: { type: "integer" } }, required: ["name", "version"], additionalProperties: false },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: async ({ name, version }, { caller }) => {
          const there = state.components.find((c) => c.name === name);
          if (there && version !== there.version) {
            const { title, about, files } = there;
            throw refuse(notDone({ what: there.name, named: version, now: there.version, by: "version", text: JSON.stringify({ title, about, files }, null, 1) }), "stale");
          }
          await commands.as(caller).remove(there?.id ?? "");
          return { removed: name };
        },
      }),
    },
  });
  return { state, commands, mcp };
});

export const registryHost = (file: { store: Store; atomic: Atomic }, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => RegistryHost(file), env, sql);
