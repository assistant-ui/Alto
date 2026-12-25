// Headers the dashboard Worker, the shell and the cloud agree on (workers/dashboard/worker.ts, workers/cloud).

/** The client's IP, set by the dashboard Worker from CF-Connecting-IP (anything the client sent is dropped): for the cloud's per-IP limits. */
export const CLIENT_IP_HEADER = "x-alto-client-ip";
/** On an app backend's answer: the role the request ran with, set by the cloud and never by the app. */
export const ROLE_HEADER = "x-alto-role";
/** On an AI call's answer, for the shell and not the app: why the cloud refused it, and when the call started. */
export const AI_REFUSED_HEADER = "x-alto-ai-refused";
export const AI_SINCE_HEADER = "x-alto-ai-since";

/**
 * On the shell's own calls to a LiveWorker (src/lib/backend.ts actorCall), never on an app frame's, whose x-alto-*
 * headers the shell drops: the cloud changes who a file is shared with, or joins a link, only on these (Call.shell).
 */
export const SHELL_CALL_HEADER = "x-alto-shell";
/** On every call the shell makes to a LiveWorker in the cloud: which browser it is (src/lib/account-resource.ts deviceId). */
export const DEVICE_HEADER = "x-alto-device";

/**
 * On an app frame's call to a LiveWorker, from the frame of a file another app shows (alto.embedFile), set by the shell
 * on what it carries and by @alto-os/sdk on the frame's own calls: the call runs as a viewer at most, whatever the
 * person's role (the only value is "viewer"). It can only lower a role, so a host (the cloud, altod) takes it from any
 * caller. A WebSocket names it as ROLE_CAP_PARAM, since a browser's socket carries no headers.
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
