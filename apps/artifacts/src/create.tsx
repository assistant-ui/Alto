// Artifact kind metadata, local file conversion, and Create menu / dialog for Artifacts.
import { Add01Icon, ChartHistogramIcon, DashboardSquare01Icon, File02Icon, GameController03Icon, Globe02Icon, Image01Icon, LayoutTable01Icon, Presentation01Icon, PuzzleIcon, Upload01Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { textOf } from "alto-ui/file-text";
import { type AnyIcon, Dialog, Icon, Item, Line, Menu } from "alto-ui/kit";
import { ownKept } from "alto-ui/own-kept";
import { useRef, useState, type FormEvent } from "react";
import type { Artifact } from "../backend/src/host";
import { cleanTitle, htmlProblem, KINDS, MAX_CHARS, MAX_TITLE, titleProblem, type Kind } from "../shared/kinds";

/** Each kind as a person reads it: one of it, its tab, and its icon. */
export const KIND: Record<Kind, { one: string; many: string; icon: AnyIcon }> = {
  image: { one: "Image", many: "Images", icon: Image01Icon },
  doc: { one: "Doc", many: "Docs", icon: File02Icon },
  widget: { one: "Widget", many: "Widgets", icon: PuzzleIcon },
  slides: { one: "Slides", many: "Slides", icon: Presentation01Icon },
  sheet: { one: "Sheet", many: "Sheets", icon: LayoutTable01Icon },
  data: { one: "Data", many: "Data", icon: ChartHistogramIcon },
  site: { one: "Site", many: "Sites", icon: Globe02Icon },
  app: { one: "App", many: "Apps", icon: DashboardSquare01Icon },
  game: { one: "Game", many: "Games", icon: GameController03Icon },
  video: { one: "Video", many: "Videos", icon: Video01Icon },
};

/** An artifact's kind; one a newer build added is a site until this page is that build. */
export const kindOf = ({ kind }: Artifact) => KIND[kind] ?? KIND.site;

const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** One document around what a file holds, filling the frame. */
const around = (title: string, body: string, style = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped(title)}</title><style>html,body{height:100%;margin:0}body{display:grid;place-items:center}${style}</style></head><body>${body}</body></html>`;

/** A file's bytes as a data: address, which a document can show with nothing else to load. */
const dataUrl = (file: File) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(file);
  });

/** What an artifact is made of: Create's form, or a file from this device. */
export type Draft = { title: string; kind: Kind; html: string };

/** Throws, in words for the person, for one a file wouldn't keep: asked before a file is made for it, which would stay behind empty. */
export function check({ title, html }: Draft) {
  const problem = titleProblem(title) ?? htmlProblem(html);
  if (problem) throw new Error(problem.message);
}

/**
 * A file from this device as an artifact: a page as it is, a picture or a video in a page that shows it, and any other
 * text in a page to read. Throws, in words for the person, for a file that is none of those or too big to keep.
 */
export async function fromFile(file: File): Promise<Draft> {
  const title = [...cleanTitle(file.name.replace(/\.[^.]+$/, "") || file.name)].slice(0, MAX_TITLE).join("").trim();
  const type = file.type;
  let made: { kind: Kind; html: string };
  if (type === "text/html" || /\.html?$/i.test(file.name)) made = { kind: "site", html: await textOf(file) };
  else if (type.startsWith("image/")) made = { kind: "image", html: around(title, `<img alt="${escaped(title)}" src="${await dataUrl(file)}">`, "img{max-width:100%;max-height:100%}") };
  else if (type.startsWith("video/")) made = { kind: "video", html: around(title, `<video controls src="${await dataUrl(file)}"></video>`, "body{background:#000}video{max-width:100%;max-height:100%}") };
  else if (type.startsWith("text/") || type === "application/json" || /\.(md|txt|csv|json)$/i.test(file.name)) made = { kind: "doc", html: around(title, `<pre>${escaped(await textOf(file))}</pre>`, "body{display:block}pre{margin:0;padding:24px;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}") };
  else throw new Error(`${file.name} isn't a page, a picture, a video or text. Those are what an artifact can be made from.`);
  if (made.html.length > MAX_CHARS) throw new Error(`${file.name} is too big for an artifact: a picture or a video fits up to about 370 KB, and a page or text up to 500 KB.`);
  return { title, ...made };
}

