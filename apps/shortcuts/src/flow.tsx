import {
  Add01Icon,
  AiMagicIcon,
  ArrowDown02Icon,
  ArrowUp02Icon,
  Cancel01Icon,
  CheckListIcon,
  CodeIcon,
  Delete02Icon,
  DragDropVerticalIcon,
  EraserIcon,
  FileUploadIcon,
  FilterIcon,
  FunctionIcon,
  GitBranchIcon,
  Link01Icon,
  ListSettingIcon,
  ListViewIcon,
  Mail01Icon,
  MoreHorizontalIcon,
  Note01Icon,
  ReplaceIcon,
  Search01Icon,
  SortingAZ01Icon,
  TickDouble01Icon,
} from "@hugeicons/core-free-icons";
import { ChoiceField, Confirm, Icon, IconButton, Item, Line, Menu, Notice, NumberField, Switch, useDraft, type Toast } from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { escapes } from "alto-ui/keys";
import { useRef, useState, type DragEvent } from "react";
import { MAX_INPUT, MAX_STEPS, type Shortcut, type Step } from "../shared/model";
import { errorText as message } from "alto-ui/error-text";

export const actions = {
  split: { title: "Split text", icon: GitBranchIcon, initial: { kind: "split", by: "commas" }, hint: "Separate a note into items. “1,5” stays one" },
  clean: { title: "Clean up items", icon: EraserIcon, initial: { kind: "clean" }, hint: "Remove bullets, numbers and checkboxes" },
  unique: { title: "Remove duplicates", icon: TickDouble01Icon, initial: { kind: "unique", matchCase: false }, hint: "Keep one copy of each item" },
  count: { title: "Count repeats", icon: FunctionIcon, initial: { kind: "count" }, hint: "Merge repeats into “bread ×2”" },
  sort: { title: "Sort items", icon: SortingAZ01Icon, initial: { kind: "sort", descending: false }, hint: "Order items alphabetically" },
  limit: { title: "Limit items", icon: ListSettingIcon, initial: { kind: "limit", from: "first", count: 10 }, hint: "Keep the first or last few" },
  filter: { title: "Filter items", icon: FilterIcon, initial: { kind: "filter", keep: true, text: "" }, hint: "Keep or remove items with some text" },
  replace: { title: "Replace text", icon: ReplaceIcon, initial: { kind: "replace", find: "", with: "" }, hint: "Change words in every item" },
  template: { title: "Format each item", icon: CodeIcon, initial: { kind: "template", text: "{item}" }, hint: "Add words around each item" },
  tasks: { title: "Get unchecked tasks", icon: CheckListIcon, initial: { kind: "tasks" }, hint: "Keep open Markdown tasks" },
  links: { title: "Clean links", icon: Link01Icon, initial: { kind: "links" }, hint: "Remove trackers from web links" },
  extract: { title: "Extract details", icon: Mail01Icon, initial: { kind: "extract", what: "emails" }, hint: "Pull out emails, #tags, @mentions or numbers" },
  ai: { title: "Ask AI", icon: AiMagicIcon, initial: { kind: "ai", prompt: "" }, hint: "Change items with an instruction" },
} as const;

export type DragAction = (event: DragEvent, action: Step | number) => void;

const groups = [
  { title: "Text & lists", kinds: ["split", "clean", "unique", "count", "sort", "limit"] },
  { title: "Filter & change", kinds: ["filter", "replace", "template"] },
  { title: "Extract", kinds: ["tasks", "links", "extract"] },
  { title: "AI", kinds: ["ai"] },
] as const;

