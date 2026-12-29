import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router";
import { ConsentCard, consentActions, consentFacts, consentNote, consentPath, consentWarning } from "../components/consent-card";
import { useArmed } from "../components/use-armed";
import { loadCatalog } from "../apps/catalog/catalog";
import { UNREAD_WORDS, useAccount } from "../account/session";
import { maySetUp, newPasskey, passkeySign } from "../account/identity/passkey";
import { signIn } from "../account/sign-in/sign-in";
import { fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys";
import type { AdminChangeView, AdminRole } from "../../../cloud/identity/accounts/admin-changes";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { ShellError } from "../lib/shell-error";
import { Name, Marked } from "../components/file-name";

// /admin/share/<id>: an admin of Alto confirms, with their passkey, a change of who somebody's file or an app's key is
// shared with. An agent of theirs may have prepared it and handed them this link (scripts/admin-share.mjs), so the page
// says all of it. /admin/passkey makes that passkey. The rules: workers/cloud/identity/accounts/admin-changes.ts.

type State = { step: "loading" } | { step: "ask" | "confirming"; view: AdminChangeView; failed?: string } | { step: "done" | "unsure"; view: AdminChangeView } | { step: "error"; message: string };

/** A refusal: its words, and whether the cloud said that nothing was changed. Without that, no answer to a yes is a no. */
class Refused extends ShellError {
  constructor(
    message: string,
    readonly status: number,
    readonly unchanged: boolean,
  ) {
    super(message);
  }
}
async function call<T>(id: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/cloud/admin/changes/${encodeURIComponent(id)}`, { cache: "no-store", ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => undefined);
  const out = (await res?.json().catch(() => undefined)) as (T & { message?: string; unchanged?: boolean }) | undefined;
  if (res?.ok && out) return out;
  throw new Refused(out?.message ?? "The Alto cloud didn't answer. Try again.", res?.status ?? 0, out?.unchanged === true);
}

const IS: Record<AdminRole, string> = { editor: "An editor: can read and change it", viewer: "A viewer: can read it", signer: "Can sign for the app" };
const CAN: Record<AdminRole, string> = {
  editor: "An editor: can read and change it.",
  viewer: "A viewer: can read it.",
  signer: "Can sign for the app: new versions, which reach everyone who has it, and its server's secrets.",
};

/** The App Store's name of an app; undefined for one it doesn't list: what an app calls itself proves nothing. */
const storeName = async (did: string): Promise<string | undefined> => (await loadCatalog().catch(() => [])).find((a) => a.id === did)?.name;

/** What somebody typed, a file's name or a reason: in a box, so that no words in it can pass for the page's own. */
const Typed = ({ children }: { children: ReactNode }) => <span className="block py-1.5 px-2.5 border border-border rounded-sm bg-subtle">{children}</span>;

/** What there is before the page itself: the sign-in read, or asked for. */
function useSignedIn(why: string): { user: string } | { instead: ReactNode } {
  const account = useAccount();
  const { signInLabel } = useCloudSignIn();
  if (account.status === "signed-in") return { user: account.user.id };
  if (account.status === "loading") return { instead: <p className={consentNote}>Checking your sign-in…</p> };
  if (account.status === "unavailable") return { instead: <p className={consentNote}>{account.unreachable ? UNREAD_WORDS : "The Alto cloud is not available here."}</p> };
  return {
    instead: (
      <>
        <h1>Sign in to continue</h1>
        <p className={consentNote}>{why}</p>
        <div className={consentActions}>
          <button type="button" onClick={() => signIn()}>
            {signInLabel}
          </button>
        </div>
      </>
    ),
  };
}

export function AdminShare() {
  const { id = "" } = useParams();
  const who = useSignedIn("This page is for an admin of Alto.");
  const user = "user" in who ? who.user : undefined;
  const [state, setState] = useState<State>({ step: "loading" });
  const [appName, setAppName] = useState<string>();
  useEffect(() => {
    if (!user) return;
    let dead = false;
    setState({ step: "loading" });
    call<AdminChangeView>(id).then(
      (view) => {
        if (dead) return;
        setState({ step: "ask", view });
        void storeName(view.app).then((name) => dead || setAppName(name));
      },
      (e: Error) => dead || setState({ step: "error", message: e.message }),
    );
    return () => {
      dead = true;
    };
  }, [user, id]);

  async function confirm(view: AdminChangeView) {
    setState({ step: "confirming", view });
    const signed = await passkeySign(view.passkeys, new Uint8Array(fromBase64(view.challenge)));
    if (!signed) return setState({ step: "ask", view, failed: "It wasn't confirmed, so nothing was changed." });
    try {
      await call(id, signed);
      setState({ step: "done", view });
    } catch (e) {
      const { message, status, unchanged } = e as Refused;
      if (!unchanged) setState({ step: "unsure", view });
      // The link is good still: it wasn't signed, or the cloud couldn't say.
      else setState(status === 403 || status === 503 ? { step: "ask", view, failed: message } : { step: "error", message });
    }
  }

  if ("instead" in who) return <ConsentCard>{who.instead}</ConsentCard>;
  if (state.step === "loading") return <ConsentCard><p className={consentNote}>Reading the change…</p></ConsentCard>;
  if (state.step === "error") {
    return (
      <ConsentCard>
        <h1>This can't be confirmed</h1>
        <p className={consentNote} role="alert">
          {state.message}
        </p>
      </ConsentCard>
    );
  }
  const { view } = state;
  if (state.step === "done") {
    return (
      <ConsentCard>
        <h1>Done</h1>
        <p className={consentNote}>The owner gets a notice with your reason. You can close this page.</p>
      </ConsentCard>
    );
  }
  if (state.step === "unsure") {
    return (
      <ConsentCard>
        <h1>This may have been done</h1>
        <p className={consentNote} role="alert">
          Alto's cloud didn't say whether it was. The admin log does, usually within two hours: run <span className={consentPath}>node scripts/admin-share.mjs log</span> and look for <span className={consentPath}>{id}</span>. If it was, the owner gets a notice. Look there before you make a new link.
        </p>
      </ConsentCard>
    );
  }
  const { app, address, owner, person, role, was, link, reason } = view;
  const thing = address ? "file" : "key";
  return (
    <ConsentCard>
      <h1><Marked names={[`@${person}`]}>{role === null ? `Take @${person} off this ${thing}?` : was ? `Change @${person}'s role in this file?` : `Share this ${thing} with @${person}?`}</Marked></h1>
      <ul className={consentFacts}>
        {address && (
          <li>
            <span>File</span>
            <Typed>
              <a className={consentPath} href={address} target="_blank" rel="noopener noreferrer">
                {location.origin}
                {address}
              </a>
            </Typed>
          </li>
        )}
        <li>
          <span>{address ? "App" : "App key"}</span>
          <span>
            {appName && (
              <>
                <strong><Name>{appName}</Name></strong>
                <br />
              </>
            )}
            <span className={consentPath}>{app}</span>
          </span>
        </li>
        <li>
          <span>Owner</span>
          <strong>{owner ? `@${owner}` : "Someone with no handle"}</strong>
        </li>
        <li>
          <span>Person</span>
          <strong><Name>@{person}</Name></strong>
        </li>
        {was && (
          <li>
            <span>Until now</span>
            <span>{IS[was]}</span>
          </li>
        )}
        <li>
          <span>{was ? "From now on" : "Role"}</span>
          <span>{role ? CAN[role] : "None. They lose what they can do now."}</span>
        </li>
        <li>
          <span>Reason</span>
          <Typed>{reason}</Typed>
        </li>
      </ul>
      {link && (
        <p className={consentWarning} role="note">
          They came by a share link. It stops working for everyone, and a new one takes its place in the owner's Share sheet. Whoever is on the file already stays.
        </p>
      )}
      {role && address && <p className={consentNote}>Our privacy policy lets us look at people's content only when they ask us to, when it is needed to fix or protect Alto, or when the law requires it.</p>}
      <p className={consentNote}>You do this as an admin of Alto. The owner gets a notice that says so, with this reason, and it is written in the admin log.</p>
      {"failed" in state && state.failed && (
        <p className={consentWarning} role="alert">
          {state.failed}
        </p>
      )}
      {view.passkeys.length ? (
        <div className={consentActions}>
          <Confirm busy={state.step === "confirming"} onClick={() => void confirm(view)} />
        </div>
      ) : (
        <p className={consentWarning} role="note">
          You have no admin passkey yet. <a href="/admin/passkey">Make one</a>, then ask for a new link.
        </p>
      )}
    </ConsentCard>
  );
}

/** Live only a moment after the change shows, as a yes for agents is: a click meant for something else can't press it. */
function Confirm({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const armed = useArmed();
  return (
    <button type="button" disabled={busy || !armed} onClick={onClick}>
      {busy ? "Confirming…" : "Confirm with your passkey"}
    </button>
  );
}

/** /admin/passkey: makes the passkey an admin confirms with. It counts once its entry is in the cloud's config (ALTO_ADMINS), so this page asks nobody whether they are one. */
export function AdminPasskey() {
  const who = useSignedIn("This page is for an admin of Alto.");
  const [state, setState] = useState<{ entry?: string; busy?: boolean; failed?: boolean }>({});
  const [can, setCan] = useState(true);
  useEffect(() => void maySetUp().then(setCan), []);
  if ("instead" in who) return <ConsentCard>{who.instead}</ConsentCard>;
  async function make(user: string) {
    setState({ busy: true });
    const made = await newPasskey("Alto admin");
    setState(made ? { entry: `${user}=${made.id}.${made.key}` } : { failed: true });
  }
  return (
    <ConsentCard>
      <h1>{state.entry ? "Your admin passkey is made" : "Make your admin passkey"}</h1>
      {state.entry ? (
        <>
          <p className={consentNote}>It works once this line is in ALTO_ADMINS, in the cloud's config. Nothing in it is secret.</p>
          <p className={`${consentPath} m-0 wrap-anywhere select-all`}>{state.entry}</p>
        </>
      ) : (
        <>
          <p className={consentNote}>Admins of Alto confirm each change they make for someone else with it: by Touch ID, Face ID or your device's password.</p>
          {(state.failed || !can) && (
            <p className={consentWarning} role="alert">
              {can ? "Nothing was made. This device needs Touch ID, Face ID or a password of its own, and Safari needs iCloud Keychain. Try again." : "Alto's own window can't make one. Open this page in Safari or Chrome."}
            </p>
          )}
          <div className={consentActions}>
            <button type="button" disabled={state.busy || !can} onClick={() => void make(who.user)}>
              Make passkey
            </button>
          </div>
        </>
      )}
    </ConsentCard>
  );
}
