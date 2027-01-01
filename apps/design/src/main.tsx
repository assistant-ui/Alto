import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AltoEyes, EarlierChats, useAltoReady } from "alto-ui/alto-eyes";
import { AskAlto } from "alto-ui/ask-alto";
import { mayRestart, onRestart } from "alto-ui/restart";
import { isBusy, useAssistant } from "alto-ui/assistant";
import "alto-ui/caret-in-sight";
import { errorText } from "alto-ui/error-text";
import { useHere } from "alto-ui/here";
import { ShimmerText, Skeleton, SkeletonReveal, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { Sending } from "alto-ui/on-page-away";
import { RefusedWords } from "alto-ui/unsaved";
import { useRefusedWords } from "alto-ui/use-refused-words";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, State, Wire } from "../backend/src/host";
import { unpack, type Snapshot } from "../shared/snapshot";
import type { Change, PageEdit } from "../backend/src/store";
import { notKept, useKeepUnsent } from "../../shared/use-keep-unsent";
import type { Viewport } from "../../shared/viewport";
import { download } from "./project";
import { DesignAssistant } from "./assistant";
import { offerDesign } from "./offer";
import { FileBar } from "alto-ui/file-bar";
import { textOf } from "alto-ui/file-text";
import { elementOf } from "./canvas";
import { snapshot } from "./capture";
import { fontRules } from "../shared/output";
import { importPicture } from "./pictures";
import { Editor } from "./editor";
import { checkSize, drawing, edited, layers, readDesign, shownText, uid, type Design, type Op } from "../shared/model";
import { openFound, type Opened } from "../../shared/open-file";
import { showOpened } from "../../shared/show-app";

type Detail = { slot: number; doc: Design };

function optimistic(state: Wire, command: Statewire.Command<Commands>, current?: Detail) {
  if (command.method !== "edit") return;
  const [revision, changes, request, generated, page] = command.params;
  if (!page || !Array.isArray(changes) || (revision !== null && revision !== state.revision)) return;
  const doc = state.preview?.page === page ? state.preview.doc
    : current?.slot === state.pages.find((p) => p.id === page)?.slot ? current?.doc : undefined;
  if (!doc) return;
  try {
    const next = edited(doc, changes);
    // The file keeps its revision for it (store.ts): counted up here, what starts before the answer would be refused.
    if (!next) return;
    state.preview = { page, doc: next };
    state.revision++;
    state.drawing = generated ? { page, ...drawing(request, changes) } : null;
  } catch {
    return;
  }
}

/** The words `changes` write, by layer. */
const writtenIn = (changes: Op[]): Record<string, string> => Object.fromEntries(changes.flatMap((c) => (c.type === "set" && c.fields.text ? [[c.id, c.fields.text]] : [])));

