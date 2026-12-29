// Headers the dashboard Worker, the shell and the cloud agree on (workers/dashboard/worker.ts, workers/cloud).

/** The client's IP, set by the dashboard Worker from CF-Connecting-IP (anything the client sent is dropped): for the cloud's per-IP limits. */
export const CLIENT_IP_HEADER = "x-alto-client-ip";
/**
 * Who has drafts here without an account (workers/cloud/files/guests/guest-id.ts): the dashboard Worker brings the guest cookie's value
 * to the cloud (anything the client sent is dropped), and keeps the one the cloud answers ("": the cookie goes). It is
 * taken off the answer, since no page's script may read it.
 */
export const GUEST_HEADER = "x-alto-guest";
export const GUEST_SET_HEADER = "x-alto-guest-set";
/** On the answer that says who is signed in: the id of the guest whose cookie came with the ask. */
export const GUEST_ID_HEADER = "x-alto-guest-id";
/** On an app backend's answer: the role the request ran with, set by the cloud and never by the app. */
export const ROLE_HEADER = "x-alto-role";
/** On an AI call's answer, for the shell and not the app: why the cloud refused it, and when the call started. */
export const AI_REFUSED_HEADER = "x-alto-ai-refused";
export const AI_SINCE_HEADER = "x-alto-ai-since";

/**
 * A redirect of the app's server (its alto.server), for its own page: a browser hides one from a page's
 * `redirect: "manual"` fetch. @alto-os/sdk asks with it ("1"), and the cloud then answers 200 with
 * "<status> <address>" in it (workers/cloud/runtime/network/server-redirect.ts), which the SDK makes a redirect again (next/page.ts).
 * Unasked (an older SDK), the redirect goes out as it is.
 */
export const SERVER_REDIRECT_HEADER = "x-alto-server-redirect";

/**
 * On the shell's own calls to a LiveWorker (workers/dashboard/src/runtime/live-workers/calls.ts actorCall), never on an app frame's, whose x-alto-*
 * headers the shell drops: the cloud changes who a file is shared with, or joins a link, only on these (Call.shell).
 */
export const SHELL_CALL_HEADER = "x-alto-shell";
/**
 * A cookie the page reads: somebody signed in here, by whichever way (the page's own, or one a server began), and no page
 * has read yet who (workers/dashboard/src/account/sign-in/sign-in.ts signingIn). It says nothing of them, and goes once one has.
 */
export const SIGNED_IN_COOKIE = "alto.signed-in";
/**
 * On each change the shell's page makes to the account (workers/dashboard/src/account/identity/next-person.ts): the user id it is made for. The cloud
 * refuses it, "other-user", when someone else is signed in by then. Absent: a page from before this, or a CLI.
 */
export const PERSON_HEADER = "x-alto-person";

/** DIDs without shared files in a complete listing. Only narrows the inbox searched for file members. */
export const UNSHARED_APPS = "x-alto-unshared-apps";
export const MAX_UNSHARED_BYTES = 4096;

/**
 * Ends the sign-in as /api/auth/logout does, for a page that asks by fetch (POST): it answers `{ to }`, where the page goes to end
 * accounts' sign-in too. An address of its own, so that a server from before it answers 404 and has ended nothing.
 */
export const END_SIGN_IN = "/api/auth/end-sign-in";
/** On every call the shell makes to a LiveWorker in the cloud: which browser it is (workers/dashboard/src/account/account-resource.ts deviceId). */
export const DEVICE_HEADER = "x-alto-device";

/**
 * On an app frame's call to a LiveWorker, from the frame of a file another app shows (alto.embedFile), set by the shell
 * on what it carries and by @alto-os/sdk on the frame's own calls: the call runs as a viewer at most, whatever the
 * person's role (the only value is "viewer"). It can only lower a role, so a host (the cloud, altod) takes it from any
 * caller. On a call to an app's own server it means GET and HEAD only, and no AI. A WebSocket names it as ROLE_CAP_PARAM, since a browser's socket carries no headers.
 */
export const ROLE_CAP_HEADER = "x-alto-role-cap";
export const ROLE_CAP_PARAM = "alto_cap";
/** The most a request may run as, as it says itself: "viewer", or undefined for the person's own role. */
export const roleCapOf = (request: Request): "viewer" | undefined =>
  (request.headers.get(ROLE_CAP_HEADER) ?? new URL(request.url).searchParams.get(ROLE_CAP_PARAM)) === "viewer" ? "viewer" : undefined;

/**
 * A header only the platform sets: x-alto-*, and x-appos-*, which builds from before the rename (Dec 2026) still read
 * their caller from. Every host and the cloud drop any a client or an app sent; this is the one rule they share.
 */
export const isPlatformHeader = (name: string): boolean => /^x-(?:alto|appos)-/i.test(name);

const FROM_PROXY = /^(?:forwarded|x-(?:original-)?forwarded-.*|x-real-ip|(?:true|x|x-cluster|fastly|fly)-client-ip|tailscale-(?!webhook-signature$).*|cf-(?!webhook-auth$).*|(?:x-)?remote-(?:user|name|email|groups)|x-(?:auth-request|authentik)-.*)$/i;
/**
 * A header in which what is in front of a host (Cloudflare, `tailscale serve`, a reverse proxy) says who is calling:
 * their address, place, login, name or photo. No app gets one, in the cloud or on altod. A list to drop, as a page, an
 * agent or a webhook's sender may send any header of its own: cf-webhook-auth and tailscale-webhook-signature are two,
 * by which an app knows a webhook is Cloudflare's or Tailscale's own.
 */
export const isProxyHeader = (name: string): boolean => FROM_PROXY.test(name);

/**
 * Alto's app on a Mac (harness-sdk's apps/alto-desktop), from its main process. Browsers let no script set a header that
 * starts with "Sec-", a page's or a service worker's, so a request with it isn't a page's.
 */
export const DESKTOP_APP = "sec-alto-app";
