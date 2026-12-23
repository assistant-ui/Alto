import {
  Button,
  cn,
  confirm,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Select,
  Switch,
  Textarea,
} from "alto-ui";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  AtSign,
  Braces,
  CheckCheck,
  Ellipsis,
  Eraser,
  FileUp,
  Funnel,
  GripVertical,
  Link2,
  ListChecks,
  ListFilter,
  LockKeyhole,
  Plus,
  Replace,
  Search,
  Sigma,
  Sparkles,
  Split,
  Text,
  Trash2,
  X,
} from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import brain from "../../braindump/public/icon.svg?inline";
import docs from "../../docs/public/icon.svg?inline";
import md from "../../markdown/public/icon.svg?inline";
import { MAX_INPUT, MAX_STEPS, type Shortcut, type Step } from "./model";
import { message } from "./library";

export const actions = {
  split: { title: "Split text", Icon: Split, initial: { kind: "split", by: "commas" }, hint: "Separate a note into items" },
  clean: { title: "Clean up items", Icon: Eraser, initial: { kind: "clean" }, hint: "Remove bullets, numbers and checkboxes" },
  unique: { title: "Remove duplicates", Icon: CheckCheck, initial: { kind: "unique", matchCase: false }, hint: "Keep one copy of each item" },
  count: { title: "Count repeats", Icon: Sigma, initial: { kind: "count" }, hint: "Merge repeats into “bread ×2”" },
  sort: { title: "Sort items", Icon: ArrowDownAZ, initial: { kind: "sort", descending: false }, hint: "Order items alphabetically" },
  limit: { title: "Limit items", Icon: ListFilter, initial: { kind: "limit", from: "first", count: 10 }, hint: "Keep the first or last few" },
  filter: { title: "Filter items", Icon: Funnel, initial: { kind: "filter", keep: true, text: "" }, hint: "Keep or remove items with some text" },
  replace: { title: "Replace text", Icon: Replace, initial: { kind: "replace", find: "", with: "" }, hint: "Change words in every item" },
  template: { title: "Format each item", Icon: Braces, initial: { kind: "template", text: "{item}" }, hint: "Add words around each item" },
  tasks: { title: "Get unchecked tasks", Icon: ListChecks, initial: { kind: "tasks" }, hint: "Keep open Markdown tasks" },
  links: { title: "Clean links", Icon: Link2, initial: { kind: "links" }, hint: "Remove trackers from web links" },
  extract: { title: "Extract details", Icon: AtSign, initial: { kind: "extract", what: "emails" }, hint: "Pull out emails, #tags, @mentions or numbers" },
  ai: { title: "Ask AI", Icon: Sparkles, initial: { kind: "ai", prompt: "" }, hint: "Change items with an instruction" },
} as const;

export type DragAction = (event: DragEvent, action: Step | number) => void;

/** A small tile for an action or a source: the icon on the muted fill, as a menu's or a list's leading mark. */
export function Tile({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-control bg-muted text-muted-foreground [&_svg]:size-4", className)}>
      {children}
    </span>
  );
}

export function ActionIcon({ step, className }: { step: Step; className?: string }) {
  const { Icon } = actions[step.kind];
  return (
    <Tile className={className}>
      <Icon aria-hidden />
    </Tile>
  );
}

function ActionLabel({ step }: { step: Step }) {
  const { title, hint } = actions[step.kind];
  return (
    <>
      <ActionIcon step={step} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-meta text-muted-foreground">{hint}</span>
      </span>
    </>
  );
}

const groups = [
  { title: "Text & lists", kinds: ["split", "clean", "unique", "count", "sort", "limit"] },
  { title: "Filter & change", kinds: ["filter", "replace", "template"] },
  { title: "Extract", kinds: ["tasks", "links", "extract"] },
  { title: "AI", kinds: ["ai"] },
] as const;

