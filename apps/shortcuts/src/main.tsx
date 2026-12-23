import "./styles.css";
import { alto } from "@alto-os/sdk";
import {
  Button,
  cn,
  confirm,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Textarea,
} from "alto-ui";
import { useCanWrite } from "alto-ui/live";
import {
  Check,
  ChevronDown,
  CircleHelp,
  CloudCheck,
  Copy,
  Download,
  Ellipsis,
  FileUp,
  Link2,
  ListChecks,
  Pencil,
  Play,
  Plus,
  ShoppingBasket,
  Square,
  Trash2,
  Zap,
} from "lucide-react";
import { createRoot, type Root } from "react-dom/client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Studio, type Pane } from "./studio";
import { download, message, openLibrary, useLibrary } from "./library";
import { examples, MAX_BYTES, MAX_INPUT, MAX_SHORTCUTS, newShortcut, readShortcuts, type Shortcut } from "./model";
import type { Snapshot } from "./result";
import { run, RunError } from "./run";

function Icon({ shortcut, className }: { shortcut: Shortcut; className?: string }) {
  const Symbol = { basket: ShoppingBasket, tasks: ListChecks, links: Link2, bolt: Zap }[shortcut.icon];
  return <Symbol aria-hidden className={cn("size-4 shrink-0", className)} />;
}

