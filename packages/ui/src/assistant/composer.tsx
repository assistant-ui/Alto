import { Add01Icon, ArrowUp02Icon, BrainIcon, CpuIcon, FilterHorizontalIcon, Idea01Icon, Mic01Icon, ShieldUserIcon, StopIcon, Upload01Icon } from "@hugeicons/core-free-icons";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppName } from "../files/app-name";
import { errorText } from "../text/error-text";
import { commitFirst, composing } from "../input/keys";
import { ComposerFiles, Icon, IconButton, Item, keep, Menu, pastedFiles, StripeMeter, Sub, Tip, type AnyIcon } from "../kit";
import { Float, menuKey, useAt, type SignRow } from "../kit/sign-menu";
import type { Offers } from "./ask-alto";
import { isBusy, useAssistant, type Assistant, type Given } from "./assistant";
import { MAKERS, mayApprove, MODELS, PERMISSIONS, setAssistantLook, THINKING, useAssistantLook } from "./assistant-look";
import { ACCEPT, attach } from "./attach";
import { canDictate, dictate, type MayRestart } from "./dictate";
import { chipOf } from "./messages";

/** The highest the field gets before it scrolls. */
const FIELD = 132;
/** What "@" and the plus offer before the rest: something from this device. */
const UPLOAD: SignRow[] = [{ kind: "upload", label: "Upload a file", icon: Upload01Icon, about: "A picture or text", group: "" }];

export type UseOffers = (typed: string | undefined, first: SignRow[]) => Offers;
const NOTHING: Offers = { rows: [], tab: "", next: () => {}, any: false, menu: () => null, pick: () => undefined };
export const useNothing: UseOffers = () => NOTHING;

/** The whole of it. `panel`: there is room for a panel beside the page, this wide (as its look has it, or PANEL), and `most` at the most. `changes`: it may change something, by tools that say what (tooling's `change`), so the person picks what it asks first. `suggested`: what to ask it, by what the page has now. `about`: what those are about, where that isn't the whole page. */
export type More = { panel?: { width: number; most: number }; changes?: boolean; suggested?: Suggested[]; about?: string };
/** Something to ask it, sent as it reads. `begins`: it is the person's to finish, and these words are put in the field for that. */
export type Suggested = { icon: AnyIcon; label: string; begins?: string };

/** How it answers: its model, how long it thinks, and which changes it asks about first. */
function Options({ changes }: { changes?: boolean }) {
  const look = useAssistantLook();
  const color = MAKERS.find((by) => by.models.some((m) => m.id === look.model))?.color;
  return (
    <Menu label="Options" side="top" align="end" width={264} trigger={<IconButton icon={FilterHorizontalIcon} label="Options" side="top" />}>
      <Sub icon={CpuIcon} label="Models" end={MODELS.find((m) => m.id === look.model)!.name} up width={240}>
        {MAKERS.map((by, i) => (
          <Fragment key={by.name}>
            {i < 2 && (
              <p className="menu-label" aria-hidden>
                {i ? "With your key in AI Gateway" : "In Alto"}
              </p>
            )}
            {by.models.map((m) => (
              <Item key={m.id} media={<Icon name={by.icon} size={18} />} checked={m.id === look.model} onSelect={() => setAssistantLook({ model: m.id })}>
                {m.name}
              </Item>
            ))}
          </Fragment>
        ))}
      </Sub>
      <Sub icon={BrainIcon} label="Thinking" end={THINKING.find((t) => t.value === look.thinking)!.name} up width={240} className="chat-thinking">
        {THINKING.map((t) => (
          <Item key={t.name} checked={t.value === look.thinking} end={t.much && <StripeMeter label="Thinking" value={t.much} color={color} />} onSelect={() => setAssistantLook({ thinking: t.value })}>
            {t.name}
          </Item>
        ))}
      </Sub>
      {changes && (
        <Sub icon={ShieldUserIcon} label="Permissions" end={PERMISSIONS.find((p) => p.value === look.permission)!.name} up width={304} className="chat-permissions">
          <p className="menu-label" aria-hidden>
            How should its changes be approved?
          </p>
          {PERMISSIONS.map((p) => (
            <Item key={p.value} danger={p.value === "full"} disabled={!mayApprove()} checked={p.value === look.permission} onSelect={() => setAssistantLook({ permission: p.value })}>
              {p.name}
              <small>{p.about}</small>
            </Item>
          ))}
        </Sub>
      )}
    </Menu>
  );
}

