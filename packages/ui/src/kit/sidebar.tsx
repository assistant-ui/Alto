// A sidebar, as Agentbase has it: the app's name, the pages, sections of rows that scroll on their own, and who is here at
// its foot. It is as wide as its place: the left one of `Panels`, or a column of the page. An entry of its own, with
// alto-ui/kit/sidebar.css, so Alto's shell loads it without the rest of the kit.
import { UnfoldMoreIcon } from "@hugeicons/core-free-icons";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type CSSProperties, type FocusEvent, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { keep, kept } from "../storage/kept";
import { Avatar } from "./avatar";
import { whenCame } from "./came";
import { cx } from "./cx";
import { Icon, type AnyIcon } from "./icons";
import { Fold } from "./fold";
import { PreviewCard } from "./preview-card";
import { ScrollFade } from "./scroll-fade";

/** A row's picture, for the card beside the sidebar. `on`: it is the one in front; else only its edge shows, over or under that. */
export type RowPreview = (on: boolean) => ReactNode;

/** How long the pointer rests on a row before the card comes, which then follows it at once, and how long after it left the rows the card goes. */
const REST_MS = 200;
const LEFT_MS = 100;
/** The card's height and width (.sidebar-preview), and its room to the sidebar and the window's edges. */
const CARD = [207, 280] as const;
const GAP = 8;

/** The rows' pictures by their ids, and what a row the pointer or the keyboard comes to (none: it left) or a press says to the card. */
type Previews = { of: Map<string, RowPreview>; point: (row?: HTMLElement) => void; hide: () => void };
const PreviewsHere = createContext<Previews | undefined>(undefined);

/** The card beside the sidebar: the picture of the row pointed at, as PreviewList has it beside a name. */
function usePreviews() {
  const nav = useRef<HTMLElement>(null);
  const [at, setAt] = useState<{ id: string; rows: string[]; x: number; y: number }>();
  const shown = useRef(false);
  shown.current = !!at;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const previews = useMemo((): Previews => {
    const show = (row?: HTMLElement) => {
      // A menu or a dialog has the person's eye.
      if (!row?.isConnected || document.querySelector("[role=menu], dialog:modal")) return setAt(undefined);
      const { top, height } = row.getBoundingClientRect();
      const x = nav.current!.getBoundingClientRect().right + GAP;
      const room = CARD[0] / 2 + GAP;
      if (x + CARD[1] > innerWidth) return setAt(undefined);
      const rows = [...nav.current!.querySelectorAll<HTMLElement>("[data-preview]")].filter((r) => !r.closest("[inert]"));
      setAt({ id: row.dataset.preview!, rows: rows.map((r) => r.dataset.preview!), x, y: Math.max(room, Math.min(innerHeight - room, top + height / 2)) });
    };
    return {
      of: new Map(),
      point: (row) => {
        clearTimeout(timer.current);
        if (row && shown.current) show(row);
        else timer.current = setTimeout(show, row ? REST_MS : LEFT_MS, row);
      },
      hide: () => {
        clearTimeout(timer.current);
        setAt(undefined);
      },
    };
  }, []);
  const card =
    at &&
    previews.of.has(at.id) &&
    createPortal(
      <PreviewCard
        className="sidebar-preview"
        style={{ left: at.x }}
        to={`${at.y}px`}
        at={at.rows.indexOf(at.id)}
        faces={at.rows.map((id) => ({ key: id, face: (near) => near && previews.of.get(id)?.(id === at.id) }))}
      />,
      document.body,
    );
  return { nav, previews, card };
}

/** `end`: a button beside the name, such as Search. `nav`: the pages, which stay put while what is under them scrolls. `last`: rows that stay put under that, such as Settings. `foot`: a `SidebarAccount`, or rows. */
export function Sidebar({ label, name, end, nav, last, foot, children }: { label: string; name?: ReactNode; end?: ReactNode; nav?: ReactNode; last?: ReactNode; foot?: ReactNode; children?: ReactNode }) {
  const { nav: root, previews, card } = usePreviews();
  // The keyboard's row scrolls into sight, and its picture comes with it; under a pointer the rows only pass by.
  const scrolled = () => {
    const row = root.current!.querySelector<HTMLElement>("[data-preview]:focus-visible");
    if (row) previews.point(row);
    else previews.hide();
  };
  return (
    <PreviewsHere value={previews}>
      <nav ref={root} className="sidebar" aria-label={label} onPointerDown={previews.hide} onClick={previews.hide} onKeyDown={(e) => e.key === "Escape" && previews.hide()} onScrollCapture={scrolled}>
        {(name || end) && (
          <div className="sidebar-name">
            <span>{name}</span>
            {end}
          </div>
        )}
        {nav && <Pages>{nav}</Pages>}
        <ScrollFade className="sidebar-list">{children}</ScrollFade>
        {last && <div className="sidebar-nav">{last}</div>}
        {foot && <div className="sidebar-foot">{foot}</div>}
      </nav>
      {card}
    </PreviewsHere>
  );
}

