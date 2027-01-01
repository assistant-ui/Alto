// The panel beside Explore: all there is to say of the app whose row was pressed, and what can be done with it. It is the
// one Library has (alto-ui/app-info), with its own styles kept inside it, and Alto answers it
// right here, as it answers Library's (appSays). Signed out the store's lists can't be read, so it says
// what Explore's own row does. It is drawn in Layout's place beside the page (BesidePage), out of the
// scrolling page and of its styles.
import "alto-ui/kit/waiting.css?scoped=app-info";
import "alto-ui/kit/motion.css?scoped=app-info";
import "alto-ui/kit/buttons.css?scoped=app-info";
import "alto-ui/kit.css?scoped=app-info";
import "alto-ui/app-info.css?scoped=app-info";
import { ago } from "alto-ui/ago";
import { AppInfo, AppInfoSkeleton, AppPicture, Fact, sentence, type Thing } from "alto-ui/app-info";
import { answerWith, askFor, canSay, customLimitText, onSaid, readTools, type ListedApp } from "alto-ui/app-info/says";
import { extOf } from "../../components/file-name";
import { usePictureOf } from "../../components/icon-set";
import { formatSize } from "alto-ui/files";
import { SkeletonReveal } from "alto-ui/kit";
import { fromTable } from "alto-ui/from-table";
import { typedDollars } from "alto-ui/typed-number";
import { useMinute } from "alto-ui/use-minute";
import { useEffect, useMemo, useReducer, useRef, useState, type FormEvent } from "react";
import type { App } from "../../../explore/app-details";
import { picture } from "../../../explore/picture";
import { CATEGORIES, OTHER_CATEGORY } from "../../../explore/categories";
import { onAppsChanged } from "../records/store";
import { CloudError } from "../../platform/cloud/request";
import { useAccount } from "../../account/session";
import { stillComing, type FileTree } from "../../files/listing/tree";
import { listedOnHome, appRow, appSays, forkListed, listedApp, pinListed, removeListed } from "../../files/library";
import { openOther, OTHER } from "./other-apps";
import { usePinned } from "../../shell/sidebar/pinned";
import { tryApp } from "../../runtime/sandbox/inline-frames";
import { say } from "../../shell/panels/say";
import { hostsThat, useFiles } from "../../files/listing/use-files";
import { useOpenApp } from "../../files/opening/use-open-app";
import { startWork } from "../../shell/tabs/work";
import { Dialog, dialogActions, useHeld } from "../../components/dialog";
import { ConfirmDialog } from "../../components/home-sheets";
import { appFieldError, nameField, sheetLook } from "../../components/looks";
import { usePlaceGone } from "../updates/place-gone-notice";
import { placeGoneText } from "../updates/place-gone";
import { OPEN_FORK, type ForkAsk } from "../../shell/shell-actions";
import { hostLabel } from "../../files/location";
import type { HomeFile } from "../../files/listing/entries";
import { openHomeFile } from "../../files/opening/open-file";
import type { Api } from "../../../../../packages/app-bundle/src/swbn/manifest";

answerWith(async (key) => {
  const said = await appSays(key, true);
  if (!said) throw new Error("Alto can't say that.");
  return said;
});

/** The app it is about: by its DID, and by its row in Explore, where it has one. */
export interface Shown {
  did: string;
  app?: App;
}

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const failed = (e: unknown) => void ((e instanceof CloudError && e.code === "cancelled") || say(words(e), true));
/** How soon the lists of what isn't here are asked for again, while they are being read. */
const AGAIN_MS = 500;

/** What Alto says of it, read again as the apps here change. Undefined until it first has. */
function useRow(did: string) {
  const [row, setRow] = useState<{ did: string; app?: ListedApp; coming: boolean }>();
  const read = useRef(() => {});
  useEffect(() => {
    let run = 0;
    let again: ReturnType<typeof setTimeout> | undefined;
    read.current = () => {
      const mine = ++run;
      clearTimeout(again);
      appRow(did).then(
        (said) => {
          if (mine !== run) return;
          setRow({ did, ...said });
          if (said.coming) again = setTimeout(read.current, AGAIN_MS);
        },
        () => mine === run && setRow((was) => (was?.did === did ? was : { did, coming: false })),
      );
    };
    read.current();
    const off = onAppsChanged(() => read.current());
    return () => {
      run++;
      clearTimeout(again);
      off();
    };
  }, [did]);
  return { row: row?.did === did ? row : undefined, setRow, read: () => read.current() };
}

/** An app of Explore's list as Library would have it, for whoever can't read that. */
const ofRow = ({ did, name, icon, publisher, description, category, soon }: App): ListedApp => ({
  key: OTHER + did,
  did,
  name,
  by: `by ${publisher}`,
  ...(icon ? { icon } : {}),
  description,
  category: fromTable(CATEGORIES, category) ?? OTHER_CATEGORY,
  away: true,
  ...(soon ? { soon: true as const } : {}),
});

