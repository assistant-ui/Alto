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

export const BUILD_CHANGED = { error: "build-changed", message: "This file runs another build of the app than this screen. Open the screen again.", status: 409 };

/**
 * Why `build` doesn't take `method` from a screen that was opened with the build `hash`, or undefined: it is another
 * build, newer or older, or lists no such method for that screen. Ask the build that is about to run the call, after the last wait.
 */
export function screenRefusal(build: { bundleHash: string; screens?: { type: string; action: string; calls: string[] }[] }, hash: string, { type, action, method }: { type: string; action: string; method: string }) {
  if (build.bundleHash !== hash) return BUILD_CHANGED;
  if (!build.screens?.some((s) => s.type === type && s.action === action && s.calls.includes(method))) return { error: "screen-call", message: SCREEN_ONLY, status: 403 };
}