/** The pages, over one fill that is under the open one: it slides there from the one before after a press of the mouse, and is just there however else the page came. */
function Pages({ children }: { children: ReactNode }) {
  const fill = useRef<HTMLSpanElement>(null);
  const pressed = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const it = fill.current!;
    const row = it.parentElement!.querySelector<HTMLElement>(".sidebar-item > [aria-current]");
    const at = row ? `translateY(${row.parentElement!.offsetTop}px)` : "";
    if (it.hidden === !row && it.style.transform === at) return;
    it.toggleAttribute("data-slide", !!row && row === pressed.current && !it.hidden);
    pressed.current = null;
    it.hidden = !row;
    it.style.transform = at;
  });
  const press = (e: MouseEvent) => {
    const mouse = e.detail > 0 && !("pointerType" in e.nativeEvent && e.nativeEvent.pointerType === "touch") && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
    pressed.current = mouse ? (e.target as Element).closest(".sidebar-item > :is(a, button)") : null;
  };
  return (
    <div className="sidebar-nav" onClickCapture={press}>
      <span ref={fill} className="sidebar-fill" aria-hidden hidden />
      {children}
    </div>
  );
}

/** Rows that belong together, under a label that folds them. `keepAs`: a name to keep whether it is folded under, in the page's own storage. `end`: buttons that show while the pointer is on the section, and always on a touch screen. `act`: one after them that always shows, such as New. `folded`: what shows under the label while it is folded, such as rows with something new. */
export function SidebarSection({ label, end, act, defaultOpen = true, keepAs, folded, children }: { label: string; end?: ReactNode; act?: ReactNode; defaultOpen?: boolean; keepAs?: string; folded?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(() => (keepAs === undefined ? undefined : kept<boolean>(`section:${keepAs}`)) ?? defaultOpen);
  const fold = () => {
    setOpen(!open);
    if (keepAs !== undefined) keep(`section:${keepAs}`, !open);
  };
  const id = useId();
  return (
    <section className="sidebar-section" aria-labelledby={id}>
      <div className="sidebar-label">
        <button type="button" id={id} aria-expanded={open} onClick={fold}>
          {label}
          <Icon name="chevron-right" size={14} />
        </button>
        {end && <div className="sidebar-end">{end}</div>}
        {act && <div className="sidebar-act">{act}</div>}
      </div>
      <Fold open={open}>{children}</Fold>
      {folded && <Fold open={!open}>{folded}</Fold>}
    </section>
  );
}

/** Some of a section's rows under a small label, such as a day. */
export const SidebarGroup = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="sidebar-group" role="group" aria-label={label}>
    <p aria-hidden>{label}</p>
    {children}
  </div>
);

/** A row: a link with `href`, else a button. Pages have an `icon`; what a person named doesn't, but for `media`, its own picture. `note`: a count, or a small mark; with an `end` it is in its place, and gives way to it. `badge`: a word such as "Beta". `end`: a button that shows under the pointer, and always on a touch screen. `preview`: its picture, which a card beside the sidebar shows while the pointer rests on the row or the keyboard is on it, and rolls to the next row's as PreviewList does. `fold`: the button that folds its own rows (SidebarFold), in its picture's place (by its name on a touch screen). `unfolded`: a press of it folds its own rows, and whether they show (SidebarFolder). `drag`: it is dragged, by this name (`data-drag`). */
export function SidebarItem({ icon, media, selected, note, badge, end, preview, fold, unfolded, drag, href, onClick, onDoubleClick, children }: { icon?: AnyIcon; media?: ReactNode; selected?: boolean; note?: ReactNode; badge?: string; end?: ReactNode; preview?: RowPreview; fold?: ReactNode; unfolded?: boolean; drag?: string; href?: string; onClick?: (e: MouseEvent<HTMLElement>) => void; onDoubleClick?: () => void; children: ReactNode }) {
  // A name too long for its row slides along to show the rest of itself under the pointer.
  const [slide, setSlide] = useState(0);
  const enter = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.querySelector(".sidebar-text")!;
    setSlide(Math.max(0, box.scrollWidth - box.clientWidth));
    const row = e.currentTarget;
    if (preview && e.pointerType === "mouse") whenCame(e, () => previews?.point(row));
  };
  const leave = () => {
    setSlide(0);
    if (preview) previews?.point();
  };
  const id = useId();
  const previews = useContext(PreviewsHere);
  const level = useContext(Level);
  useLayoutEffect(() => {
    if (!preview || !previews) return;
    previews.of.set(id, preview);
    return () => void previews.of.delete(id);
  }, [id, preview, previews]);
  const inside = (
    <>
      {unfolded === undefined ? (
        icon ? <Icon name={icon} /> : media
      ) : (
        <span className="sidebar-swap">
          {icon ? <Icon name={icon} /> : media}
          <Icon name="chevron-right" size={14} />
        </span>
      )}
      <span className="sidebar-text" data-slides={slide > 0 || undefined} style={{ "--slide": `${slide}px`, "--slide-time": `${Math.max(600, slide * 25)}ms` } as CSSProperties}>
        <span>{children}</span>
      </span>
      {badge && <span className="sidebar-badge">{badge}</span>}
      {note != null && note !== false && <small>{note}</small>}
    </>
  );
  const row = { "aria-current": selected ? ("page" as const) : undefined, "aria-expanded": unfolded, onClick, onDoubleClick, "data-preview": preview && id, onPointerEnter: enter, onPointerLeave: leave, onFocus: (e: FocusEvent<HTMLElement>) => preview && e.currentTarget.matches(":focus-visible") && previews?.point(e.currentTarget), onBlur: () => preview && previews?.point() };
  return (
    <div className={cx("sidebar-item", !!end && "has-end", !!fold && "has-fold")} style={level ? ({ "--level": level } as CSSProperties) : undefined} draggable={drag !== undefined || undefined} data-drag={drag}>
      {href ? (
        <a href={href} {...row}>
          {inside}
        </a>
      ) : (
        <button type="button" {...row}>
          {inside}
        </button>
      )}
      {fold && <div className="sidebar-chevron">{fold}</div>}
      {end && <div className="sidebar-end">{end}</div>}
    </div>
  );
}

