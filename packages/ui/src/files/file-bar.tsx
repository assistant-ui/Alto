// The bar over an app whose page is one file (Baseline, Design): the file's name, whose menu has what can be done with the
// file, and who is here with Share.
import { Add01Icon, Delete02Icon, Folder01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { alto, type AppFile } from "@alto-os/sdk";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { AppName, useAppName } from "./app-name";
import { errorText } from "../text/error-text";
import type { HerePerson } from "./here";
import { Bar, Dialog, Icon, Item, Line, Menu, SharePill, Sub, TextField } from "../kit";

/** `file`: its LiveWorker's id. `items`: the app's own in the menu, for what is in the file. `run` does something and says why if it couldn't. */
type Open = { file: string; canEdit: boolean; people: HerePerson[]; run: (work: () => Promise<unknown>) => Promise<boolean>; items: (name: string) => ReactNode };

/** Without `open` it says the app's name. `left`, `right`: the app's own, after the file's name and before Share. */
export function FileBar({ open, left, right }: { open?: Open; left?: ReactNode; right?: ReactNode }) {
  return (
    <Bar
      left={
        <>
          {open ? (
            <NameMenu {...open} />
          ) : (
            <h1 className="pill is-words">
              <img src="/icon.svg" alt="" />
              <span><AppName /></span>
            </h1>
          )}
          {left}
        </>
      }
      right={
        open && (
          <>
            {!open.canEdit && (
              <p className="pill is-words">
                <span>View only</span>
              </p>
            )}
            {right}
            <SharePill people={open.people} onShare={() => void open.run(() => alto.share(open.file))} />
          </>
        )
      }
    />
  );
}

function NameMenu({ file, canEdit, run, items }: Open) {
  const app = useAppName();
  /** The person's files of this app, this one among them once it is saved. */
  const [files, setFiles] = useState<AppFile[]>([]);
  const load = useCallback(() => void alto.files.list().then(setFiles, () => {}), []);
  useEffect(load, [load]);
  const mine = files.find((one) => one.actor === file);
  const name = mine?.name ?? app;
  /** A new object each time it opens: a late answer closes only the dialog it was sent from. */
  const [naming, setNaming] = useState<object>();
  return (
    <>
      <h1 className="sr-only">{name}</h1>
      <Menu
        label={name}
        width={200}
        onOpenChange={(open) => open && load()}
        trigger={
          <button type="button" className="pill is-words pill-name" aria-label={name}>
            <img src="/icon.svg" alt="" />
            <span>{name}</span>
            <Icon name="chevron-down" />
          </button>
        }
      >
        <Item icon={Add01Icon} onSelect={() => void run(() => alto.newLiveFile())}>
          New
        </Item>
        {files.length > 0 && (
          <Sub icon={Folder01Icon} label="Open" width={220}>
            {files.map((one) => (
              <Item key={one.address} checked={one === mine} onSelect={() => void (one !== mine && run(() => alto.files.open(one.address)))}>
                {one.name}
              </Item>
            ))}
          </Sub>
        )}
        <Line />
        {canEdit && mine && (
          <Item icon={PencilEdit02Icon} onSelect={() => setNaming({})}>
            Rename
          </Item>
        )}
        {items(name)}
        {mine && (
          <>
            <Line />
            {/* Alto asks first, and says what Delete does to this file. */}
            <Item icon={Delete02Icon} danger onSelect={() => void run(() => alto.files.delete(mine.address, { from: mine.name }))}>
              Delete
            </Item>
          </>
        )}
      </Menu>
      {mine && naming && <Rename file={mine} onClose={() => (setNaming((now) => (now === naming ? undefined : now)), load())} />}
    </>
  );
}

function Rename({ file, onClose }: { file: AppFile; onClose: () => void }) {
  // As the dialog opened: a name given meanwhile isn't written over.
  const [from] = useState(file.name);
  const [name, setName] = useState(from);
  const [error, setError] = useState<string>();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || name.trim() === from) return onClose();
    try {
      // Moved or renamed since the list was read, the file has another address.
      const { address } = (await alto.files.list()).find((one) => one.actor === file.actor) ?? file;
      await alto.files.rename(address, name.trim(), { from });
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Rename"
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="rename" className="solid-btn">
            Save
          </button>
        </>
      }
    >
      <form id="rename" onSubmit={save}>
        <TextField label="Name" value={name} error={error} onChange={(e) => (setName(e.target.value), setError(undefined))} />
      </form>
    </Dialog>
  );
}
