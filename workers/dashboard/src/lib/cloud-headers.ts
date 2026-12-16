// Headers the dashboard Worker, the shell and the cloud agree on (workers/dashboard/worker.ts, workers/cloud).

/** The client's IP, set by the dashboard Worker from CF-Connecting-IP (anything the client sent is dropped): for the cloud's per-IP limits. */
export const CLIENT_IP_HEADER = "x-appos-client-ip";
/** On an app backend's answer: the role the request ran with, set by the cloud and never by the app. */
export const ROLE_HEADER = "x-appos-role";
/** On an AI call's answer, for the shell and not the app: why the cloud refused it, and when the call started. */
export const AI_REFUSED_HEADER = "x-appos-ai-refused";
export const AI_SINCE_HEADER = "x-appos-ai-since";

/**
 * On the shell's own calls to a LiveWorker (src/lib/backend.ts actorCall), never on an app frame's, whose x-appos-*
 * headers the shell drops: the cloud changes who a file is shared with, or joins a link, only on these (Call.shell).
 */
export const SHELL_CALL_HEADER = "x-appos-shell";

/**
 * On an app frame's call to a LiveWorker, from the frame of a file another app shows (appos.embedFile), set by the shell
 * on what it carries and by @assistant-ui/appos on the frame's own calls: the call runs as a viewer at most, whatever the
 * person's role (the only value is "viewer"). It can only lower a role, so the cloud takes it from any caller. A
 * WebSocket names it as ROLE_CAP_PARAM, since a browser's socket carries no headers.
 */
export const ROLE_CAP_HEADER = "x-appos-role-cap";
export const ROLE_CAP_PARAM = "appos_cap";
