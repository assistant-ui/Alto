// Letting Calendar change an account's events: asked once, for that account, when the person first wants to change something.
// It is a Google sign-in of its own with the wider scope (backend/src/accounts.ts), so the one that reads stays as it is
// whether they say yes, no, or pick another account. The tab goes to Google and back; what was asked for waits in this tab.
// An account whose sign-in ended is signed in again the same way (signInAgain).
import { CloudError, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { ChoiceField, Dialog, ErrorLine, Field, Icon } from "alto-ui/kit";
import { GoogleLogo } from "alto-ui/kit/logos";
import { useEffect, useState } from "react";
import { callDirect } from "../../shared/direct";
import { googleCalendar, googleCalendarChanges } from "../../shared/google/clients";
import { signInUnder } from "../../shared/google/sign-in";
import type { SignedIn } from "../backend/src/index";

const ASKED = "calendar:asked";
type Asked = { address: string; name: string; /** It was to be read again, not changed. */ again?: true };

/** Takes the tab to Google as `address`, for a sign-in of its own. False: that can't start now. */
async function ask(worker: LiveWorker, address: string, again?: true) {
  const { name } = await callDirect<{ name: string }>(worker, "addAccount");
  try {
    sessionStorage.setItem(ASKED, JSON.stringify({ address, name, again } satisfies Asked));
  } catch {}
  return signInUnder(worker, again ? googleCalendar : googleCalendarChanges, name, address);
}

/** Signs an account whose sign-in ended in again. */
export const signInAgain = (worker: LiveWorker, address: string) => ask(worker, address, true);

/** `address`: the account to ask for, or undefined where the person picks one. */
export function AllowChanges({ worker, accounts, asking, onClose }: { worker: LiveWorker; accounts: SignedIn[]; asking: { address?: string } | undefined; onClose: () => void }) {
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** What went wrong, for what was asked then: another asking starts without it. */
  const [problem, setProblem] = useState<{ asking: typeof asking; text: string }>();
  // The one picked may be gone since.
  const address = asking?.address ?? (accounts.find((a) => a.address === picked) ?? accounts[0])?.address;
  const go = async (address: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await ask(worker, address);
    } catch (e) {
      // "scope": a host that gives this app less than it asks for.
      if (!(e instanceof CloudError && e.code === "declined")) setProblem({ asking, text: e instanceof CloudError && e.code === "scope" ? "This file’s host lets Calendar only read." : errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!asking}
      onOpenChange={(open) => !open && onClose()}
      title="Let Calendar change events?"
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Not now
          </button>
          <button type="button" className="solid-btn" disabled={busy || address === undefined} onClick={() => address !== undefined && void go(address)}>
            <Icon name={GoogleLogo} />
            Continue to Google
          </button>
        </>
      }
    >
      <div className="cal-allow">
        {!asking?.address && accounts.length > 1 ? (
          <Field label="Account">
            <ChoiceField value={address} options={accounts.map((a) => ({ value: a.address, label: a.address }))} onChange={setPicked} />
          </Field>
        ) : (
          address && <p>So far it only reads {address}.</p>
        )}
        <p>Google will ask whether Calendar may see, change and delete events on all of this account’s calendars. It does that only when you press for it here. Agents can’t.</p>
        {problem && problem.asking === asking && <ErrorLine>{problem.text}</ErrorLine>}
      </div>
    </Dialog>
  );
}

/** How the last asking ended, told once as the page comes back from Google. */
export function useAllowed(worker: LiveWorker, accounts: SignedIn[], tell: (good: boolean, text: string, detail?: string) => void) {
  useEffect(() => {
    let asked: Asked;
    try {
      asked = JSON.parse(sessionStorage.getItem(ASKED) ?? "null");
      sessionStorage.removeItem(ASKED);
    } catch {
      return;
    }
    if (!asked) return;
    const { address, name, again } = asked;
    const account = accounts.find((a) => a.address === address);
    if (again ? account && !account.ended : account?.writes) return tell(true, again ? "Signed in again" : "Calendar can change events now", address);
    const still = again ? `Calendar still can’t read ${address}.` : `Calendar still only reads ${address}.`;
    const other = accounts.find((a) => a.names.includes(name));
    if (other) return tell(false, `You picked ${other.address} at Google`, still);
    const client = again ? googleCalendar : googleCalendarChanges;
    worker.oauth(name ? { ...client, account: name } : client).then(
      (state) => {
        const error = state.status === "signed-out" ? state.error : undefined;
        if (!error) return;
        tell(false, error === "denied" ? "You said no at Google" : error === "scope" ? "A box at Google wasn’t ticked" : "Google’s sign-in didn’t finish", still);
      },
      () => {},
    );
  }, []);
}
