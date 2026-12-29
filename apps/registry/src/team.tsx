// A registry file: the components its people added, over Alto's own. Everyone on the file sees a change at once.
import { Add01Icon, Note01Icon, PencilEdit02Icon, PlayIcon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { copyText } from "alto-ui/clipboard";
import { errorText } from "alto-ui/error-text";
import { findByName } from "alto-ui/find";
import { cx, Icon, IconButton, Pop, Segments, Skeleton, SkeletonReveal, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { Code } from "alto-ui/kit/code";
import { useDark } from "alto-ui/kit/theme";
import { useCanWrite } from "alto-ui/live";
import { useOnce } from "alto-ui/once";
import { useEffect, useRef, useState } from "react";
import { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { EXAMPLE, type Component } from "../shared/item";
import { Ask } from "./ask";
import { assistantOf } from "./assistant";
import { Bar } from "./bar";
import { ADD, Command } from "./command";
import { Editor } from "./editor";
import { Full, openFull, useFull } from "./full";
import { Kit, KitFull } from "./kit";
import { View } from "./view";

/** What its open tab shows: the component, once somebody ran it, or its code. */
function Body({ component: { title, files }, code, running, dark, onRun, fill }: { component: Component; code: boolean; running: boolean; dark: boolean; onRun: () => void; fill?: boolean }) {
  return (
    <div className="views">
      <div className="stage" inert={code}>
        {running ? (
          <View files={files} dark={dark} title={title} fill={fill} />
        ) : (
          <button type="button" className="outline-btn" onClick={onRun}>
            <Icon name={PlayIcon} />
            Run
          </button>
        )}
      </div>
      {code && (
        <div className="source">
          {files.filter((f) => f.path !== EXAMPLE).map((f) => (
            <Code key={f.path} code={f.text.trimEnd()} language={f.path.split(".").pop()} title={files.length > 1 ? f.path : undefined} bare />
          ))}
        </div>
      )}
    </div>
  );
}

/** The one of them that is open over the whole page (full.tsx). */
function TeamFull({ components, running, dark, onRun, onCopy }: { components: Component[]; running: boolean; dark: boolean; onRun: () => void; onCopy: (name: string) => Promise<boolean> }) {
  const { id, ...full } = useFull();
  const component = components.find((c) => c.id === id);
  if (!component) return null;
  return (
    <Full key={component.id} id={component.id} name={component.title} about={component.about} {...full} foot={<Command start={`${ADD}…`} end={`/${component.name}.json`} onCopy={() => onCopy(component.name)} />}>
      {(view) => <Body component={component} code={view === "code"} running={running} dark={dark} onRun={onRun} fill />}
    </Full>
  );
}

function Cell({ component, running, dark, onRun, onEdit, onCopy }: { component: Component; running: boolean; dark: boolean; onRun: () => void; onEdit?: () => void; onCopy: () => Promise<boolean> }) {
  const { title, name, about } = component;
  const [code, setCode] = useState(false);
  return (
    <section id={component.id} className={cx("cell", code && "is-code")} aria-label={title}>
      <div className="cell-head">
        <h2>
          <button type="button" className="cell-name" onClick={() => openFull(component.id)}>{title}</button>
        </h2>
        <div className="cell-end">
          {about && (
            <Pop label={`Notes on ${title}`} align="end" trigger={<IconButton icon={Note01Icon} label="Notes" />}>
              <p className="note">{about}</p>
            </Pop>
          )}
          {onEdit && <IconButton icon={PencilEdit02Icon} label="Edit" onClick={onEdit} />}
          <Segments label={title} value={code ? "code" : "preview"} options={[{ value: "preview", label: "Preview" }, { value: "code", label: "Code" }]} onChange={(to) => setCode(to === "code")} />
        </div>
      </div>
      <Body component={component} code={code} running={running} dark={dark} onRun={onRun} />
      <Command start={`${ADD}…`} end={`/${name}.json`} onCopy={onCopy} />
    </section>
  );
}

export function Team({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, outbox } = useStatewire<State | undefined, Commands>({ transport });
  const once = useOnce(outbox);
  const canEdit = useCanWrite(worker);
  const dark = useDark();
  const [query, setQuery] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  /** One press runs them all: it says the person trusts who writes here. */
  const [running, setRunning] = useState(false);
  /** The component being written: one of the file's, or a new one. */
  const [editing, setEditing] = useState<{ component?: Component }>();
  const say = (toast: Omit<Toast, "id">) => {
    const id = Date.now();
    setToasts([{ ...toast, id }]);
    if (!toast.action) setTimeout(() => setToasts((now) => now.filter((t) => t.id !== id)), toast.problem ? 8000 : 4000);
  };

  /** One at a time: each press asks for an address of its own. */
  const asking = useRef(false);
  const copy = async (name: string): Promise<boolean> => {
    if (asking.current) return false;
    asking.current = true;
    try {
      let made = await worker.call<{ url: string } | { closed: true }>("link", name);
      if ("closed" in made) {
        if (!worker.roles.includes("owner")) return say({ text: "Install links are off", detail: "Ask the registry's owner to copy a command once. That turns them on for everyone here.", problem: true }), false;
        if (!(await alto.requestOpenWeb()).open) return false;
        made = await worker.call<{ url: string } | { closed: true }>("link", name);
        if ("closed" in made) return false;
      }
      const command = `${ADD}"${made.url}"`;
      const copied = { text: "Copied", detail: "The command works for an hour.", good: true };
      // A browser may take the press as too long ago by now: the toast has another.
      return await copyText(command).then(
        () => (say(copied), true),
        () => (say({ text: "Your command is ready", action: { label: "Copy", run: () => void copyText(command).then(() => say(copied), (e: unknown) => say({ text: errorText(e), problem: true })) } }), false),
      );
    } catch (e) {
      return say({ text: errorText(e), problem: true }), false;
    } finally {
      asking.current = false;
    }
  };

  // The assistant works on the file as it is now, and in the editor while that is open.
  const assistant = assistantOf(worker.id);
  const [added, setAdded] = useState<string>();
  assistant.desk = { ...assistant.desk, components: state?.components ?? [], commands: canEdit ? commands : undefined, onAdded: setAdded };
  // What it added comes into view: it stands last, and the page may be anywhere.
  const here = !editing && !!added && !!state?.components.some((c) => c.id === added);
  useEffect(() => {
    if (!here) return;
    // Clearing a search scrolls to the top (kit.tsx), so that comes first.
    if (query) return setQuery("");
    setAdded(undefined);
    requestAnimationFrame(() => document.getElementById(added)?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  }, [here, query]);
  const share = () => void alto.share().catch((e: unknown) => say({ text: errorText(e), problem: true }));

  if (editing && state)
    return (
      <>
        <Editor
          key={editing.component?.id ?? "new"}
          component={editing.component}
          components={state.components}
          commands={commands}
          once={once}
          connection={connection}
          onDraw={(open) => void (assistant.desk = { ...assistant.desk, open })}
          onClose={() => setEditing(undefined)}
        />
        <Ask assistant={assistant} mode="write" components={state.components} />
      </>
    );
  if (!state && connection.degraded)
    return (
      <>
        <Bar />
        <Waiting connection={connection} worker={worker} what="components" />
      </>
    );
  const all = state?.components ?? [];
  const found = query.trim() ? findByName(all, query, (c) => c.title) : all;
  return (
    <>
      <main className="page is-kit">
        <h1 className="sr-only">Registry</h1>
        <SkeletonReveal loading={!state} skeleton={<Wait />}>
          {state && (
            <>
              <h2 className="about lead">{all.length ? "Added here" : canEdit ? "Nothing added yet. What you add shows here for everyone on this file." : "Nothing added yet."}</h2>
              {found.length > 0 && (
                <div className="grid">
                  {found.map((c) => (
                    <Cell key={c.id} component={c} running={running} dark={dark} onRun={() => setRunning(true)} onEdit={canEdit ? () => setEditing({ component: c }) : undefined} onCopy={() => copy(c.name)} />
                  ))}
                </div>
              )}
              <Kit query={query} quiet={found.length > 0} />
            </>
          )}
        </SkeletonReveal>
      </main>
      {state && <Ask assistant={assistant} mode={canEdit ? "add" : "read"} components={state.components} />}
      <Bar query={query} onQuery={setQuery} viewOnly={!!state && !canEdit} onShare={share}>
        {state && canEdit && (
          <button type="button" className="pill is-words is-add" onClick={() => setEditing({})}>
            <Icon name={Add01Icon} />
            <span>Add component</span>
          </button>
        )}
      </Bar>
      <TeamFull components={all} running={running} dark={dark} onRun={() => setRunning(true)} onCopy={copy} />
      {state && <KitFull />}
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((now) => now.filter((t) => t.id !== id))} />
    </>
  );
}

const Wait = () => (
  <div className="column">
    <Skeleton width="40%" />
    <Skeleton width="100%" height={240} radius={16} />
  </div>
);