/** What to ask it, to pick from. `onBegin`: puts the words of one the person finishes in the field. */
function Suggestions({ assistant, items, about, busy, onBegin }: { assistant: Assistant; items: Suggested[]; about?: string; busy: boolean; onBegin: (words: string) => void }) {
  return (
    <Menu label="Suggestions" side="top" align="end" width={248} trigger={<IconButton icon={Idea01Icon} label="Suggestions" side="top" />}>
      {about && (
        <p className="menu-label" aria-hidden>
          {about}
        </p>
      )}
      {items.map(({ icon, label, begins }) => (
        <Item key={label} icon={icon} disabled={busy} onSelect={() => (begins ? onBegin(begins) : assistant.send(label))}>
          {label}
        </Item>
      ))}
    </Menu>
  );
}

/** What is attached, over the field, as tall as its words up to a few lines, between the plus and what dictates and sends, or stops what is being answered. */
export function Composer({ assistant, placeholder, useOffers, more, mayRestart }: { assistant: Assistant; placeholder: string; useOffers: UseOffers; more?: More; mayRestart: MayRestart }) {
  const app = useAppName();
  const words = useAssistant(assistant, (a) => a.words);
  const files = useAssistant(assistant, (a) => a.files);
  const busy = useAssistant(assistant, (a) => a.turns.some(isBusy));
  const field = useRef<HTMLTextAreaElement>(null);
  /** What is still being read, by its name: nothing is sent until it is there. */
  const [reading, setReading] = useState<{ id: string; name: string }[]>([]);
  const waits = useRef(new Set<string>());
  const [problem, setProblem] = useState<string>();
  // With a finger, a field that has the focus brings up the keyboard, over what there is to read. One that came back folded stays so.
  useLayoutEffect(() => {
    if (matchMedia("(pointer: fine)").matches && !assistant.state.slim && !(assistant.cameBack && document.activeElement !== document.body)) field.current!.focus({ preventScroll: true });
    assistant.cameBack = false;
  }, []);
  useLayoutEffect(() => {
    const el = field.current!;
    let wide: number;
    const fit = () => {
      if (wide === el.clientWidth) return;
      wide = el.clientWidth;
      el.style.height = "0";
      el.style.height = `${Math.min(FIELD, el.scrollHeight)}px`;
    };
    fit();
    // Send comes in beside it, and the chat is made wider or narrower.
    const sizes = new ResizeObserver(fit);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [words]);
  const give = async (name: string, read: () => Given | Promise<Given>) => {
    setProblem(undefined);
    const id = crypto.randomUUID();
    waits.current.add(id);
    setReading((was) => [...was, { id, name }]);
    // One that was removed meanwhile is nothing any more, nor is what went wrong with it.
    try {
      const file = await read();
      if (waits.current.has(id)) assistant.give(file);
    } catch (e) {
      // Of several added at once, each one refused is said.
      if (waits.current.has(id)) setProblem((was) => (was ? `${was} ${errorText(e)}` : errorText(e)));
    }
    leave(id);
  };
  const leave = (id: string) => (waits.current.delete(id), setReading((was) => was.filter((one) => one.id !== id)));
  const add = (list: File[]) => list.forEach((one) => void give(one.name, () => attach(one)));

  // The "@" menu, over the field.
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sign = useAt(field, words, (words) => assistant.set({ words }));
  const { query, put, close } = sign;
  const [row, setRow] = useState(0);
  const offers = useOffers(query?.trim().toLowerCase(), UPLOAD);
  const at = Math.min(row, offers.rows.length - 1);
  useEffect(() => setRow(0), [query, offers.tab]);
  const offered = offers.any || !!offers.waiting;
  const pick = (row: SignRow) => {
    if (row.kind === "upload") return put(""), picker.current!.click();
    const picked = offers.pick(row, sign.byButton);
    if (!picked) return;
    put(picked.words ?? "");
    picked.then?.();
    if (picked.give) void give(picked.give.name, picked.give.read);
  };

  // Dictation: what is said goes after what is in the field, until the person types.
  const [hearing, setHearing] = useState<{ stop(): void; drop(): void }>();
  const may = useRef(mayRestart);
  may.current = mayRestart;
  const speak = () => {
    setProblem(undefined);
    setHearing(
      dictate({
        into: field.current!,
        write: (words) => assistant.set({ words }),
        ended: (why) => {
          setHearing(undefined);
          if (why) setProblem(why);
        },
        answering: () => assistant.busy,
        mayRestart: () => may.current(),
      }),
    );
  };
  useEffect(() => () => hearing?.stop(), [hearing]);

  /** What was written already stays, after them. */
  const begin = (first: string) => {
    hearing?.drop();
    assistant.set({ words: first + words });
    // Once the menu, which gives the focus back to its button, is gone.
    requestAnimationFrame(() => (field.current?.focus(), field.current?.setSelectionRange(first.length, first.length)));
  };

  const ready = !!(words.trim() || files.length) && !reading.length;
  const send = () => {
    if (!ready || busy) return;
    hearing?.drop();
    assistant.send();
  };
  return (
    <div
      ref={box}
      className="chat-write"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        add([...e.dataTransfer.files]);
      }}
    >
      <Float show={query !== undefined && offers.any}>
        {() => {
          const { left, top, width } = box.current!.getBoundingClientRect();
          return offers.menu({ at, onAt: setRow, onPick: pick, style: { left: left + 6, bottom: innerHeight - top + 6, width: width - 12, maxHeight: Math.min(400, top - 14) } });
        }}
      </Float>
        {problem && (
          <p className="chat-problem" role="alert">
            {problem}
          </p>
        )}
        {files.length + reading.length > 0 && (
          <ComposerFiles
            files={[...files.map(chipOf), ...reading.map((one) => ({ ...one, waiting: true }))]}
            onRemove={(id) => (leave(id), assistant.set({ files: files.filter((_, i) => String(i) !== id) }))}
          />
        )}
        <div className="chat-field">
          <input ref={picker} type="file" hidden multiple accept={ACCEPT} onChange={(e) => (add([...e.target.files!]), (e.target.value = ""))} />
          <IconButton icon={Add01Icon} label="Attach" side="top" data-plus aria-expanded={useOffers === useNothing ? undefined : query !== undefined && offered} onClick={useOffers === useNothing ? () => picker.current!.click() : () => sign.toggle(offered)} />
          <textarea
            ref={field}
            rows={1}
            aria-label={app ? `Message to ${app}` : "Message"}
            placeholder={hearing ? "Listening" : placeholder}
            enterKeyHint="send"
            value={words}
            onFocus={() => assistant.set({ slim: false })}
            onChange={(e) => sign.typed(e.target, offered)}
            onSelect={(e) => sign.selected(e.currentTarget)}
            onPaste={(e) => {
              const pasted = pastedFiles(e);
              if (!pasted.length) return;
              e.preventDefault();
              add(pasted);
            }}
            onKeyDown={(e) => {
              if (query !== undefined && offers.any && menuKey(e, { rows: offers.rows, at, onAt: setRow, onPick: pick, onTab: offers.next, onClose: close })) return e.preventDefault();
              if (e.key !== "Enter" || e.shiftKey || composing(e) || commitFirst(e)) return;
              e.preventDefault();
              send();
            }}
          />
          {!!more?.suggested?.length && <Suggestions assistant={assistant} items={more.suggested} about={more.about} busy={busy} onBegin={begin} />}
          {more && <Options changes={more.changes} />}
          {canDictate && <IconButton swap icon={hearing ? StopIcon : Mic01Icon} label={hearing ? "Stop dictation" : "Dictate"} side="top" className={hearing && "is-hearing"} onClick={hearing ? () => hearing.stop() : speak} />}
          <Tip label={busy ? "Stop" : "Send"} side="top">
            <button type="button" className={busy ? "send is-stop" : "send"} aria-label={busy ? "Stop" : "Send"} aria-disabled={(!busy && !ready) || undefined} onMouseDown={keep} onClick={() => (busy ? assistant.stop() : send())}>
              <Icon name={busy ? StopIcon : ArrowUp02Icon} />
            </button>
          </Tip>
        </div>
    </div>
  );
}
