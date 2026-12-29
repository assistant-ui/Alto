// Handing a file over (src/files/sharing/hand-over.ts): the owner's question, the shared files a person owns under Close account
// (accounts.tsx), and the answer in Home of who is asked (invited.tsx).
import { useCallback, useEffect, useRef, useState } from "react";
import { Skeleton, SkeletonWait } from "../../components/skeleton-reveal";
import { amount } from "../../../../cloud/files/storage/person-storage";
import { appWithBundleId } from "../../apps/records/store";
import { useAccount } from "../../account/session";
import { acceptHandOver, askHandOver, declineHandOver, filePeople, handOvers, lookHandOver, sharedFilesOwned, takeBackHandOver, type FilePerson, type HandOverAsk, type HandOverLook, type OwnedFile } from "./hand-over";
import { initials } from "./link-access";
import { shownName } from "../../lib/shown-name";
import { Avatar } from "../../components/avatar";
import { Button, ghostButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { useArmed } from "../../components/use-armed";
import { errorLine } from "../../components/looks";
import { Name, Marked } from "../../components/file-name";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** What a file takes of somebody's storage. */
const size = (bytes: number) => (bytes < 1024 ** 2 ? "less than 1 MB" : amount(bytes));
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** Their handle, which they can't make up, else their name. */
const called = (p: FilePerson | undefined) => (p?.handle ? `@${p.handle}` : (p?.name ?? "Someone"));

const dialog = "[--dialog-width:440px]";
const points = "m-0 mt-3 pl-4.5 grid gap-1.5 list-disc text-ui text-muted-foreground";
const row = "flex items-center gap-3 min-h-11 py-1.5 text-ui";
const words = "flex-1 min-w-0 grid leading-[1.35] [&_small]:text-caption [&_small]:text-muted-foreground [&>*]:wrap-anywhere";

const Reading = () => (
  <SkeletonWait label="Reading the file" className="mt-4 grid gap-2">
    <Skeleton width="100%" />
    <Skeleton width="70%" />
  </SkeletonWait>
);

/** Asks the owner whom to hand `file` to, then whether. `to`: the person is picked already. */
export function HandOverDialog({ file, to: given, onClose, onAsked }: { file: OwnedFile; to?: string; onClose: () => void; onAsked: () => void }) {
  const [state, setState] = useState<{ look: HandOverLook; people: FilePerson[] }>();
  const [to, setTo] = useState(given);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([lookHandOver(file), filePeople(file)]).then(
      ([look, all]) => {
        if (!live) return;
        const people = all.filter((p) => p.role === "editor" || p.role === "viewer");
        setState({ look, people });
        if (people.length === 1) setTo((t) => t ?? people[0]!.id);
      },
      (e: unknown) => live && setError(said(e)),
    );
    return () => void (live = false);
  }, [file]);
  const person = state?.people.find((p) => p.id === to);
  const who = called(person);
  const cant = state?.look.cant;
  const picking = !!state && !cant && !person;
  return (
    <Dialog
      className={dialog}
      dismissOnBackdrop={!busy}
      onCancel={(e) => busy && e.preventDefault()}
      onClose={onClose}
      names={[file.title]}
      heading={`Hand over ${file.title}?`}
      description={person && !cant && <p><Name>{who}</Name> has to accept. Then the file is theirs: it counts toward their storage, and they decide who is on it. You stay as an editor. You can take it back until they accept.</p>}
      actions={
        <>
          <button className={ghostButton} autoFocus disabled={busy}>
            {cant ? "Close" : "Cancel"}
          </button>
          {person && !cant && (
            <button
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={() => {
                setBusy(true);
                setError(undefined);
                askHandOver(file, person.id).then(
                  () => (onAsked(), onClose()),
                  (e: unknown) => (setError(said(e)), setBusy(false)),
                );
              }}
            >
              Hand over
            </button>
          )}
        </>
      }
    >
      {!state && !error && <Reading />}
      {cant && <p className="mt-3 mb-0 text-ui">{cant}</p>}
      {picking && (
        <>
          <p className="mt-3 mb-1 text-ui text-muted-foreground">{state.people.length ? "To whom?" : "Nobody else is on this file. Share it with somebody first."}</p>
          <ul className="list-none m-0 p-0 max-h-[36dvh] overflow-y-auto" aria-label="People">
            {state.people.map((p) => (
              <li key={p.id} className={row}>
                <Avatar label={called(p)} image={p.image} text={initials(p.name ?? p.handle ?? p.id)} />
                <span className={words}>
                  <span translate="no">{p.name ?? called(p)}</span>
                  {p.name && p.handle && <small translate="no">@{p.handle}</small>}
                </span>
                <button type="button" className={ghostButton} aria-label={`Choose ${called(p)}`} onClick={() => setTo(p.id)}>
                  Choose
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {person && !cant && state && (
        <ul className={points}>
          <li><Name>{who}</Name> gets everything in it, also what only you could see. An app can keep things in it that Alto can't see, such as keys.</li>
          <li>Its address changes. People on it who open the old one get to the new one.</li>
          {state.look.openWeb && <li>It closes to the web, unless <Name>{who}</Name> keeps it open.</li>}
          {state.look.invites > 0 && <li>Invites nobody answered end.</li>}
          {state.look.connections > 0 && <li>Connections you added come off.</li>}
          {state.look.agents > 0 && <li>Agents have to connect again.</li>}
        </ul>
      )}
      {error && (
        <p className={errorLine} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

type Row = { look: HandOverLook; people: FilePerson[] } | { error: string };
/** How many files are asked about at once. */
const AT_ONCE = 6;

/** The person's own files others are on, each with Hand over, for somebody about to close their account. None, or none to hand over here: nothing. */
export function SharedFilesOwned() {
  const account = useAccount();
  const user = account.status === "signed-in" ? account.user.id : undefined;
  const [files, setFiles] = useState<OwnedFile[]>();
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState<OwnedFile>();
  const [busy, setBusy] = useState<string>();
  const read = useCallback(async (f: OwnedFile) => {
    const r: Row = await Promise.all([lookHandOver(f), filePeople(f)]).then(([look, people]) => ({ look, people }), (e: unknown) => ({ error: said(e) }));
    setRows((all) => ({ ...all, [f.file]: r }));
  }, []);
  useEffect(() => {
    if (!user) return;
    let live = true;
    void (async () => {
      try {
        if (!(await handOvers()).on) return;
        const mine = await sharedFilesOwned(user);
        if (!live) return;
        setFiles(mine);
        const next = mine.slice();
        await Promise.all(Array.from({ length: AT_ONCE }, async () => {
          for (let f = next.shift(); f && live; f = next.shift()) await read(f);
        }));
      } catch (e) {
        if (live) setError(`Your shared files couldn't be read: ${said(e)}`);
      }
    })();
    return () => void (live = false);
  }, [user, read]);
  if (error) return <p className={errorLine} role="alert">{error}</p>;
  if (!files?.length) return null;
  const back = (f: OwnedFile, id: string) => {
    setBusy(f.file);
    void takeBackHandOver(f, id).then(() => read(f), (e: unknown) => setRows((all) => ({ ...all, [f.file]: { error: said(e) } }))).finally(() => setBusy(undefined));
  };
  return (
    <section className="mt-4 text-foreground" aria-labelledby="shared-files-owned">
      <h3 id="shared-files-owned" className="m-0 text-ui font-book">Shared files you own</h3>
      <p className="text-muted-foreground">These go for everyone when your account closes. Hand over the ones others still need.</p>
      <ul className="list-none! pl-0! mt-1 max-h-[40dvh] overflow-y-auto" aria-label="Shared files you own">
        {files.map((f) => {
          const r = rows[f.file];
          const ask = r && "look" in r ? r.look.ask : undefined;
          const others = r && "people" in r ? r.people.length - 1 : 0;
          return (
            <li key={f.file} className={`${row} mt-0! border-t border-t-(color:--dialog-line)`} data-file={f.file}>
              <span className={words}>
                <span translate="no">{f.title}</span>
                <small role={r && "error" in r ? "alert" : undefined}>
                  <Marked names={[ask && r && "people" in r && called(r.people.find((p) => p.id === ask.to))]}>{!r ? "…" : "error" in r ? r.error : ask ? `Waiting for ${called(r.people.find((p) => p.id === ask.to))} to accept, until ${day(ask.expiresAt)}` : r.look.cant ? r.look.cant : `${others} other ${others === 1 ? "person" : "people"}`}</Marked>
                </small>
              </span>
              {r && "error" in r ? (
                <Button outlined onClick={() => void read(f)}>Try again</Button>
              ) : ask ? (
                <Button outlined disabled={busy === f.file} aria-label={`Take back ${f.title}`} onClick={() => back(f, ask.id)}>Take back</Button>
              ) : r && !r.look.cant ? (
                <Button outlined aria-haspopup="dialog" aria-label={`Hand over ${f.title}`} onClick={() => setAsking(f)}>Hand over</Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {asking && <HandOverDialog file={asking} onClose={() => setAsking(undefined)} onAsked={() => void read(asking)} />}
    </section>
  );
}

/** What taking `ask`'s file over means, and the yes to it. */
export function TakeOverDialog({ ask, onClose, onTaken, onDeclined }: { ask: HandOverAsk; onClose: () => void; onTaken: () => void; onDeclined: () => void }) {
  const [look, setLook] = useState<HandOverLook>();
  const [app, setApp] = useState<string>();
  const [keepOpen, setKeepOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const armed = useArmed();
  useEffect(() => {
    let live = true;
    lookHandOver(ask).then((l) => live && setLook(l), (e: unknown) => live && setError(said(e)));
    // Its app's name, where that is on this device.
    void appWithBundleId(ask.app).then((a) => live && a && setApp(shownName(a.name, ask.app)), () => {});
    return () => void (live = false);
  }, [ask]);
  const from = ask.byHandle ? `@${ask.byHandle}` : "The owner";
  const press = (run: Promise<unknown>, done: () => void) => {
    setBusy(true);
    setError(undefined);
    run.then(() => (done(), onClose()), (e: unknown) => (setError(said(e)), setBusy(false)));
  };
  return (
    <Dialog
      className={dialog}
      dismissOnBackdrop={!busy}
      onCancel={(e) => busy && e.preventDefault()}
      onClose={onClose}
      names={[ask.title]}
      heading={`Take over ${ask.title ?? "this file"}?`}
      description={look && <p>You become its owner: it counts toward your Alto storage, and you decide who is on it. <Name>{from}</Name> stays as an editor.</p>}
      actions={
        <>
          {/* First, so that Enter as this opens answers nothing. */}
          <button className={ghostButton} autoFocus disabled={busy}>
            Not now
          </button>
          <button type="button" className={ghostButton} disabled={!armed || busy} onClick={() => armed && press(declineHandOver(ask), onDeclined)}>
            Decline
          </button>
          <button type="button" disabled={!look || !armed || busy} aria-busy={busy} onClick={() => armed && press(acceptHandOver(ask, !!look?.openWeb && keepOpen), onTaken)}>
            Take over
          </button>
        </>
      }
    >
      {!look && !error && <Reading />}
      {look && (
        <ul className={points}>
          <li>
            {app ? <>A file of <Name>{app}</Name></> : "A file of an app that isn't on this device"}, {size(look.bytes)}, with {look.people} people on it.
          </li>
          <li>An app can keep things in it that Alto can't see.</li>
          {look.path && (
            <li>
              Not sure what's in it?{" "}
              <a className="text-foreground underline underline-offset-2" href={look.path} target="_blank" rel="noopener">
                Open it first
              </a>
            </li>
          )}
        </ul>
      )}
      {look?.openWeb && (
        <label className="mt-3 flex items-start gap-2 text-ui">
          <input type="checkbox" className="flex-none mt-0.5 accent-foreground" checked={keepOpen} disabled={busy} onChange={(e) => setKeepOpen(e.target.checked)} />
          Keep it open to the web, at an address with your handle
        </label>
      )}
      {error && (
        <p className={errorLine} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/** Home's rows of what this person is asked to take over: read again each time the window is back, and on `visit`. */
export function useHandOverAsks(signedIn: boolean, visit: string): [HandOverAsk[], (a: HandOverAsk) => void] {
  const [asks, setAsks] = useState<HandOverAsk[]>([]);
  const over = useRef(new Set<string>());
  useEffect(() => {
    if (!signedIn) return setAsks([]);
    let live = true;
    // What was listed stays when it can't be read: answering one says what is wrong.
    const read = () => void handOvers().then((r) => live && setAsks(r.handOvers.filter((a) => !over.current.has(a.id))), () => {});
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [signedIn, visit]);
  return [asks, (a) => (over.current.add(a.id), setAsks((all) => all.filter((x) => x.id !== a.id)))];
}
