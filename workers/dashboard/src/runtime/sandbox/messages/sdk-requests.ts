import type { InstalledApp } from "../../../apps/records/model";
import type { ShellRequestName } from "../../../../../../packages/protocol/src/shell-requests";
import { declares, notDeclared, type Api } from "../../../../../../packages/app-bundle/src/swbn/manifest";
import { fromTable } from "alto-ui/from-table";

interface SdkRequest {
  /** The manifest API it needs. */
  api: Api | "none";
  /** A read-only frame can send it. */
  readOnly: boolean;
  /**
   * It acts on the shell where the person sees it (shell-actions.ts isShellAction). "when it asks": only some of its
   * calls do, and those are counted where they are told apart: by alto:files-do's op, or right before the sheet opens.
   */
  shellAction: "always" | "when it asks" | "never";
  /**
   * An unpressed app's page doesn't wait with it (first-open.ts waitsForPress). True for a request that never asks the
   * person and makes nothing, so a page can await it before it draws, and for one that comes only from a press as it is.
   */
  beforePress: boolean;
  /** A frame that only draws may send it (picture.ts). */
  inPicture: boolean;
  /** It is answered only from the person's click or key press in the app: what the app hears without one. */
  needsClick: string | false;
  /** What an app asks for a file with: alto.files.open() and create(), and alto.newLiveFile(). */
  wantsFile: boolean;
}

/** A request whose checks and answer are its own code's, not this table's. */
interface OwnRules {
  rules: "its own";
  inPicture: boolean;
}

/** The SDK requests the shell accepts. */
export const SDK_REQUESTS = {
  "alto:hello": { api: "none", readOnly: true, shellAction: "never", beforePress: true, inPicture: true, needsClick: false, wantsFile: false },
  "alto:data": { rules: "its own", inPicture: false },
  "alto:answer": { rules: "its own", inPicture: false },
  "alto:removed-done": { api: "none", readOnly: true, shellAction: "never", beforePress: true, inPicture: true, needsClick: false, wantsFile: false },
  "alto:new-grain": { api: "files", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: true },
  "alto:open-grain": { api: "files", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:files-open": { api: "files", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: true },
  "alto:files-links": { api: "files", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:files-new": { api: "files", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: true },
  "alto:files-save": { api: "files", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:files-list": { api: "files", readOnly: true, shellAction: "never", beforePress: true, inPicture: true, needsClick: false, wantsFile: false },
  "alto:files-recent": { api: "files", readOnly: true, shellAction: "never", beforePress: true, inPicture: true, needsClick: false, wantsFile: false },
  "alto:files-open-address": { api: "files", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:files-all": { api: "files", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:files-open-in": { api: "files", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:open-web": { api: "none", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:install": { api: "install", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  // Explore sends its store requests directly.
  "alto:store-rows": { api: "install", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:store-tools": { api: "install", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:store-show": { api: "install", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:store-menu": { api: "install", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:store-page": { api: "install", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:storage": { api: "none", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:files-close-open-web": { api: "files", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:files-do": { api: "files", readOnly: false, shellAction: "when it asks", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:set-title": { api: "none", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:keeps-unsent": { api: "none", readOnly: false, shellAction: "never", beforePress: true, inPicture: false, needsClick: false, wantsFile: false },
  "alto:share-sheet": { api: "none", readOnly: false, shellAction: "always", beforePress: true, inPicture: false, needsClick: "The Share sheet opens only from the person's click or key press in the app, within a few seconds of it.", wantsFile: false },
  "alto:share-file": { api: "files", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:sign-in": { api: "none", readOnly: false, shellAction: "always", beforePress: true, inPicture: false, needsClick: "Alto's sign-in opens only from the person's click or key press in the app, within a few seconds of it.", wantsFile: false },
  "alto:check-update": { api: "none", readOnly: true, shellAction: "never", beforePress: true, inPicture: false, needsClick: false, wantsFile: false },
  "alto:dbat-broker": { api: "none", readOnly: true, shellAction: "never", beforePress: true, inPicture: true, needsClick: false, wantsFile: false },
  "alto:dbat-build": { api: "none", readOnly: true, shellAction: "never", beforePress: false, inPicture: true, needsClick: false, wantsFile: false },
  "alto:dbat-connect": { api: "none", readOnly: false, shellAction: "when it asks", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-start": { api: "agents", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-can-start": { api: "agents", readOnly: false, shellAction: "never", beforePress: true, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-conversation": { api: "agents", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-list": { api: "agents", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-end": { api: "agents", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-attach": { api: "agents", readOnly: false, shellAction: "when it asks", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-detach": { api: "agents", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-watch": { api: "agents", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-unwatch": { api: "agents", readOnly: false, shellAction: "never", beforePress: true, inPicture: false, needsClick: false, wantsFile: false },
  "alto:agents-show": { api: "agents", readOnly: false, shellAction: "always", beforePress: true, inPicture: false, needsClick: "alto.agents.show opens Agents only from the person's click or key press in the app, within a few seconds of it.", wantsFile: false },
  "alto:sign": { api: "agents", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:old-chats": { api: "none", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:drafts-create": { api: "drafts", readOnly: false, shellAction: "always", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:drafts-read": { api: "drafts", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:drafts-write": { api: "drafts", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:drafts-open": { api: "drafts", readOnly: false, shellAction: "always", beforePress: true, inPicture: false, needsClick: "alto.drafts.open shows a draft only from the person's click or key press in the app, within a few seconds of it.", wantsFile: false },
  "alto:drafts-logs": { api: "drafts", readOnly: false, shellAction: "never", beforePress: false, inPicture: false, needsClick: false, wantsFile: false },
  "alto:backend": { rules: "its own", inPicture: true },
  "alto:live-file": { rules: "its own", inPicture: true },
  "alto:restart": { rules: "its own", inPicture: false },
  "alto:permission": { rules: "its own", inPicture: false },
  "alto:connections": { rules: "its own", inPicture: false },
  "alto:open-settings": { rules: "its own", inPicture: false },
  "alto:open-external": { rules: "its own", inPicture: false },
  "alto:sign-in-redirect": { rules: "its own", inPicture: false },
} as const satisfies Record<ShellRequestName, SdkRequest | OwnRules>;
export type SdkRequestName = { [K in ShellRequestName]: (typeof SDK_REQUESTS)[K] extends SdkRequest ? K : never }[ShellRequestName];

const row = (type: string): SdkRequest | OwnRules | undefined => fromTable<SdkRequest | OwnRules>(SDK_REQUESTS, type);
export const sdkRequest = (type: string): SdkRequest | undefined => {
  const found = row(type);
  return found && "api" in found ? found : undefined;
};
export const inPicture = (type: string): boolean | undefined => row(type)?.inPicture;

/** Throws `refuse(message)` when the app's manifest has alto.apis without `api`. */
export function mustDeclare<E extends Error>(app: Pick<InstalledApp, "apis">, api: Api | "none", refuse: (message: string) => E): void {
  if (api !== "none" && !declares(app.apis, api)) throw refuse(notDeclared(api));
}

export const READ_ONLY = "This file is shown inside another app, read-only. Open it to change it.";