export function Actions({ add, drag }: { add?: (step: Step) => void; drag: DragAction }) {
  const { closeSheet } = usePanels();
  const [search, setSearch] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const query = search.trim().toLowerCase();
  const matches = groups.map(({ title, kinds }) => ({
    title,
    entries: kinds.map((kind) => actions[kind]).filter((a) => (a.title + " " + a.hint).toLowerCase().includes(query)),
  }));
  return (
    <section className="actions" aria-label="Action library">
      <div className="field">
        <Icon name={Search01Icon} />
        <input
          ref={field}
          placeholder="Search actions"
          aria-label="Search actions"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (escapes(e) && search) {
              e.preventDefault();
              e.stopPropagation();
              setSearch("");
            }
          }}
        />
        {search && (
          <IconButton
            icon={Cancel01Icon}
            label="Clear search"
            onClick={() => {
              setSearch("");
              field.current?.focus();
            }}
          />
        )}
      </div>
      {!add && (
        <p className="hint" role="status">
          Remove a step to add another. A shortcut holds {MAX_STEPS}.
        </p>
      )}
      {matches.every((g) => !g.entries.length) && (
        <p className="hint" role="status">
          No actions match. Try “split” or “sort”.
        </p>
      )}
      {matches.map(
        ({ title, entries }) =>
          entries.length > 0 && (
            <div key={title} role="group" aria-label={title}>
              <h3 className="hint">{title}</h3>
              {entries.map(({ title, icon, hint, initial }) => (
                <button
                  key={title}
                  type="button"
                  aria-label={"Add " + title}
                  aria-disabled={!add || undefined}
                  draggable={!!add}
                  onDragStart={(e) => drag(e, initial)}
                  onClick={() => {
                    if (add) {
                      add(initial);
                      closeSheet();
                    }
                  }}
                >
                  <Icon name={icon} />
                  <span>
                    {title}
                    <span className="hint">{hint}</span>
                  </span>
                  <Icon name={Add01Icon} />
                </button>
              ))}
            </div>
          ),
      )}
    </section>
  );
}

function Insert({ index, add, last, drop }: { index: number; add?: (step: Step, index: number) => void; last?: boolean; drop: boolean }) {
  const label = last ? "Add action" : "Add action before step " + (index + 1);
  return (
    <div className="join" data-drop={drop || undefined}>
      {add && (
        <Menu
          align="center"
          label={label}
          trigger={
            last ? (
              <button type="button" className="pill is-words">
                <Icon name={Add01Icon} />
                <span>Add action</span>
              </button>
            ) : (
              <IconButton label={label} icon={Add01Icon} />
            )
          }
        >
          {groups.map(({ title, kinds }, i) => (
            <div key={title} role="group" aria-label={title}>
              {i > 0 && <Line />}
              {kinds.map((kind) => (
                <Item key={kind} icon={actions[kind].icon} onSelect={() => add(actions[kind].initial, index)}>
                  {actions[kind].title}
                </Item>
              ))}
            </div>
          ))}
        </Menu>
      )}
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  change,
  editable,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  change: (value: T) => void;
  editable: boolean;
}) {
  if (!editable) return <span className="hint">{options[value]}</span>;
  return (
    <ChoiceField label={label} value={value} options={(Object.keys(options) as T[]).map((key) => ({ value: key, label: options[key] }))} onChange={change} />
  );
}

function Field({
  label,
  value,
  type,
  save,
  editable,
  placeholder = label,
  max = 200,
}: {
  label: string;
  value: string;
  type: (text: string) => void;
  save: Typing["save"];
  editable: boolean;
  placeholder?: string;
  max?: number;
}) {
  const draft = useDraft(value, (_, leaving) => save(leaving));
  return (
    <div className="field">
      <input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        maxLength={max}
        readOnly={!editable}
        onBlur={draft.onBlur}
        onChange={(e) => {
          type(e.target.value);
          draft.onChange(e);
        }}
      />
    </div>
  );
}

