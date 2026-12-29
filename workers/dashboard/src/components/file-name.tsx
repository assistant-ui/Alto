import type { TabInfo } from "../shell/tabs/tabs";
import type { HomeFile } from "../files/listing/entries";
import type { ReactNode } from "react";
import { shownExtension } from "alto-ui/file-kinds";
import { byTags } from "alto-ui/kit/tag-field";
import { NEW_TAB_ID } from "../shell/tabs/tab-ids";

/** What somebody or something is called: an app, a file, a folder, a person. A browser that translates the page leaves it as it is. */
export const Name = ({ children }: { children: ReactNode }) => (
  <span className="contents" translate="no">
    {children}
  </span>
);

/** Somebody's handle, as Alto writes it. */
export const Handle = ({ of }: { of: string }) => <Name>@{of}</Name>;

export type Names = readonly (string | false | null | undefined)[];
/** What a question says, and the names in it. */
export type Question = { title: string; text: string; action: string; names?: string[] };

/** Words made as one string, with each of `names` in them as a Name. */
export function Marked({ names = [], children }: { names?: Names; children: string | false | null | undefined }) {
  if (!children) return null;
  return byTags(children, names.flatMap((name) => (name ? [{ name }] : []))).map((part, i) => (typeof part === "string" ? part : <Name key={i}>{part.name}</Name>));
}

/** A file's name with its app's extension after it (`ext`, alto-ui/file-kinds shownExtension), quieter: for show, never part of the name. Any other name is as it is. `ours`: one of Alto's own places, whose name is a word like any other (Settings). */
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

export const TabName = ({ info }: { info?: Pick<TabInfo, "name" | "ext" | "appKey"> }) => <FileName name={info?.name ?? "…"} ext={info?.ext} ours={info?.appKey === NEW_TAB_ID} />;
