/** Lifecycle and platform names a client may never call over _rpc. */
export const RESERVED_METHODS = [
  "constructor",
  "fetch",
  "alarm",
  "webSocketMessage",
  "webSocketClose",
  "webSocketError",
  "onSchedule",
  "onUpgrade",
  "onWebhook",
  "onAccess",
  "onSessionEnded",
  "onTurnEnded",
  "onMcp",
];

/** The viewer frame the shell launched, on its installed build and current file. */
export type ScreenFrame = { type: string; action: string; hash: string; file?: string };

export const SCREEN_HEADER = "x-alto-screen";
export const SCREEN_ONLY = "A view or locked screen can only read its file’s info and call LiveWorker methods listed in that screen’s calls.";

export function screenRoute(file: string | undefined, method: string, path: string) {
  if (typeof file !== "string" || !file || file.includes("/")) return;
  if (method === "GET" && path === `/actor/${file}/_info`) return "info";
  if (method === "POST" && path === `/actor/${file}/_rpc`) return "rpc";
}
