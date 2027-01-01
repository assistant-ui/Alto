// Blueprints' page: for reading, and for going through what agents changed, one change at a time. The list of
// blueprints (philosophies and specs), and what waits for you first: proposals to decide, and edits to look at. One
// blueprint as a page of text, under its constraints; every change as a plain file diff, and a
// revision as only what changed since you last looked at it. History and version diffs are the history screen's;
// screen state and live refreshes are kept apart from the screens. Everything is read from and written to the file's LiveWorker;
// nothing is kept here. Drawn with alto-ui, as nomOS and the Board are.
//
// Routes (the page's own paths, so a shell can open one: alto:navigate):
//   /                    what waits for you, the blueprints, the reviews, what went back to its author, the removed
//   /b/<id>              a blueprint, read whole; ?p=<n> puts that change in front, as its diff
//   /b/<id>/history      its versions (who made each, why, when), what wasn't taken, and removing or restoring it
//   /b/<id>/v/<n>        version n, as its diff from the one before
//   /r                   hunch reviews: trust per principle, the philosophy edits waiting, the reviews
//   /r/<n>               one review: its hunches, your agree or disagree on each, and the hunches it missed
import "./styles.css";
import { alto } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { Notice } from "alto-ui/kit/notice";
import { Toasts } from "alto-ui/kit/toasts";
import { Button } from "alto-ui";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useStatewire } from "statewire";
import { BlueprintScreen } from "./blueprint-screen";
import { HistoryScreen, VersionScreen } from "./history-screen";
import { decider, Header, isOwner, liveWorker, Page, plural, Quiet, reportSelection, Row, Screen, Section, setMarkSpace, setWorker, Tag, Time } from "./page";
import { ReviewScreen } from "./review-detail";
import { ReviewRow, ReviewsScreen } from "./review-list";
import type { Listed, Shown, Summary } from "./routes";
import { currentShown, initKept, onShown, openRoutes, refresh, show } from "./state";
import { openById, type Opened } from "../../shared/open-file";
import { showOpened } from "../../shared/show-app";

/** A change's tag in a list: what kind of decision it asks for (an edit, the common case, has none). */
function tagOf(p: Summary): string | undefined {
  if (p.kind === "constraint") return p.target === undefined ? "new constraint" : p.removal ? "constraint removal" : "constraint change";
  if (p.removal) return "removal";
  if (p.base === 0 && p.status === "pending") return "new";
  return undefined;
}

// The list.

