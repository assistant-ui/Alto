// A page of Alto is one person's: what it shows is theirs, in every open app, tab and panel. As it learns that somebody
// else signed in on this browser, from another tab, it loads again at once, whatever runs: nothing of the person before
// them stays, as at any reload. Until it learns that, its changes to the account say whose they are (PERSON_HEADER), and
// the cloud refuses another's.
//
// Signed out alone isn't that: the same person may come back, to what is still open here. A sign-in that can't be read is
// nobody's either. A page loaded again takes whoever is signed in then for its own, so tabs never reload each other in
// turn. One that holds work which isn't saved may stay, closed to them: then it asks the cloud for nothing at all.
import { leavingForSignOut } from "../sign-in/sign-out";
import { accountNow, loadAccount, onAccountChanged, othersHere } from "../session";
import { PERSON_HEADER } from "../../../../../packages/protocol/src/cloud-headers";
import { goWithoutFrames } from "../../runtime/sandbox/leave-frame";

/** Whose page this is: the first person known here. */
let mine: string | undefined;

export function startOverForNextPerson(): void {
  nameChanges();
  const look = () => {
    const account = accountNow();
    if (account.status !== "signed-in") return;
    mine ??= account.user.id;
    if (account.user.id !== mine && !leavingForSignOut()) goWithoutFrames(() => location.reload());
  };
  look();
  onAccountChanged(look);
}

function nameChanges(): void {
  const send = window.fetch;
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    // The cookie would answer with what is theirs, in a page of another's that waits (sign-in/keep-open.ts).
    if (othersHere() && url.origin === location.origin && url.pathname.startsWith("/api/cloud/")) throw new TypeError("Someone else is signed in.");
    if (!mine || /^(get|head)$/i.test(method) || url.origin !== location.origin || !url.pathname.startsWith("/api/cloud/")) return send(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(PERSON_HEADER, mine);
    const res = await send(input, { ...init, headers });
    // The cloud knows before this page does.
    if (res.status === 409 && ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error === "other-user") void loadAccount(true);
    return res;
  };
}