export function Actions({ add, drag, editable }: { add?: (step: Step) => void; drag: DragAction; editable: boolean }) {
  const [search, setSearch] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const query = search.trim().toLowerCase();
  const matches = groups.map(({ title, kinds }) => ({
    title,
    entries: kinds.map((kind) => actions[kind]).filter((entry) => (entry.title + " " + entry.hint).toLowerCase().includes(query)),
  }));
  return (
    <section className="flex flex-col gap-1 p-3" aria-label="Action library">
      <div role="search" className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={field}
          type="search"
          placeholder="Search actions"
          aria-label="Search actions"
          className="h-control pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && search) {
              e.stopPropagation();
              setSearch("");
            }
          }}
        />
        {search && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
            aria-label="Clear search"
            onClick={() => {
              setSearch("");
              field.current?.focus();
            }}
          >
            <X />
          </Button>
        )}
      </div>
      {matches.every((group) => !group.entries.length) && (
        <p className="px-2 py-6 text-center text-muted-foreground" role="status">
          No actions match. Try “split” or “sort”.
        </p>
      )}
      {matches.map(
        ({ title, entries }) =>
          entries.length > 0 && (
            <div key={title} role="group" aria-label={title}>
              <h3 className="px-2 pt-3 pb-1 text-meta font-medium text-muted-foreground">{title}</h3>
              {entries.map(({ title, initial }) => (
                <button
                  key={title}
                  type="button"
                  className="group flex min-h-row w-full items-center gap-2.5 rounded-control px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 enabled:cursor-pointer"
                  disabled={!add}
                  aria-label={"Add " + title}
                  title={add ? "Add at the end, or drag into the workflow" : undefined}
                  draggable={!!add}
                  onDragStart={(event) => drag(event, initial)}
                  onClick={() => add?.(initial)}
                >
                  <ActionLabel step={initial} />
                  {add && (
                    <Plus
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
                    />
                  )}
                </button>
              ))}
            </div>
          ),
      )}
      {editable && !add && (
        <p className="px-2 pt-3 text-meta text-muted-foreground" role="status">
          All 16 steps are in use. Remove an action to add another.
        </p>
      )}
    </section>
  );
}

