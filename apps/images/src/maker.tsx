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

type Draft = Required<Wanted>;
const same = (a: Draft | undefined, b: Draft) => a?.words === b.words && a.change === b.change && a.shape === b.shape;

/** The whole request stays in the box until a picture is made of it. */
export type Words = { words: Draft | undefined; onWords: (next: Draft | undefined) => void; onMade: (sent: Draft) => void };
/** Another picture, another tool and a page that starts again take the box away, so the draft is kept in this browser, for the person alone. */
export function useWords(file: string): Words {
  const key = `words:${file}`;
  const [own] = useState(() => ownKept({ left: () => show(undefined), known: () => show((now) => now ?? read()) }));
  const read = (): Draft | undefined => {
    const saved = own.kept<unknown>(key);
    // Older drafts kept only the words.
    if (typeof saved === "string") return { words: saved, change: false, shape: pickedShape() };
    if (!saved || typeof saved !== "object" || !("words" in saved) || typeof saved.words !== "string" || !("change" in saved) || typeof saved.change !== "boolean") return;
    const shape = "shape" in saved && SHAPES.find((one) => one.name === saved.shape);
    if (shape) return { words: saved.words, change: saved.change, shape };
  };
  const [words, show] = useState(read);
  const now = useRef(words);
  now.current = words;
  const onWords = (next: Draft | undefined) => {
    if (next?.words.trim()) own.keep(key, { ...next, shape: next.shape.name });
    // Another window's draft, written since, stays.
    else if (now.current && same(read(), now.current)) own.keep(key, undefined);
    show(next);
  };
  const onMade = (sent: Draft) => {
    const draft = now.current;
    if (draft && same({ ...draft, words: draft.words.trim() }, sent)) onWords(undefined);
  };
  return { words, onWords, onMade };
}

/** `start`: what is in it at first, and anew with another one. `tool`: over a picture, which the words can be about. `onFiles`: pictures of their own, pasted or dropped here. */
export function Maker({ words: draft, onWords, start, tool, busy, onMake, onFiles, onClose }: Pick<Words, "words" | "onWords"> & { start?: Start; tool?: boolean; busy: boolean; onMake: (wanted: Wanted) => void; onFiles?: (files: File[]) => void; onClose?: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  // Before there are words, the choices last only while the box is open.
  const [empty, setEmpty] = useState(() => ({ words: "", change: !!tool, shape: pickedShape() }));
  const { words, shape, change: edit } = draft ?? empty;
  const change = !!tool && edit;
  const [model, setModel] = useState(pickedModel);
  const update = (patch: Partial<Draft>) => {
    const next = { words, change, shape, ...patch };
    if (!next.words) setEmpty(next);
    onWords(next.words ? next : undefined);
  };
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
    onWords({ words: own ? `${start.words} ${own}` : start.words, change: false, shape: start.shape });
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
        onText={(words) => update({ words })}
        held={busy}
        onSend={() => onMake({ words: words.trim(), change, shape })}
        onFiles={onFiles}
        // The page has a button for them already, under this.
        add={<></>}
        tray={
          <>
            {tool && (
              <Menu label="What it makes" width={220} side="top" trigger={<TrayButton icon={change ? PencilEdit02Icon : ImageAdd02Icon} label={change ? "Change this one" : "Make a new one"} on />}>
                <Item icon={PencilEdit02Icon} checked={change} onSelect={() => update({ change: true })}>
                  Change this one
                </Item>
                <Item icon={ImageAdd02Icon} checked={!change} onSelect={() => update({ change: false })}>
                  Make a new one
                </Item>
              </Menu>
            )}
            {!change && (
              <Menu label="Shape" width={190} side={tool ? "top" : "bottom"} trigger={<TrayButton icon={iconOf(shape)} label={shape.name} />}>
                {SHAPES.map((one) => (
                  <Item key={one.name} icon={iconOf(one)} end={one.ratio} checked={one === shape} onSelect={() => (update({ shape: one }), keep("shape", one.name))}>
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