function File({ worker }: { worker: LiveWorker }) {
  const kept = useKeepUnsent<Commands>(worker, ({ method, params }, answer) => (answer || method !== "edit" ? undefined : Array.isArray(params[1]) ? writtenIn(params[1]) : {}));
  const [transport] = useState(() => cloudTransport<Wire, Commands>(worker));
  const current = useRef<Detail>(undefined);
  const { state: wire, documents, getState, commands, invoke, connection, setContext } = useStatewire<Wire | undefined, Commands>({
    transport, optimistic: (draft, command) => optimistic(draft, command, current.current), ...kept.keeps,
  });
  const [requested, setRequested] = useState<string>();
  const item = wire?.pages.find((p) => p.id === requested) ?? wire?.pages[0];
  const page = item?.id;
  useEffect(() => { if (page && requested !== page) setRequested(page); }, [page, requested]);
  const [views] = useState(() => new Map<string, Viewport>());
  const pageScroll = useRef(0);
  const [layersOpen, showLayers] = useState(innerWidth >= 1100);
  const [retry, reload] = useState(0);
  const [problem, fail] = useState("");
  const live = connection.status === "connected";
  const loaded = useSyncExternalStore(
    (listen) => documents?.subscribe(listen) ?? (() => {}),
    () => page ? documents?.get("default", [page]) as { slot: number; doc: Snapshot | Design } | undefined : undefined,
  );
  const detail = useMemo(() => loaded && { slot: loaded.slot, doc: unpack(loaded.doc) }, [loaded]);
  current.current = detail;
  // The first page comes with the state, so opening a blank draft sends no command: one would mark it as used.
  const here = !!detail;
  useEffect(() => {
    if (!page || !live || here) return;
    let active = true;
    fail("");
    void commands.open(page).catch((e) => { if (active) fail(errorText(e)); });
    return () => { active = false; };
  }, [page, commands, live, retry, here]);
  const preview = wire?.preview;
  const doc = preview && preview.page === page ? preview.doc : detail?.slot === item?.slot ? detail?.doc : undefined;
  useEffect(() => {
    if (!page || doc || !live) return;
    const timer = setTimeout(() => fail("This page is taking too long to load."), 15000);
    return () => clearTimeout(timer);
  }, [page, !!doc, live, retry]);
  const state: State | undefined = wire && doc && page ? {
    ...wire, doc, page, here: wire.here.filter((p) => p.page === page),
    drawing: wire.drawing?.page === page ? wire.drawing : null,
  } : undefined;
  const [chosen, setChosen] = useState<{ page?: string; ids: string[] }>({ ids: [] });
  const selectedIds = chosen.page === page ? chosen.ids : [];
  const select = (ids: string[]) => setChosen({ page, ids });
  const selected = state && layers(state.doc.boards).find((n) => n.id === selectedIds[0]);
  const active = selected?.id;
  const context = useCallback((protocol: string, said: Record<string, unknown>) => setContext(protocol, { ...said, page, selected: active ?? null }), [setContext, page, active]);
  const people = useHere(worker, wire?.here, context);
  const me = people.find((p) => p.me)?.id;
  const canEdit = useCanWrite(worker);
  const [assistant] = useState(() => new DesignAssistant(worker.id));
  const working = useAssistant(assistant, (a) => a.turns.some(isBusy));
  const [toasts, say] = useState<Toast[]>([]);
  const words = useRefusedWords();
  const offer = useRef<ReturnType<typeof offerDesign>>(undefined);
  const [sending] = useState(() => new Sending());
  /** How many Undos, Redos and changes to the pages aren't answered. They show here only once they are. */
  const [waiting, wait] = useState(0);
  /** This page's last write and the number of unanswered batches of ops, including no-ops. Until the file replies, the local revision may be a guess. */
  const [sent] = useState({ last: undefined as string | undefined, counted: 0, choices: 0 });
  function choose(id: string | undefined) {
    sent.choices++;
    setRequested(id);
  }
  /** Opens the page an answer names, unless the person picks one before it comes, even the same page again. */
  function follow() {
    const { choices } = sent;
    return (id: string | undefined) => { if (choices === sent.choices) setRequested(id); };
  }
  useEffect(() => onRestart(() => sending.size || words.refused ? false : undefined, () => sending.settled()), [words.refused]);
  const shown = selected && shownText(state.doc, selected);
  useEffect(() => {
    alto.setSelection(selected ? { label: selected.name, text: shown } : null);
  }, [active, selected?.name, shown]);
  const fonts = useMemo(() => state ? fontRules(state.doc) : "", [state?.doc]);
  const shot = state?.shot;
  useEffect(() => {
    if (!shot || (!shot.image && shot.page !== page) || shot.user !== me || shot.revision !== state?.revision) return;
    const controller = new AbortController();
    const el = !shot.image && elementOf(shot.id);
    const capture = shot.image && canEdit ? importPicture(shot.image, controller.signal) : el ? snapshot(el, fonts) : Promise.resolve("");
    void capture.catch(() => "").then(async (data) => {
      if (!controller.signal.aborted) await commands.captured(shot.ticket, data);
    }).catch(() => {});
    return () => controller.abort();
  }, [shot?.ticket, me, page, state?.revision, canEdit]);

  async function run(work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (e) {
      if (!(e instanceof CloudError && e.code === "cancelled")) say([{ id: Date.now(), text: errorText(e), problem: true }]);
      return false;
    }
  }
  async function send(revision: number, changes: Change, request: string, generated = false, target = page) {
    if (Array.isArray(changes)) checkSize(changes);
    const now = revision === getState()!.revision;
    const answer = sending.add((generated ? notKept<typeof commands>(invoke) : commands).edit(now && sent.counted ? null : revision, changes, request, generated, target, now ? sent.last : undefined));
    sent.last = request;
    if (Array.isArray(changes)) {
      sent.counted++;
      return answer.finally(() => sent.counted--);
    }
    wait((n) => n + 1);
    return answer.finally(() => wait((n) => n - 1));
  }
  const edit = (changes: Op[] | "undo" | "redo", revision = getState()!.revision) => run(async () => {
    try {
      const open = follow();
      const receipt = await send(revision, changes, uid());
      if (!Array.isArray(changes)) {
        open(receipt.page);
        offer.current?.undid();
      }
    } catch (e) {
      if (Array.isArray(changes)) {
        words.add(e, writtenIn(changes));
      }
      throw e;
    }
  });
  const manage = (target: string, op: PageEdit, revision = state!.revision) => run(async () => {
    const open = follow();
    const receipt = await send(revision, op, uid(), false, target);
    if (op.type === "create" || (op.type === "delete" && target === page)) open(receipt.page);
  });
  const importPages = (file: File) => run(async () => {
    const open = follow();
    if (file.size > 64000000) throw new Error("Choose a design file up to 64 MB.");
    const text = await textOf(file);
    const data = JSON.parse(text);
    const pages = data?.pages ?? [{ name: file.name.replace(/\.json$/i, ""), design: data }];
    if (!Array.isArray(pages) || !pages.length) throw new Error("This file holds up to 100 pages.");
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
    const now = getState()!;
    const validated = pages.map(({ name, design }, index) => {
      if (typeof name !== "string" || !name.trim() || name.length > 100) throw new Error("Check the page names in this file.");
      const from = digest + "/" + index;
      return { name, design: readDesign(design), from, here: now.pages.filter((p) => p.from === from) };
    });
    // An import that stopped halfway goes on where it stopped. One that is here whole is added again.
    const times = Math.max(...validated.map((p) => p.here.length));
    const whole = validated.every((p) => p.here.length === times);
    let left = validated.filter((p) => whole || p.here.length < times).length;
    if (left + (now.pages[0]!.slot || now.pages.length > 1 ? now.pages.length : 0) > 100) throw new Error("This file holds up to 100 pages.");
    let revision = now.revision, target = page;
    for (const { name, design, from, here } of validated) {
      if (!whole && here.length === times) {
        target = here.at(-1)!.id;
        continue;
      }
      try {
        const receipt = await send(revision, { type: "import", name, design, from }, uid(), false, target);
        revision = receipt.revision;
        target = receipt.page;
        left--;
      } catch (error) {
        throw new Error("Imported " + (validated.length - left) + " of " + validated.length + " pages. " + errorText(error));
      }
    }
    open(target);
  });
  const backup = () => void run(async () => {
    if (!state) return;
    const pages = [];
    for (const { id, name } of state.pages) pages.push({ id, name, design: await commands.readPage(id, state.revision) });
    download("Design", ".json", new Blob([JSON.stringify({ pages })], { type: "application/json" }));
  });
  if (state) assistant.desk = {
    page: state.page,
    doc: state.doc, revision: state.revision, selected: active,
    write: canEdit ? (changes, revision, request) => send(revision, changes, request, true) : undefined,
  };
  else assistant.desk = undefined;
  /** Alto's own assistant works in this file, and Design's has no answer to end. */
  const ready = useAltoReady();
  const altos = ready && !working;
  // From the first page shown on: a page that loads later is no reason to make the offer anew, which would forget what the assistant changed.
  const shownOnce = useRef(false);
  shownOnce.current ||= !!state;
  const known = shownOnce.current;
  // Alto's works on the same, on whichever page is open.
  useEffect(() => {
    if (!known || !ready) return;
    const one = offer.current = offerDesign(() => {
      if (!assistant.desk) throw new Error("The page is still loading. Try again in a moment.");
      return assistant.desk;
    }, canEdit);
    return () => (offer.current = undefined, one.stop());
  }, [known, ready, canEdit, assistant]);
  return <>
    {working && canEdit && <div className="pill is-words design-working" role="status"><ShimmerText>Working on the design…</ShimmerText></div>}
    {waiting > 0 && live && !working && <div className="pill is-words design-working is-late" role="status"><ShimmerText>Saving…</ShimmerText></div>}
    {fonts && <style>{fonts}</style>}
    {!state && <FileBar />}
    {!state && problem ? <div className="alone" role="alert">{problem}
        <button className="outline-btn" onClick={() => reload(retry + 1)}>Try again</button></div> :
      !state && connection.degraded ? <Waiting worker={worker} connection={connection} what="design" /> :
      <SkeletonReveal loading={!state} skeleton={<div className="alone"><Skeleton width={240} height={160} /></div>}>
        {state && <main className="design-editor"><Editor key={state.page} writing={sent.counted > 0} waiting={waiting > 0} {...{ views, pageScroll, layersOpen, showLayers, choose, manage, importPages, backup, worker, state, canEdit, me, selectedIds, select, people, edit, run }} earlier={altos && <EarlierChats assistant={assistant} app="Design" />}>
          {altos ? <AltoEyes /> : <AskAlto assistant={assistant} placeholder={canEdit ? "Work with this design" : "Ask about this design"} mayRestart={mayRestart} />}
        </Editor></main>}
      </SkeletonReveal>}
    <RefusedWords words={words} name="Design text.txt" />
    <Toasts connection={connection} canEdit={canEdit} toasts={[...kept.toasts, ...toasts]} onClose={(id) => (kept.close(id), say((all) => all.filter((t) => t.id !== id)))} />
  </>;
}

function start(): Promise<Opened> {
  return openFound("Design", "Open a Design file from Alto.", errorText);
}

showOpened(
  start(),
  (worker) => <File worker={worker} />,
  (why) => (
    <>
      <FileBar />
      <div className="alone" role="alert">{why}</div>
    </>
  ),
);
