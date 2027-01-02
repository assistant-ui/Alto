/** Every request an app's frame asks Alto's shell, by the `type` of its message, and who sends it: @alto-os/sdk, an app's own code, or only builds from before the SDK dropped it. */
export interface ShellRequests {
  "alto:hello": { sender: "sdk" };
  "alto:data": { sender: "sdk" };
  "alto:answer": { sender: "sdk" };
  "alto:removed-done": { sender: "sdk" };
  "alto:new-grain": { sender: "sdk" };
  "alto:open-grain": { sender: "sdk" };
  "alto:files-open": { sender: "sdk" };
  "alto:files-links": { sender: "sdk" };
  "alto:files-new": { sender: "sdk" };
  "alto:files-save": { sender: "older builds" };
  "alto:files-list": { sender: "sdk" };
  "alto:files-recent": { sender: "sdk" };
  "alto:files-open-address": { sender: "sdk" };
  "alto:files-all": { sender: "sdk" };
  "alto:files-open-in": { sender: "sdk" };
  "alto:open-web": { sender: "sdk" };
  "alto:install": { sender: "sdk" };
  "alto:store-rows": { sender: "app" };
  "alto:store-tools": { sender: "app" };
  "alto:store-show": { sender: "app" };
  "alto:store-menu": { sender: "app" };
  "alto:store-page": { sender: "app" };
  "alto:storage": { sender: "sdk" };
  "alto:files-close-open-web": { sender: "sdk" };
  "alto:files-do": { sender: "sdk" };
  "alto:set-title": { sender: "sdk" };
  "alto:keeps-unsent": { sender: "sdk" };
  "alto:share-sheet": { sender: "sdk" };
  "alto:share-file": { sender: "sdk" };
  "alto:sign-in": { sender: "sdk" };
  "alto:check-update": { sender: "sdk" };
  "alto:dbat-broker": { sender: "sdk" };
  "alto:dbat-build": { sender: "sdk" };
  "alto:dbat-connect": { sender: "sdk" };
  "alto:agents-start": { sender: "sdk" };
  "alto:agents-can-start": { sender: "sdk" };
  "alto:agents-conversation": { sender: "sdk" };
  "alto:agents-list": { sender: "sdk" };
  "alto:agents-end": { sender: "sdk" };
  "alto:agents-attach": { sender: "sdk" };
  "alto:agents-detach": { sender: "sdk" };
  "alto:agents-watch": { sender: "sdk" };
  "alto:agents-unwatch": { sender: "sdk" };
  "alto:agents-show": { sender: "sdk" };
  "alto:sign": { sender: "app" };
  "alto:old-chats": { sender: "app" };
  "alto:drafts-create": { sender: "sdk" };
  "alto:drafts-read": { sender: "sdk" };
  "alto:drafts-write": { sender: "sdk" };
  "alto:drafts-open": { sender: "sdk" };
  "alto:drafts-logs": { sender: "sdk" };
  "alto:backend": { sender: "sdk" };
  "alto:live-file": { sender: "sdk" };
  "alto:restart": { sender: "sdk" };
  "alto:permission": { sender: "sdk" };
  "alto:connections": { sender: "sdk" };
  "alto:open-settings": { sender: "sdk" };
  "alto:open-external": { sender: "sdk" };
  "alto:sign-in-redirect": { sender: "sdk" };
}
export type ShellRequestName = keyof ShellRequests;
export type SdkRequestName = { [K in ShellRequestName]: ShellRequests[K]["sender"] extends "sdk" ? K : never }[ShellRequestName];

/**
 * Send the browser's word on a press with the messages that need it. Only the browser can say it was in this frame.
 * Keep this self-contained: the sandbox puts its source in the app's page (inject.ts).
 */
export function postToShell(message: { type: string; [key: string]: unknown }, targetOrigin: string, transfer?: Transferable[]) {
  const { type } = message;
  const press = type === "alto:pressed" || type === "alto:save-key" || type === "alto:assistant-key" ||
    type === "alto:answer" || type === "alto:open-external" || type === "alto:ai" || (type === "alto:permission" && message.request === true) ||
    type === "alto:experimental-hosts" || (type === "alto:experimental-site" && message.op === "call") ||
    (type === "alto:experimental-assistant" && ("begin" in message || "open" in message));
  if (press) window.parent.postMessage(message, { targetOrigin, transfer, includeUserActivation: true } as WindowPostMessageOptions);
  else window.parent.postMessage(message, targetOrigin, transfer);
}
