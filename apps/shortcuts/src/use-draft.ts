import { errorText as message } from "alto-ui/error-text";
import type { Toast } from "alto-ui/kit";
import { useState } from "react";
import { change, edited, type Edit } from "../shared/edit";
import { MAX_INPUT, type Library, type Shortcut } from "../shared/model";

type Values = Partial<Omit<Shortcut, "id">>;
/** Each unsaved field keeps the value it had when typing in it began. */
type Draft = { base: Shortcut; values: Values; problem?: string };
export type Report = (toast?: Toast) => void;
export type SendEdit = (input: Edit, recover?: Shortcut | ((reason: string) => void), leaving?: boolean) => Promise<boolean>;

function originalValues(base: Shortcut, values: Values) {
  return Object.fromEntries(Object.keys(values).map((key) => [key, base[key as keyof Values]]));
}

/** The drafts with `draft` in place of its shortcut's last one, or without it once it holds nothing. */
function put(all: Draft[], draft: Draft) {
  return [...all.filter((d) => d.base.id !== draft.base.id), ...(Object.keys(draft.values).length ? [draft] : [])];
}

export function useLibraryDrafts({
  state,
  saved,
  editable,
  edit,
  report,
}: {
  state: Library;
  saved?: Shortcut;
  editable: boolean;
  edit: (input: Edit, leaving?: boolean) => Promise<{ rev: number }>;
  report: Report;
}) {
  const [pending, setPending] = useState(0);
  const [unsaved, setUnsaved] = useState<{ shortcut: Shortcut; reason: string }>();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  /** How often the shown note's typed words were given up for the saved ones. */
  const [taken, setTaken] = useState(0);
  const draft = drafts.find(({ base }) => base.id === saved?.id);
  // Someone turned on Ask each run while the note was typed: it is kept apart from the shortcut (below).
  const { input: note, ...rest } = draft?.values ?? {};
  const typed: Values = note === undefined || saved?.ask ? rest : { ...rest, input: note };
  const oversize = (typed.input?.length ?? 0) > MAX_INPUT;
  const base = saved && draft ? { ...saved, ...originalValues(draft.base, draft.values) } : saved;
  const current = saved && draft ? { ...saved, ...typed } : saved;

  const send: SendEdit = async (input, recover, leaving = false) => {
    setPending((n) => n + 1);
    try {
      edited(state, input);
      await edit(input, leaving);
      return true;
    } catch (e) {
      if (typeof recover === "function") recover(message(e));
      else if (recover) setUnsaved({ shortcut: recover, reason: message(e) });
      else report({ id: Date.now(), text: message(e), problem: true });
      return false;
    } finally {
      setPending((n) => n - 1);
    }
  };

  function discardDraft(id: string) {
    if (id === saved?.id && draft?.values.input !== undefined) setTaken((n) => n + 1);
    setDrafts((all) => all.filter(({ base }) => base.id !== id));
  }

  /** Takes what is being sent out of the draft. */
  function take(sent: Values) {
    if (draft) setDrafts((all) => put(all, { ...draft, values: Object.fromEntries(Object.entries(draft.values).filter(([key]) => !(key in sent))) }));
  }

  function type(values: Values) {
    if (!editable || !saved || !base) return;
    setDrafts((all) => put(all, { base, values: { ...draft?.values, ...values } }));
  }

  async function saveTyped(leaving = false) {
    if (!draft || !base || !editable || draft.problem) return false;
    const { input, ...others } = typed;
    const values: Values = input === undefined || oversize ? others : typed;
    if (!Object.keys(values).length) return false;
    // Once queued, the page owns the pending edit and restores refusals. Let the kit schedule the next
    // draft immediately, even when only whitespace differs while this save is in flight.
    take(values);
    void send(
      change(base, values),
      (problem) => {
        setDrafts((all) => {
          const newer = all.find((d) => d.base.id === base.id);
          // On a slow connection two saves can be refused in turn. The later one has the newer words.
          const kept = newer && !newer.problem ? { ...values, ...newer.values } : { ...newer?.values, ...values };
          return put(all, { base: { ...(newer?.base ?? base), ...originalValues(base, values) }, values: kept, problem });
        });
      },
      leaving,
    );
    return true;
  }

  function update(values: Values) {
    if (!editable || !saved || !base) return;
    take(values);
    void send(change(base, values), { ...saved, ...typed, ...values });
  }

  return {
    pending,
    unsaved,
    clearUnsaved: () => setUnsaved(undefined),
    drafts,
    draft,
    taken,
    oversize,
    current,
    send,
    discardDraft,
    type,
    saveTyped,
    update,
  };
}
