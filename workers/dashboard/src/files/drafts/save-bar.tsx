import { useTabFile } from "../../agents/sessions/file-agents";
import { Button } from "../../components/button";
import { saveTab, useIsDraft } from "./drafts";

/** Over the page of a draft (files/drafts/drafts.ts), as OpenedBar is: that it is in no folder, and Save, which asks where it goes and what it is called. Nothing for any other file. */
export function SaveBar({ id }: { id: string }) {
  if (!useIsDraft(id, useTabFile(id))) return null;
  return (
    <div className="save-bar flex-none flex items-center gap-2 h-10 pl-4 pr-1.5 border-b border-line bg-background text-ui leading-ui text-muted-foreground">
      <span className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">This draft isn&apos;t in a folder yet</span>
      <Button outlined className="h-7 min-h-0! py-0! px-3! text-ui" onClick={() => void saveTab(id)}>
        Save
      </Button>
    </div>
  );
}
