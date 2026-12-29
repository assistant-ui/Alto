import type { InstalledApp } from "../../../apps/records/model";
import { declares, notDeclared, type Api } from "../../../../../../packages/app-bundle/src/swbn/manifest";

/** The SDK requests the shell accepts, the manifest API each needs and which a read-only frame can send. */
export const SDK_REQUESTS: ReadonlyMap<string, { api?: Api; readOnly?: true }> = new Map([
  ["alto:hello", { readOnly: true }],
  ["alto:removed-done", { readOnly: true }],
  ["alto:new-grain", { api: "files" }],
  ["alto:open-grain", { api: "files" }],
  ["alto:files-open", { api: "files" }],
  ["alto:files-links", { api: "files" }],
  ["alto:files-new", { api: "files" }],
  ["alto:files-save", { api: "files" }],
  ["alto:move-file", {}],
  ["alto:files-list", { api: "files", readOnly: true }],
  ["alto:files-recent", { api: "files", readOnly: true }],
  ["alto:files-open-address", { api: "files" }],
  ["alto:files-all", { api: "files" }],
  ["alto:files-open-in", { api: "files" }],
  ["alto:open-web", {}],
  ["alto:install", { api: "install" }],
  // Explore sends its store requests directly.
  ["alto:store-rows", { api: "install" }],
  ["alto:store-tools", { api: "install" }],
  ["alto:store-show", { api: "install" }],
  ["alto:storage", {}],
  ["alto:files-close-open-web", { api: "files" }],
  ["alto:files-do", { api: "files" }],
  ["alto:set-title", {}],
  ["alto:share-sheet", {}],
  ["alto:share-file", { api: "files" }],
  ["alto:sign-in", {}],
  ["alto:check-update", { readOnly: true }],
  ["alto:dbat-broker", { readOnly: true }],
  ["alto:dbat-build", { readOnly: true }],
  ["alto:dbat-connect", { readOnly: true }],
  ["alto:agents-start", { api: "agents" }],
  ["alto:agents-list", { api: "agents" }],
  ["alto:agents-end", { api: "agents" }],
  ["alto:agents-attach", { api: "agents" }],
  ["alto:agents-detach", { api: "agents" }],
  ["alto:agents-watch", { api: "agents" }],
  ["alto:agents-unwatch", { api: "agents" }],
  ["alto:agents-show", { api: "agents" }],
  ["alto:sign", { api: "agents" }],
  ["alto:old-chats", {}],
  ["alto:drafts-create", { api: "drafts" }],
  ["alto:drafts-read", { api: "drafts" }],
  ["alto:drafts-write", { api: "drafts" }],
  ["alto:drafts-open", { api: "drafts" }],
  ["alto:drafts-logs", { api: "drafts" }],
]);

/** Throws `refuse(message)` when the app's manifest has alto.apis without `api`. */
export function mustDeclare<E extends Error>(app: Pick<InstalledApp, "apis">, api: Api | undefined, refuse: (message: string) => E): void {
  if (api && !declares(app.apis, api)) throw refuse(notDeclared(api));
}

export const READ_ONLY = "This file is shown inside another app, read-only. Open it to change it.";
