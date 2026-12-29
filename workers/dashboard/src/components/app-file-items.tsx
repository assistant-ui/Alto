import type { AppSummary } from "../apps/records/model";
import { MenuItem, MenuSeparator } from "./menu";

/**
 * What every menu of an app has for its app file: Download, and Fork (`fork` says it in the page's words). None for an app from
 * a website, which has no file to save or fork. No `app`: one of the store's that isn't here yet, which has. A line
 * stands before them.
 */
export const AppFileItems = ({ app, fork = "Fork…", onDownload, onFork }: { app?: Pick<AppSummary, "remote">; fork?: string; onDownload: () => void; onFork: () => void }) =>
  app?.remote ? null : (
    <>
      <MenuSeparator />
      <MenuItem icon="download-01" onClick={onDownload}>
        Download
      </MenuItem>
      <MenuItem icon="git-fork" onClick={onFork}>
        {fork}
      </MenuItem>
    </>
  );
