// Before the page has read who is signed in, an open for somebody who was here before asks the cloud already: their app's token
// and their file, beside that read. The sign-in's cookie says whose they are, never this page's memory, and nothing of an
// answer reaches an app but by who is signed in then.
import { accountNow, signOutUnderWay } from "./session";
import { signOutNoted } from "./sign-in/signing-out";
import { personHere } from "../lib/person-here";

/** Who was here last, while it is still being read who is signed in now; undefined otherwise, and while they sign out. */
export const early = (): string | undefined => (accountNow().status === "loading" && !signOutUnderWay() && !signOutNoted() ? (personHere() ?? undefined) : undefined);