/** Create's menu: the kinds, then a file from this device. */
export function CreateMenu({ onKind, onFile }: { onKind: (kind: Kind) => void; onFile: (file: File) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <Menu
        label="Create"
        align="end"
        trigger={
          <button type="button" className="solid-btn">
            <Icon name={Add01Icon} />
            Create
          </button>
        }
      >
        {KINDS.map((kind) => (
          <Item key={kind} icon={KIND[kind].icon} onSelect={() => onKind(kind)}>
            {KIND[kind].one}
          </Item>
        ))}
        <Line />
        <Item icon={Upload01Icon} onSelect={() => picker.current?.click()}>
          Upload a file
        </Item>
      </Menu>
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="File to upload"
        accept=".html,.htm,.md,.txt,.csv,.json,text/*,image/*,video/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Emptied, so picking the same file again is a change too.
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}

/** What Create's form is open for: a new object each time, so a late answer closes only the one it was sent from. */
export type Making = { kind: Kind };

const EMPTY = { title: "", html: "" };
const isEmpty = ({ title, html }: typeof EMPTY) => !title && !html;
/** What is in Create's form until it is made: kept in this browser for the person alone, so the form of a page that starts again has it. */
function useForm() {
  const KEY = "artifacts:new";
  const [own] = useState(() => ownKept({ left: () => show(EMPTY), known: () => show((now) => (isEmpty(now) ? read() : now)) }));
  const read = () => own.kept<typeof EMPTY>(KEY) ?? EMPTY;
  const [draft, show] = useState(read);
  const set = (next: typeof EMPTY) => {
    show(next);
    own.keep(KEY, isEmpty(next) ? undefined : next);
  };
  return [draft, set] as const;
}

/** Create's form for an artifact of `kind`: its title and its HTML. Closed without `making`. `onMake`: whether it was made; what was refused stays in the form. */
export function NewArtifact({ making, onClose, onMake }: { making: Making | undefined; onClose: () => void; onMake: (draft: Draft) => Promise<boolean> }) {
  const kind = making?.kind;
  const shown = useRef(making);
  shown.current = making;
  const [draft, setDraft] = useForm();
  // The kind it was last opened for, so the title doesn't change while the dialog closes.
  const [last, setLast] = useState<Kind>("site");
  if (kind && kind !== last) setLast(kind);
  const ready = !!draft.title.trim() && !!draft.html.trim();
  // What is sent is what was there at the press: that form changes no more until the answer. One opened meanwhile does.
  const [sent, setSent] = useState<Making>();
  const sending = !!making && sent === making;
  return (
    <Dialog
      open={!!kind}
      onOpenChange={(open) => !open && onClose()}
      title={`New ${KIND[last].one.toLowerCase()}`}
      about="Paste a page's HTML: one document, with its CSS and scripts in it. An agent you bring in from Alto's top bar writes one by itself."
      width={520}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="new-artifact" className="solid-btn" disabled={!ready}>
            Create
          </button>
        </>
      }
    >
      <form
        id="new-artifact"
        className="fields"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!ready || !kind || sending) return;
          setSent(making);
          void onMake({ ...draft, kind })
            .then((made) => made && (!shown.current || shown.current === making) && setDraft(EMPTY))
            .finally(() => setSent(undefined));
        }}
      >
        <label className="panel-named">
          <span>Title</span>
          <span className="field">
            <input autoComplete="off" value={draft.title} readOnly={sending} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </span>
        </label>
        <label className="panel-named">
          <span>HTML</span>
          <span className="field">
            <textarea className="html" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={draft.html} readOnly={sending} onChange={(e) => setDraft({ ...draft, html: e.target.value })} />
          </span>
        </label>
      </form>
    </Dialog>
  );
}
