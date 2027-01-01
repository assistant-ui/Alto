// Letting Calendar change an account's events: asked once, for that account, when the person first wants to change something.
// It is a Google sign-in of its own with the wider scope (backend/src/accounts.ts), so the one that reads stays as it is
// whether they say yes, no, or pick another account. The tab goes to Google and back; what was asked for waits in this tab.
import { CloudError, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { ChoiceField, Dialog, ErrorLine, Field, Icon } from "alto-ui/kit";
import { GoogleLogo } from "alto-ui/kit/logos";
import { useEffect, useState } from "react";
import { callDirect } from "../../shared/direct";
import { googleCalendarChanges } from "../../shared/google/clients";
import type { SignedIn } from "../backend/src/index";

const ASKED = "calendar:asked";
const under = (name: string) => (name ? { ...googleCalendarChanges, account: name } : googleCalendarChanges);

/** `address`: the account to ask for, or undefined where the person picks one. */
export function AllowChanges({ worker, accounts, asking, onClose }: { worker: LiveWorker; accounts: SignedIn[]; asking: { address?: string } | undefined; onClose: () => void }) {
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const address = asking?.address ?? picked ?? accounts[0]?.address ?? "";
  const go = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { name } = await callDirect<{ name: string }>(worker, "addAccount");
      const client = under(name);
      const state = await worker.oauth({ ...client, params: { ...client.params, login_hint: address } });
      try {
        sessionStorage.setItem(ASKED, JSON.stringify({ address, name }));
      } catch {}
      if (state.status === "signed-out") await state.signIn();
    } catch (e) {
      // "scope": a host that gives this app less than it asks for.
      if (!(e instanceof CloudError && e.code === "declined")) setProblem(e instanceof CloudError && e.code === "scope" ? "This file’s host lets Calendar only read." : errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!asking}
      onOpenChange={(open) => !open && (setProblem(undefined), onClose())}
      title="Let Calendar change events?"
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Not now
          </button>
          <button type="button" className="solid-btn" disabled={busy} onClick={() => void go()}>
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
          <p>So far it only reads {address}.</p>
        )}
        <p>Google will ask whether Calendar may see, change and delete events on all of this account’s calendars. It does that only when you press for it here. Agents can’t.</p>
        {problem && <ErrorLine>{problem}</ErrorLine>}
      </div>
    </Dialog>
  );
}

/** How the last asking ended, told once as the page comes back from Google. */
export function useAllowed(worker: LiveWorker, accounts: SignedIn[], tell: (good: boolean, text: string, detail?: string) => void) {
  useEffect(() => {
    let asked: { address: string; name: string };
    try {
      asked = JSON.parse(sessionStorage.getItem(ASKED) ?? "null");
      sessionStorage.removeItem(ASKED);
    } catch {
      return;
    }
    if (!asked) return;
    const { address, name } = asked;
    if (accounts.find((a) => a.address === address)?.writes) return tell(true, "Calendar can change events now", address);
    const other = accounts.find((a) => a.names.includes(name));
    if (other) return tell(false, `You picked ${other.address} at Google`, `Calendar still only reads ${address}.`);
    worker.oauth(under(name)).then(
      (state) => {
        const error = state.status === "signed-out" ? state.error : undefined;
        if (!error) return;
        tell(false, error === "denied" ? "You said no at Google" : error === "scope" ? "A box at Google wasn’t ticked" : "Google’s sign-in didn’t finish", `Calendar still only reads ${address}.`);
      },
      () => {},
    );
  }, []);
}