/** A row whose own rows fold out under it, such as an app over its files: a press opens it as any row. `fold`: the button that folds them, a chevron with `aria-expanded`, in its picture's place (by its name on a touch screen). They stand a step further in, as in a folder. */
export const SidebarFold = ({ label, open, children, ...row }: { label: string; open: boolean; fold: ReactNode; children: ReactNode } & Pick<ComponentProps<typeof SidebarItem>, "media" | "selected" | "end" | "preview" | "onClick">) => (
  <div className="sidebar-fold" role="group" aria-label={label}>
    <SidebarItem {...row}>
      <span translate="no">{label}</span>
    </SidebarItem>
    <FoldRows open={open} level={1}>{children}</FoldRows>
  </div>
);

/** How many folders a row is in, which is how far in it stands. */
const Level = createContext(0);

/** Mount rows on the first open and keep them for the closing animation and later opens. */
function FoldRows({ open, level, children }: { open: boolean; level: number; children: ReactNode }) {
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  return <Fold open={open}>{drawn && <Level value={level}>{children}</Level>}</Fold>;
}

/**
 * A folder of a tree, as Notion's sidebar has a page with pages in it: a press folds what is in it out under it, a step further in with its own
 * pictures, folders in folders too. Under the pointer its picture gives way to a chevron, and `end` has its buttons, such as More and New.
 * `id`: its name for a drag (`data-folder`), and `over`: what is dragged is dropped in it.
 */
export function SidebarFolder({ id, label, media, open, over, onFold, end, drag, children }: { id: string; label: string; open: boolean; over?: boolean; onFold: () => void; children: ReactNode } & Pick<ComponentProps<typeof SidebarItem>, "media" | "end" | "drag">) {
  const level = useContext(Level);
  return (
    <div className="sidebar-folder" role="group" aria-label={label} data-folder={id} data-over={over || undefined}>
      <SidebarItem media={media} unfolded={open} drag={drag} end={end} onClick={onFold}>
        <span translate="no">{label}</span>
      </SidebarItem>
      <FoldRows open={open} level={level + 1}>{children}</FoldRows>
    </div>
  );
}

/** Words where a folder's rows would be, such as that it is empty. */
export const SidebarNote = ({ children }: { children: ReactNode }) => (
  <p className="sidebar-note" style={{ "--level": useContext(Level) } as CSSProperties}>
    {children}
  </p>
);

/** Who is here, at the foot: the `trigger` of a `Menu` that opens upward, or with `still` their name alone. `media`: their picture, in place of the kit's `Avatar`. */
export function SidebarAccount({ name, detail, image, media, still, ref, ...props }: { name: string; detail?: string; image?: string; media?: ReactNode; still?: boolean; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const who = (
    <>
      {media ?? <Avatar name={name} image={image} size={20} />}
      <span>
        {name}
        {detail && <small> · {detail}</small>}
      </span>
    </>
  );
  if (still) return <div className="sidebar-account">{who}</div>;
  return (
    <button type="button" className="sidebar-account" ref={ref} {...props}>
      {who}
      <Icon name={UnfoldMoreIcon} />
    </button>
  );
}
