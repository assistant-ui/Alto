// Somebody pressed Sign out, and from then on they are signed out by a certain time, whatever becomes of the tab they pressed
// it in: an open app may still save something, or the person be asked, but nobody who walks away stays
// signed in. So who, and by when, is noted on this device. Every open tab goes by it, one that was closed meanwhile is
// taken up by the next page that opens, and it stays until a page has read that they are signed out: a sign-out without
// network is done again. Only Cancel takes it back. This imports nothing: a sign-in ends it too.
const KEY = "alto-signing-out";
/** `by`: ms. */
export interface SigningOut {
  user: string;
  by: number;
}
const heard = new Set<() => void>();
let mine: string | undefined;
/** Whether what is noted is from this tab: where it was pressed. */
export const notedHere = (): boolean => mine !== undefined && mine === JSON.stringify(signOutNoted());
export function signOutNoted(): SigningOut | undefined {
  try {
    const it = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<SigningOut> | null;
    return typeof it?.user === "string" && typeof it.by === "number" ? { user: it.user, by: it.by } : undefined;
  } catch {
    return undefined;
  }
}
/** Whether `user` is the one who signs out. The note is the device's: what is done with somebody's own work asks this, or another's press takes it from them. */
export const signingOutFor = (user: string | null | undefined): boolean => !!user && signOutNoted()?.user === user;
export function noteSigningOut(it: SigningOut | undefined): void {
  mine = it && JSON.stringify(it);
  try {
    if (it) localStorage.setItem(KEY, JSON.stringify(it));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage off: this tab alone goes by its own time.
  }
  for (const fn of heard) fn();
}
/** Calls `fn` as it changes, here or in another tab. */
export function onSigningOut(fn: () => void): void {
  heard.add(fn);
  window.addEventListener("storage", (e) => {
    if (e.key === KEY || e.key === null) fn();
  });
}
