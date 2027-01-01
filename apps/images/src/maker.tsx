// Where a picture is asked for in words: in an empty file, and as a tool over the picture there is, which it can change.
import { ImageAdd02Icon, PencilEdit02Icon, RectangleHorizontalIcon, RectangleVerticalIcon, SquareIcon } from "@hugeicons/core-free-icons";
import { keep, kept } from "alto-ui/kept";
import { escapes } from "alto-ui/keys";
import { Composer, Icon, IconButton, Item, Menu, TrayButton } from "alto-ui/kit";
import { ownKept } from "alto-ui/own-kept";
import { useEffect, useRef, useState } from "react";
import { CLAUDE, MODELS, modelOf, SHAPES, shapeOf, type Shape } from "./make";
import { promptIn } from "./templates";

/** What was picked last on this device, for the next one. */
export const pickedModel = () => modelOf(kept<string>("model"));
/** The model the assistant has one made by. Claude only draws new ones. */
export const modelFor = (change: boolean) => (change && pickedModel().id === CLAUDE ? modelOf() : pickedModel());
export const pickedShape = () => shapeOf(kept<string>("shape"));

export type Wanted = { words: string; change: boolean; shape?: Shape };
const HINTS = ["Describe a picture", "A paper boat on a still lake at dawn", "A bowl of lemons, painted in gouache", "A tiny shop on a corner, seen from above"];

/** What a template puts in the box. */
export type Start = { words: string; shape: Shape };

/** What is written in the box of a file, until a picture is made of it: `onMade` with what was sent. */
export type Words = { words: string; onWords: (words: string) => void; onMade: (sent: string) => void };
/** Another picture, another tool and a page that starts again take the box away, so the words are kept in this browser, for the person alone. */
export function useWords(file: string): Words {
  const key = `words:${file}`;
  const [own] = useState(() => ownKept({ left: () => show(""), known: () => show((now) => now || read()) }));
  const read = () => own.kept<string>(key) ?? "";
  const [words, show] = useState(read);
  const now = useRef(words);
  now.current = words;
  const onWords = (next: string) => {
    if (next.trim()) own.keep(key, next);
    // Another window's words, written since, stay.
    else if (own.kept(key) === now.current) own.keep(key, undefined);
    show(next);
  };
  return { words, onWords, onMade: (sent) => now.current.trim() === sent && onWords("") };
}

/** `start`: what is in it at first, and anew with another one. `tool`: over a picture, which the words can be about. `onFiles`: pictures of their own, pasted or dropped here. */
export function Maker({ words, onWords, start, tool, busy, onMake, onFiles, onClose }: Pick<Words, "words" | "onWords"> & { start?: Start; tool?: boolean; busy: boolean; onMake: (wanted: Wanted) => void; onFiles?: (files: File[]) => void; onClose?: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [change, setChange] = useState(!!tool);
  const [model, setModel] = useState(pickedModel);
  const [shape, setShape] = useState(pickedShape);
  useEffect(() => {
    if (!tool) return;
    const field = form.current!.querySelector("textarea")!;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [tool]);
  useEffect(() => {
    if (!start) return;
    // It goes before what they typed themselves, and in place of the template's that was there.
    const own = words.slice(promptIn(words).length).trim();
    onWords(own ? `${start.words} ${own}` : start.words);
    setShape(start.shape);
    const field = form.current!.querySelector("textarea")!;
    // Their own details go after it.
    const frame = requestAnimationFrame(() => (field.focus(), field.setSelectionRange(field.value.length, field.value.length), form.current!.scrollIntoView({ block: "nearest", behavior: "smooth" })));
    return () => cancelAnimationFrame(frame);
  }, [start]);
  // Claude draws and doesn't retouch.
  const by = change && model.id === CLAUDE ? MODELS[0] : model;
  return (
    <div className="maker" onKeyDown={(e) => escapes(e) && !e.defaultPrevented && onClose?.()}>
      <Composer
        ref={form}
        label={change ? "What should change in the picture" : "Describe a picture"}
        hints={change ? ["Say what should change"] : HINTS}
        text={words}
        onText={onWords}
        held={busy}
        onSend={() => onMake({ words: words.trim(), change, shape })}
        onFiles={onFiles}
        // The page has a button for them already, under this.
        add={<></>}
        tray={
          <>
            {tool && (
              <Menu label="What it makes" width={220} side="top" trigger={<TrayButton icon={change ? PencilEdit02Icon : ImageAdd02Icon} label={change ? "Change this one" : "Make a new one"} on />}>
                <Item icon={PencilEdit02Icon} checked={change} onSelect={() => setChange(true)}>
                  Change this one
                </Item>
                <Item icon={ImageAdd02Icon} checked={!change} onSelect={() => setChange(false)}>
                  Make a new one
                </Item>
              </Menu>
            )}
            {!change && (
              <Menu label="Shape" width={190} side={tool ? "top" : "bottom"} trigger={<TrayButton icon={iconOf(shape)} label={shape.name} />}>
                {SHAPES.map((one) => (
                  <Item key={one.name} icon={iconOf(one)} end={one.ratio} checked={one === shape} onSelect={() => (setShape(one), keep("shape", one.name))}>
                    {one.name}
                  </Item>
                ))}
              </Menu>
            )}
            <Menu label="Model" width={280} side={tool ? "top" : "bottom"} trigger={<TrayButton icon={by.icon} label={by.name} />}>
              <p className="menu-label" aria-hidden>
                With your key in AI Gateway
              </p>
              {MODELS.map((one) => (
                <Row key={one.id} one={one} on={one === by} off={change && one.id === CLAUDE} onPick={() => (setModel(one), keep("model", one.id))} />
              ))}
            </Menu>
          </>
        }
        trayEnd={onClose && <IconButton icon="close" label="Close" side="top" onClick={onClose} />}
      />
    </div>
  );
}
const iconOf = ({ w, h }: { w: number; h: number }) => (w === h ? SquareIcon : w > h ? RectangleHorizontalIcon : RectangleVerticalIcon);

const Row = ({ one, on, off, onPick }: { one: (typeof MODELS)[number]; on: boolean; off: boolean; onPick: () => void }) => (
  <>
    {!one.by && (
      <p className="menu-label" aria-hidden>
        In Alto
      </p>
    )}
    <Item media={<Icon name={one.icon} size={18} />} end={off ? "New ones only" : one.for} checked={on} disabled={off} onSelect={onPick}>
      {one.name}
    </Item>
  </>
);