function AddMenu({ add, children, align = "center" }: { add: (step: Step) => void; children: ReactNode; align?: "center" | "start" }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent className="w-72" align={align}>
        {groups.map(({ title, kinds }, i) => (
          <div key={title} role="group" aria-label={title}>
            {i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{title}</DropdownMenuLabel>
            {kinds.map((kind) => (
              <DropdownMenuItem key={kind} onSelect={() => add(actions[kind].initial)} className="gap-2.5 py-1.5">
                <ActionLabel step={actions[kind].initial} />
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The line between two cards: an arrow, and a plus that inserts an action there (on a mouse, as the pointer nears). */
function Connector({ index, add, drop }: { index: number; add?: (step: Step) => void; drop: boolean }) {
  return (
    <div className="group/connector relative flex h-9 items-center justify-center" data-drop={drop || undefined}>
      <span aria-hidden className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-foreground/15" />
      <ArrowDown aria-hidden className="relative size-3.5 bg-sidebar text-muted-foreground" />
      {add && (
        <AddMenu add={add}>
          <button
            type="button"
            aria-label={"Add action before step " + (index + 1)}
            title="Add action here"
            className="absolute top-1/2 left-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border bg-background text-muted-foreground opacity-0 shadow-xs outline-none transition-opacity group-hover/connector:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:opacity-100 pointer-coarse:size-8 pointer-coarse:opacity-100"
          >
            <Plus className="size-3.5" />
          </button>
        </AddMenu>
      )}
      {drop && <span aria-hidden className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-brand" />}
    </div>
  );
}

/** The last line: Add action, always shown, then on to the output. */
function AddAtEnd({ add, drop }: { add?: (step: Step) => void; drop: boolean }) {
  return (
    <div className="relative flex flex-col items-center">
      <span aria-hidden className="h-3 w-px bg-foreground/15" />
      {add ? (
        <AddMenu add={add}>
          <Button variant="outline" size="sm" className="rounded-full bg-background text-muted-foreground shadow-xs hover:text-foreground">
            <Plus />
            Add action
          </Button>
        </AddMenu>
      ) : (
        <ArrowDown aria-hidden className="size-3.5 text-muted-foreground" />
      )}
      <span aria-hidden className="h-3 w-px bg-foreground/15" />
      {drop && <span aria-hidden className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-brand" />}
    </div>
  );
}

function Parameter({ step, change, disabled }: { step: Step; change: (step: Step) => void; disabled: boolean }) {
  switch (step.kind) {
    case "split":
      return (
        <Select size="sm" aria-label="Split by" disabled={disabled} value={step.by} onChange={(e) => change({ ...step, by: e.target.value as typeof step.by })}>
          <option value="commas">Commas &amp; lines</option>
          <option value="lines">New lines</option>
          <option value="semicolons">Semicolons &amp; lines</option>
        </Select>
      );
    case "unique":
      return (
        <Select
          size="sm"
          aria-label="Compare items"
          disabled={disabled}
          value={step.matchCase ? "exact" : "ignore"}
          onChange={(e) => change({ ...step, matchCase: e.target.value === "exact" })}
        >
          <option value="ignore">Ignore case</option>
          <option value="exact">Match case</option>
        </Select>
      );
    case "sort":
      return (
        <Select
          size="sm"
          aria-label="Sort order"
          disabled={disabled}
          value={step.descending ? "desc" : "asc"}
          onChange={(e) => change({ ...step, descending: e.target.value === "desc" })}
        >
          <option value="asc">A to Z</option>
          <option value="desc">Z to A</option>
        </Select>
      );
    case "filter":
      return (
        <Fields>
          <Select
            size="sm"
            aria-label="Keep or remove"
            disabled={disabled}
            value={step.keep ? "keep" : "remove"}
            onChange={(e) => change({ ...step, keep: e.target.value === "keep" })}
          >
            <option value="keep">Keep items with</option>
            <option value="remove">Remove items with</option>
          </Select>
          <Field label="Text to look for" placeholder="milk" value={step.text} max={200} disabled={disabled} change={(text) => change({ ...step, text })} />
        </Fields>
      );
    case "replace":
      return (
        <Fields>
          <Field label="Find" placeholder="Find" value={step.find} max={200} disabled={disabled} change={(find) => change({ ...step, find })} />
          <Field
            label="Replace with"
            placeholder="Replace with"
            value={step.with}
            max={200}
            disabled={disabled}
            change={(text) => change({ ...step, with: text })}
          />
        </Fields>
      );
    case "extract":
      return (
        <Select
          size="sm"
          aria-label="What to extract"
          disabled={disabled}
          value={step.what}
          onChange={(e) => change({ ...step, what: e.target.value as typeof step.what })}
        >
          <option value="emails">Email addresses</option>
          <option value="tags">#Tags</option>
          <option value="mentions">@Mentions</option>
          <option value="numbers">Numbers &amp; prices</option>
        </Select>
      );
    case "limit":
      return (
        <span className="flex items-center gap-1.5">
          <Select
            size="sm"
            aria-label="Which items"
            disabled={disabled}
            value={step.from}
            onChange={(e) => change({ ...step, from: e.target.value as typeof step.from })}
          >
            <option value="first">First</option>
            <option value="last">Last</option>
          </Select>
          <Count value={step.count} disabled={disabled} change={(count) => change({ ...step, count })} />
        </span>
      );
    case "template":
      return (
        <Fields hint="{item} is the item, {n} its number, {date} the day of the run.">
          <Field label="Item format" placeholder="Buy {item}" value={step.text} max={200} disabled={disabled} change={(text) => change({ ...step, text })} />
        </Fields>
      );
    case "ai":
      return (
        <Fields
          hint={
            <>
              <LockKeyhole aria-hidden className="mt-0.5 size-3 shrink-0" />
              Sends the items at this step to Alto’s AI model when the shortcut runs.
            </>
          }
        >
          <Field
            label="Instruction for AI"
            placeholder="Group by supermarket aisle"
            value={step.prompt}
            max={500}
            disabled={disabled}
            change={(prompt) => change({ ...step, prompt })}
          />
        </Fields>
      );
    default:
      return <span className="truncate text-meta text-muted-foreground">{actions[step.kind].hint}</span>;
  }
}

/** A step's own row of fields, under its title. */
function Fields({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <span className="flex basis-full flex-col gap-1">
      <span className="flex min-w-0 items-center gap-1.5">{children}</span>
      {hint && <span className="flex items-start gap-1.5 text-meta text-muted-foreground">{hint}</span>}
    </span>
  );
}

function Field({
  label,
  placeholder,
  value,
  max,
  disabled,
  change,
}: {
  label: string;
  placeholder: string;
  value: string;
  max: number;
  disabled: boolean;
  change: (value: string) => void;
}) {
  return (
    <Input
      className="h-7 min-w-0 flex-1 px-2 md:text-xs"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      maxLength={max}
      readOnly={disabled}
      onChange={(e) => change(e.target.value.replace(/[\r\n]+/g, " "))}
    />
  );
}

/** How many items to keep, 1 to 1,000. A half-typed number stays in the field until it's one. */
function Count({ value, disabled, change }: { value: number; disabled: boolean; change: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  return (
    <Input
      className="h-7 w-16 px-2 tabular-nums md:text-xs"
      aria-label="Number of items"
      inputMode="numeric"
      value={text}
      readOnly={disabled}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (Number.isInteger(n) && n >= 1 && n <= 1000) change(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

type FlowProps = {
  shortcut: Shortcut;
  change: (values: Partial<Shortcut>) => void;
  editable: boolean;
  drag: DragAction;
  drop?: number;
  add?: (step: Step, index: number) => void;
  move: (from: number, to: number) => void;
};

/** A card on the canvas: the page's color, lifted by alto-ui's soft shadow. */
const CARD = "surface rounded-surface";

function Source({ shortcut, change, editable }: FlowProps) {
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState("");
  const [reading, setReading] = useState(false);
  async function load(file: File) {
    setReading(true);
    try {
      if (!/\.(txt|md|markdown)$/i.test(file.name)) throw new Error("Choose a .txt or .md file.");
      if (file.size > 4 * MAX_INPUT) throw new Error("Choose a note under 20,000 characters.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (text.length > MAX_INPUT || text.includes("\0")) throw new Error("Choose plain text up to 20,000 characters.");
      change({ input: text });
      setProblem("");
    } catch (e) {
      setProblem("Couldn’t import this note. " + (e instanceof TypeError ? "Save it as UTF-8 text and try again." : message(e)));
    } finally {
      setReading(false);
    }
  }
  const sources = {
    basket: ["Kitchen note", "Type or paste from Brain Dump", brain],
    tasks: ["Meeting note", "Paste or import Markdown", md],
    links: ["Links", "Paste text containing web links"],
    bolt: ["Input", "Type, paste or import a note"],
  };
  const [title, hint, icon] = sources[shortcut.icon];
  const tooLong = shortcut.input.length > MAX_INPUT;
  const asking = !!shortcut.ask;
  async function setAsk(ask: boolean) {
    if (
      ask &&
      shortcut.input.trim() &&
      !(await confirm({
        title: "Stop saving the note?",
        text: "Shortcuts will ask for a note each time it runs. The note saved with this shortcut is removed.",
        action: "Remove note",
      }))
    )
      return;
    setProblem("");
    change(ask ? { ask, input: "" } : { ask });
  }
  return (
    <section className={cn(CARD, "flex flex-col gap-2.5 p-3")} aria-labelledby="note-label">
      <div className="flex items-center gap-2.5">
        {icon ? <img className="size-7 shrink-0" src={icon} alt="" /> : <Tile>{shortcut.icon === "links" ? <Link2 aria-hidden /> : <Text aria-hidden />}</Tile>}
        <div className="min-w-0 flex-1">
          <label id="note-label" className="block truncate font-medium" htmlFor="note">
            {title}
          </label>
          <p className="truncate text-meta text-muted-foreground">{hint}</p>
        </div>
        {editable && !asking && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              accept=".txt,.md,.markdown"
              aria-label="Import note"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (file) void load(file);
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={reading}
              onClick={() => picker.current?.click()}
              title="Replace the note with a .txt or .md file"
            >
              <FileUp />
              {reading ? "Reading…" : "Import"}
            </Button>
          </>
        )}
      </div>
      {asking ? (
        <p id="note" className="rounded-control border border-dashed px-3 py-3 text-muted-foreground">
          Shortcuts asks for the note each time you run it.
        </p>
      ) : (
        <Textarea
          id="note"
          aria-describedby="note-privacy"
          aria-invalid={tooLong || undefined}
          readOnly={!editable || reading}
          className="max-h-64 min-h-20 resize-none"
          value={shortcut.input}
          onChange={(e) => {
            setProblem("");
            change({ input: e.target.value });
          }}
          placeholder="Type or paste a note…"
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p id="note-privacy" className="flex items-start gap-1.5 text-meta text-muted-foreground">
          <LockKeyhole aria-hidden className="mt-0.5 size-3 shrink-0" />
          {asking ? "The note you give at each run isn’t saved." : "Anyone with access to this shortcut can read the note."}
        </p>
        {editable && (
          <label className="flex cursor-pointer items-center gap-2 text-meta text-muted-foreground">
            Ask each run
            <Switch checked={asking} onCheckedChange={(on) => void setAsk(on)} aria-describedby="note-privacy" />
          </label>
        )}
      </div>
      {tooLong && (
        <p role="alert" className="text-meta text-destructive">
          Shorten the note to 20,000 characters.
        </p>
      )}
      {problem && (
        <p role="alert" className="text-meta text-destructive">
          {problem}
        </p>
      )}
    </section>
  );
}

export function Flow(props: FlowProps) {
  const { shortcut, change, editable, add, move, drag, drop } = props;
  const { steps, destination, format } = shortcut;
  function splice(index: number, remove: number, ...next: Step[]) {
    const copy = [...steps];
    copy.splice(index, remove, ...next);
    change({ steps: copy });
  }
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col px-gutter py-5 md:py-8">
      <Source {...props} />
      <ol aria-label="Actions">
        {steps.map((step, i) => {
          const { title } = actions[step.kind];
          return (
            <li key={i}>
              <Connector index={i} drop={drop === i} add={add && ((next) => add(next, i))} />
              <div
                className={cn(
                  CARD,
                  "action flex items-center gap-2 py-2 pr-2 pl-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  editable && "pl-1 pointer-coarse:pl-3",
                )}
                tabIndex={-1}
              >
                {editable && (
                  <span
                    className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center text-muted-foreground/60 hover:text-muted-foreground active:cursor-grabbing pointer-coarse:hidden"
                    aria-hidden
                    title="Drag to reorder"
                    draggable
                    onDragStart={(event) => drag(event, i)}
                  >
                    <GripVertical className="size-4" />
                  </span>
                )}
                <ActionIcon step={step} />
                <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="truncate font-medium">{title}</span>
                  <Parameter step={step} change={(value) => splice(i, 1, value)} disabled={!editable} />
                </div>
                {editable && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={"Options for " + title}>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem disabled={!i} onSelect={() => move(i, i - 1)}>
                        <ArrowUp /> Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem disabled={i === steps.length - 1} onSelect={() => move(i, i + 1)}>
                        <ArrowDown /> Move down
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => splice(i, 1)}>
                        <Trash2 /> Remove action
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <AddAtEnd drop={drop === steps.length} add={add && ((next) => add(next, steps.length))} />
      {editable && steps.length === MAX_STEPS && (
        <p className="pb-2 text-center text-meta text-muted-foreground">16 of 16 steps. Remove an action to add another.</p>
      )}
      <section className={cn(CARD, "flex flex-col gap-3 p-3")} aria-label="Output">
        <div className="flex items-center gap-2.5">
          <img className="size-7 shrink-0" src={destination === "docs" ? docs : md} alt="" />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">Make a</span>
            <Select
              size="sm"
              disabled={!editable}
              aria-label="List format"
              value={format}
              onChange={(e) => change({ format: e.target.value as Shortcut["format"] })}
            >
              <option value="checklist">Checklist</option>
              <option value="bullets">Bullet list</option>
              <option value="numbered">Numbered list</option>
              <option value="plain">Plain text</option>
            </Select>
            <span className="font-medium">for</span>
            <Select
              size="sm"
              disabled={!editable}
              aria-label="Destination"
              value={destination}
              onChange={(e) => change({ destination: e.target.value as Shortcut["destination"] })}
            >
              <option value="docs">Docs</option>
              <option value="markdown">Markdown</option>
            </Select>
          </div>
        </div>
        <label className="flex items-center gap-2.5">
          <span className="w-7 shrink-0 text-meta text-muted-foreground">Title</span>
          <Input
            className="h-control"
            value={shortcut.title}
            placeholder="List title"
            maxLength={80}
            readOnly={!editable}
            aria-describedby="title-hint"
            onChange={(e) => change({ title: e.target.value })}
          />
        </label>
        <p id="title-hint" className="-mt-1.5 pl-9.5 text-meta text-muted-foreground">
          Type {"{date}"} to add the day of the run.
        </p>
      </section>
    </div>
  );
}