/** The files of `app`, by the DID of the person's own copy, which may still be on its old one: the last opened first, with what Library says of each and of those that aren't here. */
function filesOf(tree: FileTree | Error | undefined, { did, icon }: ListedApp, open: (f: HomeFile) => void): { things: Thing[]; coming?: boolean; unread?: string } {
  if (!tree) return { things: [], coming: true };
  if (tree instanceof Error) return { things: [], unread: "Couldn't list its files." };
  const files = tree.files.filter((f) => f.app.bundleId === did).sort((a, b) => (b.at ?? b.updated ?? 0) - (a.at ?? a.updated ?? 0));
  const lost = hostsThat(tree, "unreachable").map(hostLabel);
  return {
    things: files.map((f): Thing => {
      const at = f.updated ?? f.at;
      const known = [f.size === undefined ? "" : formatSize(f.size), at === undefined ? "" : ago(at)].filter(Boolean).join(" · ");
      return {
        id: f.key,
        name: f.title,
        ext: extOf(f),
        picture: <AppPicture app={{ name: f.app.name, icon: icon ?? f.app.icon }} size={18} />,
        end: known ? sentence(known) : f.draft ? "Draft" : hostLabel(f.host),
        onPress: () => open(f),
      };
    }),
    coming: hostsThat(tree, "loading").some((host) => stillComing(tree, host, did)),
    unread: tree.silent?.has(did) ? "Couldn't list its files." : lost.length ? `Couldn't list the files on ${new Intl.ListFormat("en").format(lost)}.` : undefined,
  };
}

