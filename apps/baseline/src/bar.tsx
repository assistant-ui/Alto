// The bar over the notes (alto-ui/file-bar), whose menu also takes along what is in them.
import { Copy01Icon, Download01Icon } from "@hugeicons/core-free-icons";
import { useEarlierChats } from "alto-ui/alto-eyes";
import { copyText } from "alto-ui/clipboard";
import { FileBar } from "alto-ui/file-bar";
import type { HerePerson } from "alto-ui/here";
import { Item } from "alto-ui/kit";
import { saveName } from "alto-ui/save-name";

/** `text`: all that is in the file. The rest is FileBar's. */
type Open = { file: string; text: () => string; canEdit: boolean; people: HerePerson[]; run: (work: () => Promise<unknown>) => Promise<boolean>; onCopied: () => void };

export function Bar({ open }: { open?: Open }) {
  const earlier = useEarlierChats(open?.file, "Baseline");
  if (!open) return <FileBar />;
  const { text, onCopied, ...file } = open;
  return (
    <FileBar
      open={{
        ...file,
        items: (name) => (
          <>
            <Item icon={Copy01Icon} onSelect={() => void file.run(() => copyText(text())).then((done) => done && onCopied())}>
              Copy as text
            </Item>
            <Item icon={Download01Icon} onSelect={() => download(saveName(name, ".txt", "Notes"), text())}>
              Download
            </Item>
            {earlier}
          </>
        ),
      }}
    />
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
