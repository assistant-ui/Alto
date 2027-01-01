// A registry file: the components its people added, over Alto's own. Everyone on the file sees a change at once.
import { Add01Icon, Copy01Icon, Note01Icon, PencilEdit02Icon, PlayIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AltoEyes, useAltoReady } from "alto-ui/alto-eyes";
import { copyText } from "alto-ui/clipboard";
import { errorText } from "alto-ui/error-text";
import { findByName } from "alto-ui/find";
import { cx, Icon, IconButton, Pop, Segments, Skeleton, SkeletonReveal, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { Code } from "alto-ui/kit/code";
import { useDark } from "alto-ui/kit/theme";
import { useCanWrite } from "alto-ui/live";
import { useOnce } from "alto-ui/once";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { EXAMPLE, svgOf, type Component } from "../shared/item";
import type { Desk } from "./assistant";
import { AppBar } from "./bar";
import { ADD, Command } from "./command";
import { Editor } from "./editor";
import { Full, openFull, useFull } from "./full";
import { Kit, KitFull } from "./kit";
import { offerComponents, type Mode } from "./offer";
import { Svg } from "./svg";
import { PreviewHeights, View } from "./view";

/** What its open tab shows: an icon, or the component once somebody ran it, or its code. */
function Body({ component: { id, title, files }, code, running, dark, onRun, fill }: { component: Component; code: boolean; running: boolean; dark: boolean; onRun: () => void; fill?: boolean }) {
  const svg = svgOf(files);
  return (
    <div className="views">
      <div className="stage" inert={code}>
        {svg ? (
          <Svg svg={svg} title={title} dark={dark} />
        ) : running ? (
          <View id={id} files={files} dark={dark} title={title} fill={fill} />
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

/** The one of them that is open over the whole page. */
function TeamFull({ components, runs, dark, onRun, onCopy }: { components: Component[]; runs: (id: string) => boolean; dark: boolean; onRun: (id: string) => void; onCopy: (name: string) => Promise<boolean> }) {
  const { id, ...full } = useFull();
  const component = components.find((c) => c.id === id);
  if (!component) return null;
  return (
    <Full key={component.id} id={component.id} name={component.title} about={component.about} {...full} foot={<Command start={`${ADD}…`} end={`/${component.name}.json`} onCopy={() => onCopy(component.name)} />}>
      {(view) => <Body component={component} code={view === "code"} running={runs(component.id)} dark={dark} onRun={() => onRun(component.id)} fill />}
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

/** An icon's box: the icon, its name, and on it what is done with it. */
function IconCell({ component: { id, title, files }, svg, dark, onEdit, onProblem }: { component: Component; svg: string; dark: boolean; onEdit?: () => void; onProblem: (e: unknown) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    copyText(files[0]!.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, onProblem);
  return (
    <section id={id} className="cell is-svg" aria-label={title}>
      <Svg svg={svg} title="" dark={dark} />
      <h2>
        <button type="button" className="cell-name" onClick={() => openFull(id)}>{title}</button>
      </h2>
      <div className="cell-end">
        <IconButton swap icon={copied ? Tick02Icon : Copy01Icon} label={copied ? "Copied" : "Copy SVG"} onClick={() => void copy()} />
        {onEdit && <IconButton icon={PencilEdit02Icon} label="Edit" onClick={onEdit} />}
      </div>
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
  /**
   * The components that run, each by the version that does. The first press runs them all as they are: it says the person trusts who wrote them.
   * Whatever is written after that waits for a press on it, by whom or what ever, but what this person typed themselves in one that ran (Editor).
   */
  const [ran, setRan] = useState<ReadonlyMap<string, number>>();
  const runs = (id: string) => !!ran && ran.get(id) === state?.components.find((c) => c.id === id)?.version;
  const run = (id: string) =>
    setRan((was) => {
      const now = state?.components ?? [];
      return new Map([...(was ?? now.map((c) => [c.id, c.version] as const)), ...now.flatMap((c) => (c.id === id ? [[id, c.version] as const] : []))]);
    });
  /** The component being written: one of the file's, or a new one. */
  const [editing, setEditing] = useState<{ component?: Component; icon?: boolean }>();
  const [heights] = useState(() => new Map<string, number>());
  /** Where the page was as the editor opened, and where on the screen the component to change was: others over it may be higher or lower after it. */
  const place = useRef<{ page: number; id?: string; cell: number }>(undefined);
  const topOf = (id?: string) => (id && document.getElementById(id)?.getBoundingClientRect().top) || 0;
  const write = (one: { component?: Component; icon?: boolean }) => {
    const id = one.component?.id;
    place.current = { page: document.querySelector("main.page")!.scrollTop, id, cell: topOf(id) };
    setEditing(one);
  };
  // The editor takes the page's place, and the list comes back drawn anew: it goes on from there.
  useLayoutEffect(() => {
    const [was, page] = [place.current, document.querySelector("main.page")];
    if (editing || !was || !page) return;
    page.scrollTo(0, was.page);
    if (was.id && document.getElementById(was.id)) page.scrollBy(0, topOf(was.id) - was.cell);
  }, [editing]);
  const say = (toast: Omit<Toast, "id">) => {
    const id = Date.now();
    setToasts([{ ...toast, id }]);
    if (!toast.action && !toast.good) setTimeout(() => setToasts((now) => now.filter((t) => t.id !== id)), toast.problem ? 8000 : 4000);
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
  const desk = useRef<Desk>({ components: [] });
  const [added, setAdded] = useState<string>();
  desk.current = { ...desk.current, components: state?.components ?? [], commands: canEdit ? commands : undefined, onAdded: setAdded };
  const mode: Mode = editing ? "write" : canEdit ? "add" : "read";
  const known = !!state;
  const ready = useAltoReady();
  useEffect(() => (known && ready ? offerComponents(() => desk.current, mode) : undefined), [known, mode, ready]);
  // What it or the editor added comes into view: it stands last, and the page may be anywhere.
  const here = !editing && !!added && !!state?.components.some((c) => c.id === added);
  useEffect(() => {
    if (!here) return;
    // Clearing a search scrolls to the top, so that comes first.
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
          file={worker.id}
          component={editing.component}
          icon={editing.icon}
          components={state.components}
          commands={commands}
          once={once}
          connection={connection}
          runs={!editing.component || runs(editing.component.id)}
          onTyped={(id, version) => setRan((was) => was && new Map([...was, [id, version]]))}
          onDraw={(open) => void (desk.current.open = open)}
          // A save or a remove may be answered once another one is open: that one stays.
          onClose={(made) => (setEditing((now) => (now === editing ? undefined : now)), made && setAdded(made))}
        />
        <AltoEyes />
      </>
    );
  if (!state && connection.degraded)
    return (
      <>
        <AppBar file={worker.id} />
        <Waiting connection={connection} worker={worker} what="components" />
      </>
    );
  const all = state?.components ?? [];
  const found = query.trim() ? findByName(all, query, (c) => c.title) : all;
  const icons = found.flatMap((component) => {
    const svg = svgOf(component.files);
    return svg ? [{ component, svg }] : [];
  });
  const others = found.filter((c) => !svgOf(c.files));
  /** A registry of icons: Alto's components aren't listed under them. */
  const onlyIcons = all.length > 0 && all.every((c) => svgOf(c.files));
  const edit = (component: Component) => (canEdit ? () => write({ component }) : undefined);
  return (
    <>
      <main className="page is-kit">
        <h1 className="sr-only">Registry</h1>
        <SkeletonReveal loading={!state} skeleton={<Wait />}>
          {state && (
            <>
              <h2 className="about lead">{onlyIcons ? `${all.length} ${all.length === 1 ? "icon" : "icons"}` : all.length ? "Added here" : canEdit ? "Nothing added yet. What you add shows here for everyone on this file." : "Nothing added yet."}</h2>
              {icons.length > 0 && (
                <div className="grid is-svgs">
                  {icons.map(({ component, svg }) => (
                    <IconCell key={component.id} component={component} svg={svg} dark={dark} onEdit={edit(component)} onProblem={(e) => say({ text: errorText(e), problem: true })} />
                  ))}
                </div>
              )}
              {others.length > 0 && (
                <PreviewHeights value={heights}>
                  <div className="grid">
                    {others.map((c) => (
                      <Cell key={c.id} component={c} running={runs(c.id)} dark={dark} onRun={() => run(c.id)} onEdit={edit(c)} onCopy={() => copy(c.name)} />
                    ))}
                  </div>
                </PreviewHeights>
              )}
              <Kit query={query} hidden={onlyIcons} quiet={found.length > 0} />
            </>
          )}
        </SkeletonReveal>
      </main>
      <AltoEyes />
      <AppBar file={worker.id} query={query} onQuery={setQuery} viewOnly={!!state && !canEdit} onShare={share}>
        {state && canEdit && (
          <button type="button" className="pill is-words is-add" onClick={() => write({ icon: onlyIcons })}>
            <Icon name={Add01Icon} />
            <span>{onlyIcons ? "Add icon" : "Add component"}</span>
          </button>
        )}
      </AppBar>
      <TeamFull components={all} runs={runs} dark={dark} onRun={run} onCopy={copy} />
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
