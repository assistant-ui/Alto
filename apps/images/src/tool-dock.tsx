// The active tool's options inside the dock, and the status note shown above it.
import { ShimmerText } from "alto-ui/kit";
import type { Cut, Look, Mark, Size } from "../shared/picture";
import type { Tools } from "./interact";
import { Maker, type Wanted, type Words } from "./maker";
import type { Shown } from "./picture";
import { AdjustOptions } from "./adjust";
import { Dock } from "./dock";
import { CommentOptions, CutOptions, EraseOptions, MarkupOptions, ResizeOptions } from "./tools";

type ToolDockProps = {
  tools: Tools;
  words: Words;
  shown: Shown;
  look: Look;
  savedCut: Cut | null;
  size: Size;
  chosen: Mark | undefined;
  sizeNow: number;
  openCount: number;
  totalThreads: number;
  hasStrokes: boolean;
  working: boolean;
  slow: boolean;
  busy: boolean;
  onColor: (color: string) => void;
  onSize: (to: number, end?: { done: boolean }) => void;
  onRemove: () => void;
  onKeepBackground: () => void;
  onMake: (ask: Wanted) => void;
  onDone: () => void;
};

export function ToolDock({ tools, words, shown, look, savedCut, size, chosen, sizeNow, openCount, totalThreads, hasStrokes, working, slow, busy, onColor, onSize, onRemove, onKeepBackground, onMake, onDone }: ToolDockProps) {
  const { tool, pen, brush, showing, place, pick, setHand, changeBrush, setDraft, setSize, setShowing, setPlace, leave } = tools;
  const gone = shown.painted.gone ?? 0;
  const note = (() => {
    // How the two that start on the picture work, until they were used.
    if (tool === "comment") return totalThreads || place ? undefined : "Press the picture to comment, or drag over a part.";
    if (tool === "erase") return hasStrokes || look.cut ? undefined : "Brush over what should go. The picture closes over it.";
    if (tool !== "cut" || !look.cut) return undefined;
    if (slow) return <ShimmerText>Taking the background away</ShimmerText>;
    if (working) return undefined;
    if (gone < 0.004) return "There is no plain background to take out here. More reach may find one.";
    if (gone > 0.92) return "Nearly all of it went. Try less reach, or bring parts back with Erase.";
    return shown.painted.plain === false ? "This background isn't plain. Erase can bring parts back." : undefined;
  })();

  return (
    <Dock tool={tool} note={note} open={openCount} onPick={pick}>
      {tool === "markup" ? (
        <MarkupOptions pen={pen} mark={chosen} size={sizeNow} onPen={setHand} onColor={onColor} onSize={onSize} onRemove={onRemove} onDone={leave} />
      ) : tool === "comment" ? (
        <CommentOptions showing={showing} open={openCount} resolved={totalThreads - openCount} onShow={(to) => (setShowing(to), setPlace(undefined))} onDone={leave} />
      ) : tool === "cut" && look.cut ? (
        <CutOptions
          cut={look.cut}
          behind={look.behind}
          was={!!savedCut}
          onCut={(cut) => setDraft((was) => ({ ...was, cut }))}
          onBehind={(behind) => setDraft((was) => ({ ...was, behind }))}
          onKeep={onKeepBackground}
          onDone={onDone}
          onCancel={leave}
        />
      ) : tool === "erase" ? (
        <EraseOptions brush={brush} onBrush={changeBrush} onDone={leave} />
      ) : tool === "resize" ? (
        <ResizeOptions look={look} full={shown.full} size={size} onSize={setSize} onDone={onDone} onCancel={leave} />
      ) : tool === "adjust" ? (
        <AdjustOptions shown={shown} look={look} onColor={(color) => setDraft({ color })} onDone={onDone} onCancel={leave} />
      ) : tool === "make" ? (
        <Maker tool words={words.words} onWords={words.onWords} busy={busy} onMake={onMake} onClose={leave} />
      ) : undefined}
    </Dock>
  );
}
