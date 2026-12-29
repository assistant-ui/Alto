import type { TabInfo } from "../shell/tabs/tabs";
import type { HomeFile } from "../files/listing/entries";
import type { ReactNode } from "react";
import { shownExtension } from "alto-ui/file-kinds";
import { isOurPlace } from "../lib/public-apps";
import { NEW_TAB_ID } from "../shell/tabs/tab-ids";

/** What somebody or something is called: an app, a file, a folder, a person. A browser that translates the page leaves it as it is. Only for one that stands alone, never in a sentence: Chrome ends the sentence at it, without its spaces ("EntfernenCanvas?"), where it mostly keeps a name by itself. */
export const Name = ({ children }: { children: ReactNode }) => (
  <span className="contents" translate="no">
    {children}
  </span>
);

/** A file's name with its app's extension after it (`ext`, alto-ui/file-kinds shownExtension), quieter: for show, never part of the name. Any other name is as it is. `ours`: one of Alto's own places, whose name is a word like any other (Settings, Explore, Library). */
export const FileName = ({ name, ext, ours }: { name: string; ext?: string; ours?: boolean }) =>
  ours ? (
    name
  ) : (
    <Name>
      {name}
      {ext && <span className="text-(color:--kit-ink-3)">.{ext}</span>}
    </Name>
  );

/** What a file's name has after it. An app's home file is the app itself, and has nothing. */
export const extOf = (file: Pick<HomeFile, "app" | "home" | "title">) => (file.home ? undefined : shownExtension({ ext: file.app.extension }, file.title));

export const TabName = ({ info }: { info?: Pick<TabInfo, "name" | "ext" | "appKey" | "app" | "file"> }) => <FileName name={info?.name ?? "…"} ext={info?.ext} ours={info?.appKey === NEW_TAB_ID || (!info?.file && isOurPlace(info?.app?.did))} />;
