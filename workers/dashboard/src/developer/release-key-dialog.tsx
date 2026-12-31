// Release key…: the key an app's updates are signed with, as a file its author can go on with in another browser
// (apps/install/release-key.ts). For an app or draft whose key is here it saves it; for a draft, and for a key file opened where
// app files are (apps/install/drop-to-install.tsx), it opens one.
import { saveName } from "alto-ui/save-name";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AppSummary } from "../apps/records/model";
import type { DevApp } from "./dev-store";
import { giveReleaseKey } from "./dev-apps";
import { makePassword } from "../apps/install/passwords";
import { adoptReleaseKey, KEY_FILE, keyHere, openKeyFile, placeFor, readKeyFile, sealReleaseKey, type KeyFile, type KeyPlace } from "../apps/install/release-key";
import { say } from "../shell/panels/say";
import { cleanText } from "../../../../packages/protocol/src/shown-name";
import { keyState } from "../apps/install/signing";
import { Dialog, dialogActions } from "../components/dialog";
import { FileInput } from "../components/file-input";
import { QuotedName } from "../components/file-name";
import { ghostButton } from "../components/button";
import { appFieldError, nameField, sheetLook } from "../components/looks";

const text = "mt-4 mb-0";
const quiet = "mt-3 p-0 border-0 [background:none] text-ui leading-ui text-muted-foreground underline underline-offset-2 hover:text-foreground";

/** `app`: an app here made or forked by the person. `draft`: a draft. `file`: a key file, to open. `others`: the key files that came with it. `onDraft`: the draft that has the key now. */
type Props = { onClose: () => void; onDraft?: (id: string) => void; others?: File[] } & ({ app: Pick<AppSummary, "name" | "bundleId">; draft?: undefined; file?: undefined } | { draft: Pick<DevApp, "id" | "name" | "releaseKey">; app?: undefined; file?: undefined } | { file: File; app?: undefined; draft?: undefined });

