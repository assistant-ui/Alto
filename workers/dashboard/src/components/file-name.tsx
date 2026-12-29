import type { TabInfo } from "../shell/tabs/tabs";
import type { HomeFile } from "../files/listing/entries";
import { shownExtension } from "alto-ui/file-kinds";

/** A file's name with its app's extension after it (`ext`, alto-ui/file-kinds shownExtension), quieter: for show, never part of the name. Any other name is as it is. */
export const FileName = ({ name, ext }: { name: string; ext?: string }) => (
  <>
    {name}
    {ext && <span className="text-(color:--kit-ink-3)">.{ext}</span>}
  </>
);

/** What a file's name has after it. An app's home file is the app itself, and has nothing. */
export const extOf = (file: Pick<HomeFile, "app" | "home" | "title">) => (file.home ? undefined : shownExtension({ ext: file.app.extension }, file.title));

export const TabName = ({ info }: { info?: Pick<TabInfo, "name" | "ext"> }) => <FileName name={info?.name ?? "…"} ext={info?.ext} />;