function ListScreen({ s }: { s: Extract<Shown, { name: "list" }> }) {
  const { blueprints, waiting, waitingMore, back, backMore, removed, reviews, more } = s;
  const unjudged = reviews.filter((r) => r.waiting);
  const titles = new Map(blueprints.map((b) => [b.id, b.title]));
  const change = (p: Summary, meta: string) => {
    const tag = tagOf(p);
    return (
      <Row
        key={p.id}
        to={`/b/${p.blueprint}?p=${p.id}`}
        title={
          <>
            {titles.get(p.blueprint) ?? p.title}
            {tag && <Tag>{tag}</Tag>}
          </>
        }
        line={p.reason}
        meta={
          <>
            {`${p.by} · `}
            <Time at={p.updated} />
            {meta}
          </>
        }
      />
    );
  };
  const group = (title: string, list: Listed[]) =>
    list.length > 0 && (
      <Section title={title}>
        {list.map((b) => (
          <Row
            key={b.id}
            to={`/b/${b.id}`}
            title={
              <>
                {b.title}
                {b.waiting > 0 && <Tag>{plural(b.waiting, "change")}</Tag>}
              </>
            }
            line={b.summary || undefined}
            meta={
              <>
                {`Version ${b.version} · `}
                <Time at={b.updated} />
              </>
            }
          />
        ))}
      </Section>
    );
  return (
    <Screen header={<Header title={<AppName />} />}>
      {waiting.length > 0 && (
        <Section title={`Waiting for ${decider()}`}>
          {waiting.map((p) => change(p, `${p.edit ? ` · version ${p.version}` : ""}${p.revision > 1 ? " · revised" : ""}`))}
          {waitingMore && <Quiet className="my-2">{`Only the oldest ${waiting.length} are here.`}</Quiet>}
        </Section>
      )}
      {group("Philosophy", blueprints.filter((b) => b.kind === "philosophy"))}
      {group("Specs", blueprints.filter((b) => b.kind === "spec"))}
      {!blueprints.length && !removed.length && <Quiet>No blueprints yet. Agents write specs and propose philosophies here.</Quiet>}
      {reviews.length > 0 && (
        <Section title="Reviews">
          {unjudged.slice(0, 5).map((r) => (
            <ReviewRow key={r.id} r={r} />
          ))}
          <Row to="/r" line={`${more ? `The newest ${reviews.length}` : unjudged.length > 5 ? `All ${reviews.length}` : "All"} reviews, and how often ${isOwner() ? "you agree" : "the owner agrees"}`} />
        </Section>
      )}
      {back.length > 0 && (
        <Section title="Sent back with a comment" quiet>
          {back.map((p) => change(p, ` · waits for ${p.by}`))}
          {backMore && <Quiet className="my-2">{`Only the newest ${back.length} are here.`}</Quiet>}
        </Section>
      )}
      {removed.length > 0 && (
        <Section title="Removed" quiet>
          {removed.map((b) => (
            <Row
              key={b.id}
              to={`/b/${b.id}/history`}
              title={b.title}
              meta={
                <>
                  {`Removed in version ${b.version} · `}
                  <Time at={b.updated} />
                </>
              }
            />
          ))}
        </Section>
      )}
    </Screen>
  );
}

// Start.

/** The file's state: `head` moves with every change in it. */
type Live = { head: number };

function App() {
  const s = useSyncExternalStore(onShown, currentShown);
  // Live: each change in the file moves its head, and the page reads in what changed.
  const [transport] = useState(() => cloudTransport<Live>(liveWorker()));
  const { state, connection } = useStatewire<Live | undefined>({ transport });
  const head = state?.head;
  const heard = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (head === undefined) return;
    const was = heard.current;
    heard.current = head;
    // The first head too: a change between the first read and the stream's start shows without waiting for another.
    if (head !== was) refresh();
  }, [head]);
  if (!s) return null;
  // Writes go over REST, so a dropped stream only means what's shown may be behind.
  return (
    <>
      <Toasts connection={connection} canEdit={false} />
      {screenOf(s)}
    </>
  );
}

function screenOf(s: Shown) {
  switch (s.name) {
    case "list":
      return <ListScreen s={s} />;
    case "blueprint":
      return <BlueprintScreen key={s.page.id} s={s} />;
    case "history":
      return <HistoryScreen s={s} />;
    case "version":
      return <VersionScreen s={s} />;
    case "reviews":
      return <ReviewsScreen data={s} />;
    case "review":
      return <ReviewScreen key={s.shown.review.id} data={s} />;
    case "problem":
      return (
        <Screen header={<Header title={<AppName />} back={s.back} />}>
          <Notice tone="problem" title="Couldn't read this page" action={{ label: "Try again", run: show }}>{s.text}</Notice>
        </Screen>
      );
  }
}

const Problem = ({ why }: { why: ReactNode }) => (
  <Screen header={<Header title={<AppName />} />}>
    <div className="text-muted-foreground">{why}</div>
  </Screen>
);

async function start(): Promise<Opened> {
  reportSelection();
  try {
    setMarkSpace(await alto.markSpace());
  } catch {
    setMarkSpace(0);
  }
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor;
    if (!id) id = (await alto.files.open({ kind: "Blueprints" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Blueprints from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Blueprints file from Alto's Home." };
  initKept(id);
  return openById(id);
}

showOpened(
  start(),
  (worker) => {
    setWorker(worker);
    openRoutes();
    return (
      <Page>
        <App />
      </Page>
    );
  },
  (why) => (
    <Page>
      <Problem why={why} />
    </Page>
  ),
  { Button, className: "mt-4" },
);
