import { canWrite, type AltoClaims, type FileEvents } from "@alto-os/sdk/statewire";
import { resource } from "@assistant-ui/tap";
import { useEffect } from "react";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { applyEdit, change, edited, type Edit } from "../../shared/edit";
import { shortcut, type Library } from "../../shared/model";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

interface ShortcutFile {
  read(): Library;
  write(library: Library): void;
  events: FileEvents;
  atomic: Atomic;
}

const REV = { type: "integer", description: "The revision returned by list. If it changed, read the file again." } as const;
const DEFINITION: Record<string, unknown> = shortcut.toJSONSchema();

export const ShortcutsHost = resource((file: ShortcutFile) => {
  const [state, ctl] = useStatewireState<Library>(() => file.read());
  const changed = useMcpEvent({
    description: "The library changed. Use list to read the new definitions.",
    // Not the new revision: save and remove would take it for having read the library (alto-ui/as-seen).
    payload: { type: "object", properties: {} },
  });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    edit(input: Edit) {
      if (!canWrite(this)) throw new StatewireReject("Only owners and editors can change shortcuts.", { code: "forbidden" });
      if (input?.kind === "moveIn" && !(this.caller.claims as AltoClaims).roles.includes("owner"))
        throw new StatewireReject("Only the owner can move shortcuts from this device.", { code: "forbidden" });
      let next: Library;
      try {
        next = edited(state, input);
      } catch (e) {
        throw new StatewireReject((e as Error).message, { code: "invalid-edit" });
      }
      if (next.rev !== state.rev) {
        file.write(next);
        applyEdit(state, input);
        state.rev = next.rev;
        file.events.emit("changed", {}, this.caller);
      }
      return { rev: next.rev };
    },
  }));

  function current(id: string, rev: number) {
    if (rev !== state.rev) throw new StatewireReject("The library changed. Call list and review the latest shortcut first.", { code: "stale" });
    return state.shortcuts.find((s) => s.id === id);
  }

  const mcp = useMcpServer({
    name: "shortcuts",
    instructions:
      "Use list before save or remove. A shortcut transforms a saved note or asks for one at run time. Only a person runs it on the page. Never put private run-time input into the file. Ask before adding an AI step.",
    tools: {
      list: tool({
        description: "Returns the library revision and saved shortcuts, including saved notes. Run-time notes and results stay on the page.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ rev: state.rev, shortcuts: state.shortcuts }),
      }),
      save: tool({
        description:
          "Save one complete shortcut. Use a new id to add one or an existing id to edit. Leave input empty when ask is true. Returns the new revision.",
        parameters: { type: "object", properties: { rev: REV, shortcut: DEFINITION }, required: ["rev", "shortcut"], additionalProperties: false },
        execute: ({ rev, shortcut: value }, { caller }) => {
          const parsed = shortcut.safeParse(value);
          if (!parsed.success) throw new StatewireReject("Send a complete shortcut matching the schema.", { code: "invalid" });
          const { id, ...values } = parsed.data;
          const before = current(id, rev);
          if (!before) return commands.as(caller).edit({ kind: "add", shortcut: parsed.data });
          if (before.ask && values.ask === undefined) values.ask = false;
          return commands.as(caller).edit(change(before, values));
        },
      }),
      remove: tool({
        description: "Remove a shortcut and its saved note for everyone. Returns the library revision.",
        parameters: { type: "object", properties: { rev: REV, id: { type: "string" } }, required: ["rev", "id"], additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: ({ rev, id }, { caller }) => {
          const before = current(id, rev);
          if (!before) throw new StatewireReject("No such shortcut. Call list to see the file.", { code: "not-found" });
          return commands.as(caller).edit({ kind: "remove", before });
        },
      }),
    },
    events: { changed },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});