/** A copy of it, running, once the panel has come in. */
function Live({ app }: { app: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string>();
  const place = usePlaceGone(() => box.current?.querySelector("iframe"), true, { keyboard: false });
  useEffect(() => {
    let gone = false;
    let stop: (() => void) | undefined;
    const fail = (why: string) => {
      if (gone) return;
      console.warn(`The preview didn't start: ${why}`);
      setProblem(why.length > 120 ? "Couldn't start the preview." : why);
    };
    const start = setTimeout(() => {
      setProblem(undefined);
      void tryApp(box.current!, app, { loaded: () => {}, fail, placeGone: (of) => !gone && place.gone(of) }, startWork).then(
        (off) => (gone ? off() : void (stop = off)),
        (e: unknown) => fail(words(e)),
      );
    }, 350);
    return () => {
      gone = true;
      clearTimeout(start);
      stop?.();
    };
  }, [app]);
  return (
    <>
      <div ref={box} hidden={!!problem} className="preview-live [&>iframe]:block [&>iframe]:size-full [&>iframe]:border-0 [&>iframe]:rounded-[8px]" />
      {problem ? <p className="max-w-full wrap-anywhere">{problem}</p> : place.name && <p role="status">{placeGoneText(place.name)}</p>}
    </>
  );
}

/** What it needs and may use, in words, for whoever Alto can't say its permissions to. A name this Alto doesn't know is shown as written. */
const USES: Record<Api, string> = { ai: "AI", microphone: "Microphone", files: "Your files", install: "Installing apps", "sign-in": "Your sign-in", notifications: "Notifications", agents: "Your agents", drafts: "Making apps", "file-fetch": "Its other files" };

interface Asked {
  title: string;
  text: string;
  label: string;
  like: string;
  action: string;
  dollars?: boolean;
  value: string;
  done: (value: string) => Promise<void>;
}
/** Asks for a line of words, and stays with what is wrong with it. */
function AskDialog({ ask, onClose }: { ask: Asked; onClose: () => void }) {
  const [value, setValue] = useState(ask.value);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const held = useHeld(busy);
  const dialog = useRef<HTMLDialogElement>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    ask.done(value.trim()).then(onClose, (why: unknown) => {
      if (!dialog.current?.open) return failed(why);
      setError(words(why));
      setBusy(false);
    });
  };
  return (
    <Dialog className={sheetLook} dismissOnBackdrop ref={dialog} busy={held} running={busy} onClose={onClose} heading={ask.title} description={ask.text}>
      <form className="mt-4" noValidate onSubmit={submit}>
        <label className={nameField} data-invalid={error ? "" : undefined}>
          <input type="text" autoFocus aria-label={ask.label} aria-invalid={!!error} placeholder={ask.like} inputMode={ask.dollars ? "decimal" : "url"} autoCapitalize="off" autoComplete="off" spellCheck={false} maxLength={2048} value={value} onChange={(e) => (setValue(e.target.value), setError(undefined))} onFocus={(e) => e.currentTarget.select()} />
        </label>
        {error && (
          <p className={appFieldError} role="alert">
            {error}
          </p>
        )}
        <div className={dialogActions}>
          <button type="button" className="ghost" disabled={held} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!value.trim() || busy}>
            {ask.action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** `add` and `adding`: as its button in the list. `onShow`: another app's info, here. */
export function ExploreInfo({ shown: { did, app: listed }, add, adding, onShow }: { shown: Shown; add: (app: App) => void; adding: (app: App) => boolean; onShow: (to: Shown) => void }) {
  useMinute();
  const signedIn = useAccount().status === "signed-in";
  const pictureOf = usePictureOf();
  const { row, setRow, read } = useRow(did);
  const { launch, goFromHere } = useOpenApp(failed);
  const pinned = usePinned();
  const tree = useFiles();
  const [asked, setAsked] = useState<Asked>();
  const [question, setQuestion] = useState<{ title: string; text: string; action: string; answer: (yes: boolean) => void }>();
  // What was asked of it says more in the rows above: whether its publisher is checked, and whether it has a start page.
  const [, heard] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onSaid(heard), []);
  const known = useMemo((): ListedApp | undefined => {
    const said = row?.app;
    return said ? { ...said, icon: said.icon ?? listed?.icon } : row && listed ? ofRow(listed) : undefined;
  }, [row, listed]);
  const app = known && { ...known, icon: pictureOf(known.did, known.icon) };
  const said = !!row?.app;
  useEffect(() => {
    if (!said || !app || app.soon) return;
    if (canSay("publisher", app)) void askFor("publisher", app).catch(() => {});
    void readTools(app).catch(() => {}).then(heard);
  }, [said, app?.key, app?.version]);

  if (!app) {
    // One that is gone, and that Explore doesn't list.
    if (row) return <p className="m-0 py-1 px-4 text-ui leading-ui text-kit-ink-2">That app isn't here any more.</p>;
  }
  const change = (now: Partial<ListedApp>, how: Promise<void>) => {
    setRow((was) => was?.app && { ...was, app: { ...was.app, ...now } });
    how.catch(failed).finally(read);
  };
  const shot = listed && picture(listed.name);
  return (
    <>
      {/* The kit's page is this element here (?scoped): on the panel's ground. */}
      <div className="app-info flex-1 min-h-0 [&_:where(button)]:h-auto [&_:where(button)]:rounded-none [&_:where(button)]:opacity-100 [&>.skeleton-reveal]:h-full [&>.skeleton-reveal]:[grid-template:minmax(0,1fr)/minmax(0,1fr)]" style={{ background: "none" }}>
        <SkeletonReveal loading={!app} skeleton={<AppInfoSkeleton sandbox preview />}>
          {app && (
            <AppInfo
              key={did}
              app={app}
              says={() => said}
              files={filesOf(tree, app, (f) => void openHomeFile(f).then(goFromHere(), failed))}
              live={() => <Live app={app.key} />}
              cover={shot && <img className="block w-full h-auto mb-4 rounded-[16px] aspect-[8/5] object-cover object-top" src={shot} alt="" width={800} height={500} />}
              meta={
                <>
                  {listed?.needs && <Fact name="Needs">{sentence(listed.needs)}</Fact>}
                  {!said && listed?.apis && <Fact name="May use">{listed.apis.map((api) => fromTable(USES, api) ?? api).join(", ") || "Nothing"}</Fact>}
                </>
              }
              open={!app.away ? () => void launch(app.key.slice("app:".length)) : said ? () => void openOther(app.key).then(goFromHere(), failed) : undefined}
              pin={app.away ? undefined : { on: pinned.includes(app.key), set: (on) => void pinListed(app.key, on).catch(failed) }}
              home={(!app.away || app.otherDevice) && !app.tucked ? { on: !!app.onHome, set: (on) => change({ onHome: on || undefined }, listedOnHome(app.key, on)) } : undefined}
              add={app.away && !app.soon && listed && (said || !signedIn) ? () => add(listed) : undefined}
              adding={!!listed && adding(listed)}
              fork={app.forkable && (() => void forkListed(app.key, (forked) => new Promise((answer) => window.dispatchEvent(new CustomEvent<ForkAsk>(OPEN_FORK, { detail: { app: forked, answer } })))).catch(failed))}
              remove={app.drop && (() => void removeListed(app.key, (ask) => new Promise((answer) => setQuestion({ ...ask, answer }))).catch(failed))}
              onApp={(key) => void listedApp(key).then((to) => onShow({ did: to.bundleId }), failed)}
              askLimit={(value, done) =>
                setAsked({ title: "Custom spend limit", text: customLimitText(app.name), label: "Dollars a day", like: "10", action: "Set limit", dollars: true, value, done: (dollars) => done(typedDollars(dollars)) })
              }
              askFeed={(value, done) =>
                setAsked({ title: "Custom feed URL", text: `${app.name} gets its updates from this feed instead. Alto still checks that they are signed by its publisher.`, label: "Address", like: "https://example.com/app/updates.json", action: "Use feed", value, done })
              }
              onInstalled={read}
            />
          )}
        </SkeletonReveal>
      </div>
      {asked && <AskDialog ask={asked} onClose={() => setAsked((now) => (now === asked ? undefined : now))} />}
      {question && (
        <ConfirmDialog
          title={question.title}
          text={question.text}
          action={question.action}
          onClose={() => (question.answer(false), setQuestion(undefined))}
          onConfirm={() => (question.answer(true), setQuestion(undefined))}
        />
      )}
    </>
  );
}