export default function ReleaseKeyDialog({ app, draft, file: given, others = [], onClose, onDraft }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const did = app?.bundleId ?? draft?.releaseKey;
  const called = cleanText((app ?? draft)?.name, 80) ?? "App";
  const [view, setView] = useState<"save" | "fixed" | "missing" | "open">();
  const [file, setFile] = useState<KeyFile>();
  /** What is asked before a draft gets the key of `app`, and what a yes does. */
  const [asking, setAsking] = useState<{ app: string; place: KeyPlace; yes: () => Promise<void> }>();
  /** The password of a file saved here. */
  const [made] = useState(makePassword);
  const [copied, setCopied] = useState(false);
  /** They say that they have that password: without it the file is useless, which nobody would notice for months. */
  const [kept, setKept] = useState(false);
  /** What they type to open a file. */
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** The key file that was handed to the browser. No browser says whether the person let it be saved, so they choose it here before Alto calls it saved. */
  const [handed, setHanded] = useState<Blob>();

  useEffect(() => {
    let gone = false;
    const look = async () => {
      if (did) return void setView(await keyState(did).then((state) => (state === "savable" ? "save" : state)));
      // A draft from its app's ZIP, where the app's key is already: no file is needed again.
      const here = draft && (await keyHere(draft.id));
      if (gone) return;
      if (here) setAsking({ ...here, yes: async () => (await giveReleaseKey(draft.id, here.did, undefined, here.home), done(here.app, draft.id)) });
      else setView("open");
    };
    void look().catch(() => gone || setView(did ? "missing" : "open"));
    return () => void (gone = true);
  }, [did]);
  const done = (name: string, id: string) => {
    onClose();
    say(`This browser can update ${name} now. If you changed it elsewhere since, open the newest source ZIP from there first.`);
    onDraft?.(id);
  };

  const work = (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    fn().catch((e: unknown) => setError(e instanceof Error ? e.message : "That didn't work. Try again.")).finally(() => setBusy(false));
  };
  const pick = (picked: Blob) =>
    work(async () => {
      const read = await readKeyFile(picked);
      // Whether it is for something here is said before the password is asked for.
      await placeFor(read, draft?.id);
      setFile(read);
    });
  useEffect(() => {
    if (given) pick(given);
  }, [given]);

  const save = (e: FormEvent) => {
    e.preventDefault();
    work(async () => {
      const file = new Blob([await sealReleaseKey(did!, called, made)], { type: "application/octet-stream" });
      hand(file);
      setHanded(file);
    });
  };
  /** Gives the file to the browser to save, by a name of its own: an iPhone puts a number after the ending of a second one ("App.altokey 2"), which no other computer takes for a key. */
  const hand = (file: Blob) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = saveName(called, ` ${new Date().toLocaleString("sv").replaceAll(":", ".")}${KEY_FILE}`, "app");
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  /** The file they chose is the key's, whole, and the password they kept opens it. */
  const check = (picked: Blob) =>
    work(async () => {
      const read = await readKeyFile(picked);
      if (read.did !== did) throw new Error(`This key is for another app, ${read.app}.`);
      await openKeyFile(read, made).catch(() => {
        throw new Error(`This isn't the file you just saved, or it is damaged. Choose the newest ${KEY_FILE} file.`);
      });
      onClose();
      say("Key saved. Keep it and its password to yourself, never with the app.");
    });
  const open = (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    work(async () => {
      const key = await openKeyFile(file, password);
      const place = await placeFor(file, draft?.id, key.key.build);
      const yes = async () => done(key.app, await adoptReleaseKey(key, place));
      if (place.ask) setAsking({ app: key.app, place, yes });
      else await yes();
    });
  };

  /** Closed before the file was checked: it may not be there. */
  const closed = () => {
    if (handed) say(`Not checked. Without the key file, only this browser can update ${called}.`);
    onClose();
  };
  const cancel = (
    <button type="button" className="ghost" disabled={busy} onClick={() => dialog.current?.close()}>
      Cancel
    </button>
  );
  const problem = error && (
    <p id="release-key-error" className={appFieldError} role="alert">
      {error}
    </p>
  );
  const rest = others.length > 0 && <p className={`${text} [overflow-wrap:anywhere]`}>One at a time: {others.map((f) => f.name).join(", ")} {others.length > 1 ? "aren't" : "isn't"} open yet. Add {others.length > 1 ? "them" : "it"} after this one.</p>;
  const another = (draft || view === "missing") && (
    <button type="button" className={quiet} onClick={() => (setView("open"), setError(undefined))}>
      Open a key file
    </button>
  );

  let heading: ReactNode = "Open a release key";
  let body;
  if (asking) {
    const { app: name, place, yes } = asking;
    const replace = place.ask === "replace";
    const draft = <QuotedName>{place.name ?? "App"}</QuotedName>;
    heading = replace ? <>Replace the release key of the draft {draft}?</> : <>Is the draft {draft} <QuotedName>{name}</QuotedName>'s source?</>;
    body = (
      <>
        <p className={text}>{replace ? `Its updates then go to ${name}. The app it made here stays, without updates. If you may want to update that one again, save its key first.` : `Alto can't tell. With this key, what is in the draft will go out to everyone who has ${name} when you send the next update.`}</p>
        {place.older && <p className={text}>This ZIP is older than the last version sent with this key. Changes made since would be lost.</p>}
        {problem}
        <div className={dialogActions}>
          {cancel}
          <button type="button" disabled={busy} aria-busy={busy} onClick={() => work(yes)}>
            {replace ? "Replace key" : "Use this key"}
          </button>
        </div>
      </>
    );
  } else if (handed) {
    heading = `Do you have ${called}'s key file?`;
    body = (
      <>
        <p className={text}>Your browser doesn't tell Alto whether the file was saved. Choose it here, and Alto checks that it is whole and that the password opens it.</p>
        <FileInput prompt="Drag and drop the key file here" hint="Look where your downloads go" onFile={check} />
        {problem}
        <button type="button" className={quiet} disabled={busy} onClick={() => (setError(undefined), hand(handed))}>
          Save the file again
        </button>
        <div className={dialogActions}>
          <button type="button" className="ghost" disabled={busy} onClick={() => dialog.current?.close()}>
            Skip the check
          </button>
        </div>
      </>
    );
  } else if (view === "save") {
    heading = `Save ${called}'s release key`;
    body = (
      <form onSubmit={save}>
        <p className={text}>Whoever has this file and its password can send updates as you, for good: a release key can't be changed or revoked. Nobody, Alto included, can recover the password.</p>
        <div className="mt-4">
          <p className="mt-0 mx-3.5 mb-1.5 text-ui leading-ui" id="release-key-made">
            Password
          </p>
          <div className="flex items-center gap-2 min-h-9 py-1.5 pl-3.5 pr-1.5 border border-border rounded-[18px]">
            <code translate="no" className="flex-1 min-w-0 select-all" aria-labelledby="release-key-made">
              {made}
            </code>
            <button type="button" className={ghostButton} onClick={() => void navigator.clipboard.writeText(made).then(() => setCopied(true), () => {})}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="mt-1.5 mx-3.5 mb-0 text-ui leading-ui text-muted-foreground">Keep it apart from the file, in a password manager or on paper. Alto doesn't show it again.</p>
          <label className="mt-3 mx-3.5 flex items-center gap-2 text-ui leading-ui">
            <input type="checkbox" className="m-0 accent-foreground" checked={kept} disabled={busy} onChange={(e) => setKept(e.target.checked)} />
            I've kept the password
          </label>
        </div>
        {problem}
        {another}
        <div className={dialogActions}>
          {cancel}
          <button disabled={busy || !(copied || kept)} aria-busy={busy}>
            {busy ? "Saving…" : "Save key file"}
          </button>
        </div>
      </form>
    );
  } else if ((view === "fixed" || view === "missing") && !file) {
    const missing = view === "missing";
    heading = `${called}'s release key ${missing ? "isn't here" : "can't be saved"}`;
    body = (
      <>
        <p className={text}>{missing ? "This browser doesn't have it, so it can't update the app. If you saved it as a file, open that here." : "It was made before Alto could save keys. Updates for this app can only come from this browser."}</p>
        {another}
        <div className={dialogActions}>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </>
    );
  } else if (file) {
    heading = `Open ${file.app}'s release key`;
    body = (
      <form onSubmit={open}>
        <p className={text}>If somebody gave you this key, they can send updates too, to everyone who has the app. That can't be undone.</p>
        {rest}
        <label className="block mt-4 mx-3.5 mb-1.5 text-ui leading-ui" htmlFor="release-key-password">
          Password
        </label>
        <div className={nameField}>
          <input
            id="release-key-password"
            type="password"
            autoFocus
            autoComplete="off"
            value={password}
            readOnly={busy}
            aria-describedby={error ? "release-key-error" : undefined}
            onChange={(e) => (setPassword(e.target.value), setError(undefined))}
          />
        </div>
        {problem}
        <div className={dialogActions}>
          {cancel}
          <button disabled={busy || !password} aria-busy={busy}>
            {busy ? "Opening…" : "Open"}
          </button>
        </div>
      </form>
    );
  } else if (view === "open" || given) {
    body = (
      <>
        {!given && <FileInput prompt="Drag and drop a key file here" hint={`A release key you saved (${KEY_FILE})`} onFile={pick} />}
        {problem}
        {rest}
        <div className={dialogActions}>{cancel}</div>
      </>
    );
  }
  return (
    <Dialog ref={dialog} className={sheetLook} dismissOnBackdrop={!handed} busy={busy} onClose={closed} heading={heading}>
      {body}
    </Dialog>
  );
}
