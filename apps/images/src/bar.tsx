// Top file bar for Images: file menu (replace, copy, revert, versions), undo/redo pills, zoom menu, and download.
import { ArrowReloadHorizontalIcon, Copy01Icon, Delete02Icon, Layers01Icon, Upload04Icon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { agoShort } from "alto-ui/ago";
import { useEarlierChats } from "alto-ui/alto-eyes";
import { FileBar } from "alto-ui/file-bar";
import type { HerePerson } from "alto-ui/here";
import { Confirm, Icon, IconButton, Item, Line, Menu, Sub, type Toast } from "alto-ui/kit";
import { saveName } from "alto-ui/save-name";
import { useMinute } from "alto-ui/use-minute";
import { useState } from "react";
import type { State } from "../backend/src/host";
import type { Look, Mark, Size } from "../shared/picture";
import { bare } from "./arrive";
import type { History } from "./history";
import type { Shown } from "./picture";
import { fileOf } from "./render";
import { Save, type Wish } from "./save";
import type { Zoom } from "./stage";

const saved = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  [link.href, link.download] = [url, name];
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

type ImageBarProps = {
  worker: LiveWorker;
  state: State | undefined;
  picture: State["picture"] | undefined;
  shown: Shown | undefined;
  /** The same with the last step in it, once that is painted. Asked for at the press. */
  whole: () => Promise<Shown>;
  look: Look;
  size: Size;
  marks: readonly Mark[];
  clear: boolean;
  canEdit: boolean;
  busy: boolean;
  touched: boolean;
  cropping: boolean;
  people: HerePerson[];
  history: History;
  zoom: Zoom;
  pins: boolean;
  onPins: (pins: boolean) => void;
  onReplace: () => void;
  onOriginal: () => void;
  onVersion: (id: string) => void;
  /** `saw`: the versions this was asked about. */
  onForget: (saw: string[]) => void;
  run: (work: () => Promise<unknown>) => Promise<boolean>;
  say: (toast: Omit<Toast, "id">) => () => void;
};

export function ImageBar({ worker, state, picture, shown, whole, look, size, marks, clear, canEdit, busy, touched, cropping, people, history, zoom, pins, onPins, onReplace, onOriginal, onVersion, onForget, run, say }: ImageBarProps) {
  useMinute();
  const earlier = useEarlierChats(worker.id);
  const [forgetting, setForgetting] = useState<string[]>();

  const out = async (wish: Wish) => {
    const { painted, full } = await whole();
    return fileOf(painted, look, full, wish.marks ? marks : [], wish);
  };
  const download = async (wish: Wish) => {
    const [blob, files] = await Promise.all([out(wish), alto.files.list().catch(() => [])]);
    const name = files.find((one) => one.actor === worker.id)?.name ?? bare(picture!.name);
    saved(blob, saveName(name, wish.kind === "jpeg" ? ".jpg" : `.${wish.kind}`, "Picture"));
  };
  const copy = async (wish: Pick<Wish, "by" | "marks">) => {
    const png = out({ ...wish, kind: "png" });
    try {
      // Handed over while it is made: Safari takes nothing that comes after a wait.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    } catch {
      await png;
      throw new Error("The browser blocked copying the picture. Download it instead.");
    }
    say({ text: "Copied", good: true });
  };

  return (
    <>
      <FileBar
        open={
          state && {
            file: worker.id,
            canEdit,
            people,
            run,
            items: () => (
              <>
                {picture && (
                  <>
                    {canEdit && (
                      <Item icon={Upload04Icon} disabled={busy} onSelect={onReplace}>
                        Replace the picture
                      </Item>
                    )}
                    <Item icon={Copy01Icon} disabled={!shown} onSelect={() => void run(() => copy({ by: 1, marks: true }))}>
                      Copy the picture
                    </Item>
                    {canEdit && (
                      <Item icon={ArrowReloadHorizontalIcon} disabled={!touched} onSelect={onOriginal}>
                        Back to the original
                      </Item>
                    )}
                    {canEdit && state.versions.length > 1 && (
                      <Sub icon={Layers01Icon} label="Versions" end={state.versions.length} width={280}>
                        {state.versions.map((one) => (
                          <Item key={one.id} checked={one.id === picture.id} end={agoShort(one.at)} disabled={busy} onSelect={() => one.id !== picture.id && onVersion(one.id)}>
                            {bare(one.name)}
                          </Item>
                        ))}
                        <Line />
                        <Item icon={Delete02Icon} danger disabled={busy} onSelect={() => setForgetting(state.versions.map((one) => one.id).filter((id) => id !== picture.id))}>
                          Delete the others
                        </Item>
                      </Sub>
                    )}
                  </>
                )}
                {earlier}
              </>
            ),
          }
        }
        left={
          picture &&
          canEdit && (
            <div className="pill">
              <IconButton icon="undo" label="Undo" shortcut="mod+z" disabled={!history.undo} onClick={history.undo} />
              <IconButton icon="redo" label="Redo" shortcut="mod+shift+z" disabled={!history.redo} onClick={history.redo} />
            </div>
          )
        }
        right={
          picture &&
          !cropping && (
            <>
              <Menu
                label="Zoom"
                width={190}
                align="end"
                trigger={
                  <button type="button" className="pill is-words zoom" aria-label={`Zoom: ${zoom.fit ? "Fit" : `${Math.round(zoom.scale * 100)}%`}`}>
                    <span>{zoom.fit ? "Fit" : `${Math.round(zoom.scale * 100)}%`}</span>
                    <Icon name="chevron-down" size={14} />
                  </button>
                }
              >
                <Item keepOpen shortcut="+" onSelect={() => zoom.step(1)}>
                  Zoom in
                </Item>
                <Item keepOpen shortcut="−" onSelect={() => zoom.step(-1)}>
                  Zoom out
                </Item>
                <Line />
                <Item checked={zoom.fit} shortcut="0" onSelect={zoom.whole}>
                  Fit
                </Item>
                <Item checked={!zoom.fit && zoom.scale === 1} shortcut="1" onSelect={() => zoom.to(1)}>
                  100%
                </Item>
                <Line />
                <Item checked={pins} onSelect={() => onPins(!pins)}>
                  Show comments
                </Item>
              </Menu>
              {shown && <Save size={size} marks={marks.length > 0} clear={clear} onSave={(wish) => void run(() => download(wish))} onCopy={(wish) => void run(() => copy(wish))} />}
            </>
          )
        }
      />
      <Confirm open={!!forgetting} onOpenChange={() => setForgetting(undefined)} title="Delete the other versions?" action="Delete" onAction={() => onForget(forgetting!)}>
        They go for everyone, with the edits, markup and comments on them. The picture that shows now stays.
      </Confirm>
    </>
  );
}
