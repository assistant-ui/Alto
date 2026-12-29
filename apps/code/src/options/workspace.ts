// The workspace the window opens: a folder on this device (../store.ts), or none for the runner's Extension
// Development Host. Trusted, since it's the person's own.
import type { OptionModule, Uri } from "../options";
import { SCHEME } from "../store";

type WorkspaceOptions = {
  workspaceProvider: {
    readonly workspace: { folderUri: Uri } | undefined;
    readonly trusted: boolean;
    open(workspace: { folderUri?: Uri; workspaceUri?: Uri }, options?: { reuse?: boolean }): Promise<boolean>;
  };
};

export default (({ folder, folderUri }): WorkspaceOptions => ({
  workspaceProvider: {
    workspace: folder === undefined ? undefined : { folderUri },
    trusted: true,
    // Another folder of this device's, from File > Open Recent or an extension's vscode.openFolder, which the workbench
    // has the person confirm first (open-folder-confirm.patch): this page again, on that folder.
    async open(workspace) {
      if (!workspace.folderUri || workspace.folderUri.scheme !== SCHEME) return false;
      const url = new URL(location.href);
      url.searchParams.set("folder", workspace.folderUri.path.slice(1));
      location.assign(url);
      return true;
    },
  },
})) satisfies OptionModule;