function Parameter({
  step,
  change,
  type,
  save,
  editable,
}: {
  step: Step;
  change: (step: Step) => void;
  type: (step: Step) => void;
  save: Typing["save"];
  editable: boolean;
}) {
  switch (step.kind) {
    case "split":
      return (
        <Choice
          label="Split by"
          editable={editable}
          options={{ commas: "Commas & lines", lines: "New lines", semicolons: "Semicolons & lines" }}
          value={step.by}
          change={(by) => change({ ...step, by })}
        />
      );
    case "unique":
      return (
        <Choice
          label="Compare items"
          editable={editable}
          options={{ ignore: "Ignore case", exact: "Match case" }}
          value={step.matchCase ? "exact" : "ignore"}
          change={(v) => change({ ...step, matchCase: v === "exact" })}
        />
      );
    case "sort":
      return (
        <Choice
          label="Sort order"
          editable={editable}
          options={{ asc: "A to Z", desc: "Z to A" }}
          value={step.descending ? "desc" : "asc"}
          change={(v) => change({ ...step, descending: v === "desc" })}
        />
      );
    case "extract":
      return (
        <Choice
          label="What to extract"
          editable={editable}
          options={{ emails: "Email addresses", tags: "#Tags", mentions: "@Mentions", numbers: "Numbers & prices" }}
          value={step.what}
          change={(what) => change({ ...step, what })}
        />
      );
    case "limit":
      return (
        <div className="panel-two">
          <Choice
            label="Which items"
            editable={editable}
            options={{ first: "First", last: "Last" }}
            value={step.from}
            change={(from) => change({ ...step, from })}
          />
          {editable ? (
            <NumberField label="Number of items" min={1} max={1000} value={step.count} onChange={(n) => change({ ...step, count: Math.round(n) })} />
          ) : (
            <span>{step.count}</span>
          )}
        </div>
      );
    case "filter":
      return (
        <div className="panel-two">
          <Choice
            label="Keep or remove"
            editable={editable}
            options={{ keep: "Keep items with", remove: "Remove items with" }}
            value={step.keep ? "keep" : "remove"}
            change={(v) => change({ ...step, keep: v === "keep" })}
          />
          <Field label="Text to look for" editable={editable} value={step.text} save={save} type={(text) => type({ ...step, text })} />
        </div>
      );
    case "replace":
      return (
        <div className="panel-two">
          <Field label="Find" editable={editable} value={step.find} save={save} type={(find) => type({ ...step, find })} />
          <Field label="Replace with" editable={editable} value={step.with} save={save} type={(text) => type({ ...step, with: text })} />
        </div>
      );
    case "template":
      return (
        <>
          <Field label="Item format" editable={editable} value={step.text} save={save} type={(text) => type({ ...step, text })} />
          <p className="hint">
            Use {"{item}"} for the item, {"{n}"} for its number and {"{date}"} for today.
          </p>
        </>
      );
    case "ai":
      return (
        <>
          <Field
            label="Instruction for AI"
            placeholder="Group by supermarket aisle"
            editable={editable}
            max={500}
            value={step.prompt}
            save={save}
            type={(prompt) => type({ ...step, prompt })}
          />
          <p className="hint">Sends the items at this step and your instruction to the AI model set up in Alto Settings when you run it.</p>
        </>
      );
    default:
      return <span className="hint">{actions[step.kind].hint}</span>;
  }
}

type Change = (values: Partial<Shortcut>) => void;
/** What is being typed: `type` shows it at once, for Run and Export too, and `save`, which the kit's useDraft times, sends it. */
export type Typing = { type: Change; save: (leaving?: boolean) => Promise<boolean> };
type Editor = { shortcut: Shortcut; editable: boolean; change: Change; typing: Typing };

export function tooLong(text: string) {
  return text.length > MAX_INPUT ? (
    <Notice tone="problem" title="Shorten the note to 20,000 characters.">
      Remove {(text.length - MAX_INPUT).toLocaleString("en-US")} more before running.
    </Notice>
  ) : null;
}

function Source({ shortcut, change, editable, report, typing }: Editor & { report: (toast: Toast) => void }) {
  // The kit schedules the save. Run and export need the exact, untrimmed words before it fires.
  const draft = useDraft(shortcut.input, (_, leaving) => typing.save(leaving));
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [remove, setRemove] = useState<Change>();
  async function load(file: File) {
    setReading(true);
    try {
      if (!/\.(txt|md|markdown)$/i.test(file.name)) throw new Error("Choose a .txt or .md file.");
      if (file.size > 4 * MAX_INPUT) throw new Error("Choose a note up to 20,000 characters.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (text.length > MAX_INPUT || text.includes("\0")) throw new Error("Choose plain text up to 20,000 characters.");
      change({ input: text });
    } catch (e) {
      report({ id: Date.now(), text: e instanceof TypeError ? "Save the note as UTF-8 text and try again." : message(e), problem: true });
    } finally {
      setReading(false);
    }
  }
  return (
    <section className="card block" aria-label="Input">
      <div className="row">
        <Icon name={Note01Icon} />
        <h2>Note</h2>
        {editable && !shortcut.ask && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              accept=".txt,.md,.markdown"
              aria-label="Import note"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void load(file);
              }}
            />
            <button type="button" className="tb" disabled={reading} onClick={() => picker.current?.click()}>
              <Icon name={FileUploadIcon} />
              {reading ? "Reading…" : "Import"}
            </button>
          </>
        )}
      </div>
      {!shortcut.ask && (
        <div className="field">
          <textarea
            id="note"
            aria-label="Saved note"
            aria-describedby="note-privacy"
            aria-invalid={shortcut.input.length > MAX_INPUT || undefined}
            readOnly={!editable || reading}
            value={shortcut.input}
            onBlur={draft.onBlur}
            onChange={(e) => {
              typing.type({ input: e.target.value });
              draft.onChange(e);
            }}
            placeholder="Type or paste a note…"
          />
        </div>
      )}
      {tooLong(shortcut.input)}
      <div className="privacy">
        <p id="note-privacy" className="hint">
          {shortcut.ask ? "The note you give at each run isn’t saved." : "Anyone on this file can read the note."}
        </p>
        {editable && (
          <label className="panel-switch">
            Ask each run
            <Switch
              label="Ask each run"
              on={!!shortcut.ask}
              onChange={(ask) => {
                if (ask && shortcut.input) setRemove(() => change);
                else change({ ask });
              }}
            />
          </label>
        )}
      </div>
      <Confirm
        open={!!remove}
        onOpenChange={(open) => !open && setRemove(undefined)}
        title="Stop saving the note?"
        action="Remove note"
        onAction={() => remove?.({ ask: true, input: "" })}
      >
        The saved note will be removed for everyone. Shortcuts will ask for a note each time it runs.
      </Confirm>
    </section>
  );
}

