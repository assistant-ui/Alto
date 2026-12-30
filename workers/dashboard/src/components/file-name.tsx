import type { TabInfo } from "../shell/tabs/tabs";
import type { HomeFile } from "../files/listing/entries";
import type { ReactNode } from "react";
import { shownExtension } from "alto-ui/file-kinds";
import { isOurPlace } from "../apps/catalog/public-apps";
import { NEW_TAB_ID } from "../shell/tabs/tab-ids";
import { quotedName } from "../../../../packages/protocol/src/shown-name";

/** What somebody or something is called: an app, a file, a folder, a person. A browser that translates the page leaves it as it is. Only for one that stands alone, never in a sentence: Chrome ends the sentence at it, without its spaces ("EntfernenCanvas?"), where it mostly keeps a name by itself. */
export const Name = ({ children }: { children: ReactNode }) => (
  <span className="contents" translate="no">
    {children}
  </span>
);

/**
 * A name in a sentence of Alto's that an app, a file or another person may have chosen. It can be what reads as Alto's own words, so it is an
 * element of its own, on a ground of its own, which ends where the page ends it whatever stands in it. The marks say so to who has it
 * read out, and none in the name closes them. `max`: characters, 40 without it. In a flex row (noticeLine) the whole sentence is one element.
 */
export const QuotedName = ({ children, max }: { children: string; max?: number }) => <bdi className="px-1 py-px rounded-xs font-medium box-decoration-clone [background:color-mix(in_srgb,currentColor_10%,transparent)]">{quotedName(children, max)}</bdi>;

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

/** An app's name where it stands alone. It decides by itself: Library is one of Alto's own places, a word like any other (isOurPlace); any other app's is a name. `did`: the app's (an AppSummary's bundleId). */
export const AppName = ({ name, did }: { name: string; did: string | undefined }) => <FileName name={name} ours={isOurPlace(did)} />;

/** Whether a file's name is one of Alto's own places: Library keeps no files, so its one entry is the app, called as it is. */
export const oursOf = (file: Pick<HomeFile, "app">) => isOurPlace(file.app.bundleId);

/** What a file's name has after it. An app's home file is the app itself, and has nothing. */
export const extOf = (file: Pick<HomeFile, "app" | "home" | "title">) => (file.home ? undefined : shownExtension({ ext: file.app.extension }, file.title));

export const TabName = ({ info }: { info?: Pick<TabInfo, "name" | "ext" | "appKey" | "app" | "file"> }) => <FileName name={info?.name ?? "…"} ext={info?.ext} ours={info?.appKey === NEW_TAB_ID || (!info?.file && isOurPlace(info?.app?.did))} />;