/** A line under the bar: what to know about this file, or what went wrong. */
function Notice({ alert, children }: { alert?: boolean; children: ReactNode }) {
  return (
    <div
      role={alert ? "alert" : "status"}
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-gutter py-2 text-meta",
        alert ? "bg-destructive/5 text-destructive" : "bg-muted/50 text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

const mac = /Mac|iPhone|iPad/.test(navigator.platform);

function App({ store }: { store: Awaited<ReturnType<typeof openLibrary>> }) {
  const { shortcuts, change, saving, problem, retry } = useLibrary(store);
  const editable = useCanWrite(store.worker);
  const [selected, setSelected] = useState<string | undefined>(shortcuts[0]?.id);
  const current = shortcuts.find((s) => s.id === selected) ?? shortcuts[0];
  const [dialog, setDialog] = useState<"new" | "rename" | "help" | "run">();
  const [name, setName] = useState("");
  const [error, setError] = useState<{ text: string; settings?: boolean }>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [running, setRunning] = useState<AbortController>();
  /** The note asked for at the last run, kept in memory for the next one and never saved. */
  const [note, setNote] = useState("");
  const [pane, setPane] = useState<Pane>("workflow");
  const picker = useRef<HTMLInputElement>(null);
  const execute = useRef<HTMLButtonElement>(null);
  const full = shortcuts.length >= MAX_SHORTCUTS;

  function select(id?: string) {
    running?.abort();
    setRunning(undefined);
    setSelected(id);
    setSnapshot(undefined);
    setError(undefined);
    setNote("");
    setPane("workflow");
  }
  function append(shortcut: Shortcut) {
    change((previous) => [...previous, shortcut]);
    select(shortcut.id);
  }
  function update(values: Partial<Shortcut>) {
    setError(undefined);
    change((previous) => previous.map((s) => (s.id === current.id ? { ...s, ...values } : s)));
  }
  function openName(mode: "new" | "rename") {
    setName(mode === "rename" ? current.name : "");
    setDialog(mode);
  }
  async function remove() {
    if (
      await confirm({
        title: "Delete “" + current.name + "”?",
        text: "This removes the shortcut and its saved input. Lists you already copied or downloaded stay where they are.",
        action: "Delete",
      })
    ) {
      const next = shortcuts.filter((s) => s.id !== current.id);
      change(next);
      select(next[0]?.id);
    }
  }
  async function importShortcut(file: File) {
    try {
      if (file.size > MAX_BYTES) throw new Error("Choose a shortcut under 100 KB.");
      const [imported] = readShortcuts([JSON.parse(await file.text())]);
      const copy = { ...imported!, id: crypto.randomUUID() };
      change((previous) => readShortcuts([...previous, copy]));
      select(copy.id);
    } catch (e) {
      setError({ text: e instanceof SyntaxError ? "Choose a .shortcut.json file exported by Shortcuts." : message(e) });
    }
  }
  function start() {
    if (!current || running) return;
    if (current.ask) setDialog("run");
    else void runOn(current, current.input);
  }
  async function runOn(shortcut: Shortcut, input: string) {
    setError(undefined);
    const controller = new AbortController();
    // Only Ask AI takes long enough to show progress, and to stop.
    if (shortcut.steps.some((step) => step.kind === "ai")) {
      setRunning(controller);
      setPane("result");
    }
    try {
      const output = await run(shortcut, input, controller.signal);
      if (controller.signal.aborted) return;
      setSnapshot((last) => ({ shortcut, output, id: (last?.id ?? 0) + 1 }));
      setPane("result");
    } catch (e) {
      if (controller.signal.aborted) return;
      setPane("workflow");
      setError({ text: message(e), settings: e instanceof RunError && e.settings });
    } finally {
      setRunning((now) => (now === controller ? undefined : now));
    }
  }
  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (
        !e.isComposing &&
        !e.repeat &&
        e.key === "Enter" &&
        (e.metaKey || e.ctrlKey) &&
        !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
      ) {
        e.preventDefault();
        execute.current?.click();
      }
    };
    document.addEventListener("keydown", keyDown);
    return () => document.removeEventListener("keydown", keyDown);
  }, []);

  const status = !editable ? "View only" : problem ? "Not saved" : saving ? "Saving…" : store.worker ? "Saved" : "On this device";
  const restore = () => {
    change(examples);
    select(examples[0]?.id);
  };
  const more = current && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Shortcut options" title="Shortcut options">
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {editable && (
          <>
            <DropdownMenuItem onSelect={() => openName("rename")}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem disabled={full} onSelect={() => append({ ...current, id: crypto.randomUUID(), name: current.name.slice(0, 75) + " copy" })}>
              <Copy />
              Duplicate
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem onSelect={() => download(current.name + ".shortcut.json", JSON.stringify(current), "application/json")}>
          <Download />
          Export shortcut
        </DropdownMenuItem>
        {editable && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
              <Trash2 />
              Delete shortcut
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <div className="flex h-dvh text-body">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-background focus:px-3 focus:py-2 focus:shadow-md"
      >
        Skip to shortcut
      </a>
      <nav aria-label="My shortcuts" className="hidden w-56 shrink-0 flex-col border-r md:flex xl:w-64">
        <div className="flex h-bar shrink-0 items-center gap-1 border-b pr-2 pl-gutter">
          <h1 className="text-title">Shortcuts</h1>
          {editable && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto text-muted-foreground"
              aria-label="New shortcut"
              title="New shortcut"
              disabled={full}
              onClick={() => openName("new")}
            >
              <Plus />
            </Button>
          )}
        </div>
        <ul className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto p-2">
          {shortcuts.map((shortcut) => (
            <li key={shortcut.id}>
              <button
                type="button"
                aria-current={shortcut === current ? "page" : undefined}
                className="group flex min-h-row w-full cursor-pointer items-center gap-2.5 rounded-control px-2 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
                onClick={() => select(shortcut.id)}
              >
                <Icon shortcut={shortcut} className="text-muted-foreground group-aria-[current=page]:text-foreground" />
                <span className="min-w-0 flex-1 truncate">{shortcut.name}</span>
              </button>
            </li>
          ))}
          {!shortcuts.length && <li className="px-2 py-4 text-center text-meta text-muted-foreground">No shortcuts yet.</li>}
        </ul>
        <div className="flex shrink-0 flex-col gap-px border-t p-2">
          {editable && (
            <Button
              variant="ghost"
              size="sm"
              className="justify-start gap-2.5 px-2 text-muted-foreground"
              disabled={full}
              onClick={() => picker.current?.click()}
            >
              <FileUp className="size-4" />
              Import shortcut
            </Button>
          )}
          <Button variant="ghost" size="sm" className="justify-start gap-2.5 px-2 text-muted-foreground" onClick={() => setDialog("help")}>
            <CircleHelp className="size-4" />
            How it works
          </Button>
        </div>
      </nav>
      <main id="content" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
        <header className="flex h-bar shrink-0 items-center gap-1 border-b pr-2 pl-1.5 md:pl-gutter">
          <div className="min-w-0 md:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="max-w-full min-w-0 gap-1.5 px-2 text-title font-semibold"
                  aria-label={"Choose shortcut, " + (current?.name ?? "none")}
                >
                  <span className="truncate">{current?.name ?? "Shortcuts"}</span>
                  <ChevronDown className="size-4 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuLabel>My shortcuts</DropdownMenuLabel>
                {shortcuts.map((s) => (
                  <DropdownMenuItem key={s.id} onSelect={() => select(s.id)}>
                    <Icon shortcut={s} className="text-muted-foreground" />
                    <span className="grow truncate">{s.name}</span>
                    {current === s && <Check />}
                  </DropdownMenuItem>
                ))}
                {(editable || shortcuts.length > 0) && <DropdownMenuSeparator />}
                {editable && (
                  <>
                    <DropdownMenuItem disabled={full} onSelect={() => openName("new")}>
                      <Plus />
                      New shortcut
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={full} onSelect={() => picker.current?.click()}>
                      <FileUp />
                      Import shortcut
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuItem onSelect={() => setDialog("help")}>
                  <CircleHelp />
                  How it works
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {current && (
            <>
              <h2 className="hidden min-w-0 truncate text-title md:block">{current.name}</h2>
              {editable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="hidden text-muted-foreground md:inline-flex"
                  aria-label="Rename shortcut"
                  title="Rename"
                  onClick={() => openName("rename")}
                >
                  <Pencil />
                </Button>
              )}
              <span aria-hidden className="flex-1" />
              <span role="status" className="flex shrink-0 items-center gap-1.5 px-2 text-meta text-muted-foreground max-sm:sr-only">
                {status === "Saved" && <CloudCheck aria-hidden className="size-3.5" />}
                {status}
              </span>
              {more}
              {running ? (
                <Button key="stop" size="sm" variant="outline" className="ml-1 px-3" onClick={() => running.abort()}>
                  <Square className="fill-current" />
                  Stop
                </Button>
              ) : (
                <Button
                  key="run"
                  ref={execute}
                  size="sm"
                  className="ml-1 px-3"
                  aria-label="Run"
                  onClick={start}
                  title={"Run (" + (mac ? "⌘" : "Ctrl") + " Enter)"}
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                >
                  <Play className="fill-current" />
                  Run
                  <kbd aria-hidden className="ml-1 font-sans text-caption text-primary-foreground/60 pointer-coarse:hidden">
                    {mac ? "⌘↵" : "Ctrl ↵"}
                  </kbd>
                </Button>
              )}
            </>
          )}
        </header>
        <input
          hidden
          type="file"
          accept=".json"
          aria-label="Import shortcut file"
          ref={picker}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void importShortcut(file);
          }}
        />
        {problem && (
          <Notice alert>
            <span>Changes aren’t saved. {problem}</span>
            <Button size="xs" variant="outline" onClick={() => void retry()}>
              Try again
            </Button>
          </Notice>
        )}
        {!problem && (!store.worker || !editable || full) && (
          <Notice>
            {!editable
              ? "View only. You can run and export shortcuts. Ask the owner for edit access."
              : full
                ? "This file holds 50 shortcuts. Remove one to add another."
                : "This device keeps a temporary copy. Export your shortcuts, or open this file while signed in to keep them."}
          </Notice>
        )}
        {error && (
          <Notice alert>
            <span>{error.text}</span>
            {error.settings && (
              <Button size="xs" variant="outline" onClick={() => void alto.openSettings().catch((e: unknown) => setError({ text: message(e) }))}>
                Open Settings
              </Button>
            )}
          </Notice>
        )}
        {current ? (
          <Studio
            key={current.id}
            shortcut={current}
            change={update}
            editable={editable}
            snapshot={snapshot}
            run={start}
            running={!!running}
            stop={() => running?.abort()}
            pane={pane}
            show={setPane}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-sidebar px-gutter text-center">
            <p className="text-muted-foreground">
              {editable ? "No shortcuts yet. Make one, or bring back the three examples." : "This file has no shortcuts yet."}
            </p>
            {editable && (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => openName("new")}>
                  <Plus />
                  New shortcut
                </Button>
                <Button size="sm" variant="outline" onClick={restore}>
                  Restore examples
                </Button>
              </div>
            )}
          </div>
        )}
      </main>
      <Dialog open={!!dialog} onOpenChange={(open) => !open && setDialog(undefined)}>
        <DialogContent>
          {dialog === "run" ? (
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!current || !note.trim()) return;
                setDialog(undefined);
                void runOn(current, note);
              }}
            >
              <DialogHeader>
                <DialogTitle>Run “{current?.name}”</DialogTitle>
                <DialogDescription>Type or paste the note to run on. It isn’t saved.</DialogDescription>
              </DialogHeader>
              <Textarea
                aria-label="Note"
                autoFocus
                className="max-h-64 min-h-32 resize-none"
                maxLength={MAX_INPUT}
                placeholder="Type or paste a note…"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialog(undefined)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!note.trim()} title={"Run (" + (mac ? "⌘" : "Ctrl") + " Enter)"}>
                  <Play className="fill-current" />
                  Run
                </Button>
              </DialogFooter>
            </form>
          ) : dialog === "help" ? (
            <>
              <DialogHeader>
                <DialogTitle>How Shortcuts works</DialogTitle>
                <DialogDescription>Set up the steps once. Run them on each new note.</DialogDescription>
              </DialogHeader>
              <ol className="flex list-decimal flex-col gap-2 pl-5 text-body">
                <li>
                  Type, paste or import a note. It’s saved with the shortcut, and anyone on this file can read it. Turn on Ask each run to give a note at each
                  run instead, without saving it.
                </li>
                <li>
                  Add actions from the library, or with the plus between steps. Each action uses the previous result. Ask AI sends the items at its step to
                  Alto’s AI model. Every other action runs in this app.
                </li>
                <li>
                  Press Run or {mac ? "⌘" : "Ctrl"} Enter, review the list, then copy it into Docs or download Markdown. Running never changes another file.
                </li>
              </ol>
            </>
          ) : (
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim()) return;
                if (dialog === "new") append(newShortcut(name.trim()));
                else update({ name: name.trim() });
                setDialog(undefined);
              }}
            >
              <DialogHeader>
                <DialogTitle>{dialog === "new" ? "New shortcut" : "Rename shortcut"}</DialogTitle>
                <DialogDescription className="sr-only">Choose a name for your shortcut.</DialogDescription>
              </DialogHeader>
              <Input
                aria-label="Shortcut name"
                placeholder="Shortcut name"
                maxLength={80}
                value={name}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setName(e.target.value)}
              />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialog(undefined)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!name.trim()}>
                  {dialog === "new" ? "Create" : "Rename"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Vite can refresh the entry through several imports in the same edit.
const root: Root = import.meta.hot?.data.root ?? createRoot(document.getElementById("root")!);
if (import.meta.hot) {
  import.meta.hot.data.root = root;
  import.meta.hot.prune(() => root.unmount());
}
function open() {
  root.render(
    <p className="flex h-dvh items-center justify-center text-body text-muted-foreground" role="status">
      Opening shortcuts…
    </p>,
  );
  void openLibrary().then(
    (store) => root.render(<App store={store} />),
    (e) =>
      root.render(
        <div className="flex h-dvh flex-col items-center justify-center gap-3 px-gutter text-center text-body">
          <p role="alert">Couldn’t open shortcuts. {message(e)}</p>
          <Button size="sm" onClick={open}>
            Try again
          </Button>
        </div>,
      ),
  );
}
open();