export function Flow({
  shortcut,
  typing,
  editable,
  change,
  report,
  drag,
  drop,
  add,
  move,
}: Editor & {
  report: (toast: Toast) => void;
  drag: DragAction;
  drop?: number;
  add?: (step: Step, index: number) => void;
  move: (from: number, to: number) => void;
}) {
  const { steps, format } = shortcut;
  const [removing, setRemoving] = useState<{ title: string; remove: () => void }>();
  const without = (index: number, ...next: Step[]) => ({ steps: [...steps.slice(0, index), ...next, ...steps.slice(index + 1)] });
  return (
    <>
      <Source {...{ shortcut, editable, change, report, typing }} />
      <ol className="steps" aria-label="Actions">
        {steps.map((step, i) => {
          const { title, icon } = actions[step.kind];
          return (
            <li key={i + step.kind}>
              <Insert index={i} add={add} drop={drop === i} />
              <div className="card step" tabIndex={-1}>
                <div className="row">
                  {editable && (
                    <span className="grip" aria-hidden draggable onDragStart={(e) => drag(e, i)}>
                      <Icon name={DragDropVerticalIcon} />
                    </span>
                  )}
                  <Icon name={icon} />
                  <h3>{title}</h3>
                  {editable && (
                    <Menu align="end" trigger={<IconButton icon={MoreHorizontalIcon} label={title + " options"} />}>
                      <Item icon={ArrowUp02Icon} disabled={!i} onSelect={() => move(i, i - 1)}>
                        Move up
                      </Item>
                      <Item icon={ArrowDown02Icon} disabled={i === steps.length - 1} onSelect={() => move(i, i + 1)}>
                        Move down
                      </Item>
                      <Line />
                      <Item danger icon={Delete02Icon} onSelect={() => setRemoving({ title, remove: () => change(without(i)) })}>
                        Remove action
                      </Item>
                    </Menu>
                  )}
                </div>
                <div className="parameter">
                  <Parameter
                    step={step}
                    editable={editable}
                    change={(value) => change(without(i, value))}
                    type={(value) => typing.type(without(i, value))}
                    save={typing.save}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <Insert last index={steps.length} add={add} drop={drop === steps.length} />
      {editable && steps.length === MAX_STEPS && <p className="hint">All {MAX_STEPS} steps are in use. Remove an action to add another.</p>}
      <section className="card block" aria-label="Output">
        <div className="row">
          <Icon name={ListViewIcon} />
          <h2>Output</h2>
        </div>
        <div className="panel-named">
          <span>List format</span>
          <Choice
            label="List format"
            editable={editable}
            options={{ checklist: "Checklist", bullets: "Bullet list", numbered: "Numbered list", plain: "Plain text" }}
            value={format}
            change={(format) => change({ format })}
          />
        </div>
        <label className="panel-named">
          <span>List title</span>
          <Field label="List title" value={shortcut.title} editable={editable} max={80} save={typing.save} type={(title) => typing.type({ title })} />
        </label>
        <p className="hint">Type {"{date}"} to add the day of the run.</p>
      </section>
      <Confirm
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
        title={"Remove “" + removing?.title + "”?"}
        action="Remove"
        onAction={() => removing?.remove()}
      >
        This takes the step out of the shortcut for everyone.
      </Confirm>
    </>
  );
}
