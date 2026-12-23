// A sidebar, as Agentbase has it: the app's name, the pages, sections of rows that scroll on their own, and who is here at
// its foot. It is as wide as its place: the left one of `Panels`, or a column of the page. An entry of its own, with
// sidebar.css, so Alto's shell loads it without the rest of the kit.
import { UnfoldMoreIcon } from "@hugeicons/core-free-icons";
import { useId, useState, type ButtonHTMLAttributes, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { Avatar } from "./avatar";
import { cx } from "./cx";
import { Icon, type AnyIcon } from "./icons";
import { Fold } from "./fold";
import { ScrollFade } from "./scroll-fade";

/** `end`: a button beside the name, such as Search. `nav`: the pages, which stay put while what is under them scrolls. `last`: rows that stay put under that, such as Settings. `foot`: a `SidebarAccount`, or rows. */
export function Sidebar({ label, name, end, nav, last, foot, children }: { label: string; name?: ReactNode; end?: ReactNode; nav?: ReactNode; last?: ReactNode; foot?: ReactNode; children?: ReactNode }) {
  return (
    <nav className="sidebar" aria-label={label}>
      {(name || end) && (
        <div className="sidebar-name">
          <span>{name}</span>
          {end}
        </div>
      )}
      {nav && <div className="sidebar-nav">{nav}</div>}
      <ScrollFade className="sidebar-list">{children}</ScrollFade>
      {last && <div className="sidebar-nav">{last}</div>}
      {foot && <div className="sidebar-foot">{foot}</div>}
    </nav>
  );
}

/** Rows that belong together, under a label that folds them. `end`: buttons that show while the pointer is on the section, and always on a touch screen. */
export function SidebarSection({ label, end, defaultOpen = true, children }: { label: string; end?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="sidebar-section" aria-labelledby={id}>
      <div className="sidebar-label">
        <button type="button" id={id} aria-expanded={open} onClick={() => setOpen(!open)}>
          {label}
          <Icon name="chevron-right" size={14} />
        </button>
        {end && <div className="sidebar-end">{end}</div>}
      </div>
      <Fold open={open}>{children}</Fold>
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

/** A row: a link with `href`, else a button. Pages have an `icon`; what a person named doesn't, but for `media`, its own picture. `note`: a count. `badge`: a word such as "Beta". `end`: a button that shows under the pointer, and always on a touch screen. */
export function SidebarItem({ icon, media, selected, note, badge, end, href, onClick, onDoubleClick, children }: { icon?: AnyIcon; media?: ReactNode; selected?: boolean; note?: ReactNode; badge?: string; end?: ReactNode; href?: string; onClick?: (e: MouseEvent<HTMLElement>) => void; onDoubleClick?: () => void; children: ReactNode }) {
  // A name too long for its row slides along to show the rest of itself under the pointer.
  const [slide, setSlide] = useState(0);
  const enter = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.querySelector(".sidebar-text")!;
    setSlide(Math.max(0, box.scrollWidth - box.clientWidth));
  };
  const inside = (
    <>
      {icon ? <Icon name={icon} /> : media}
      <span className="sidebar-text" data-slides={slide > 0 || undefined} style={{ "--slide": `${slide}px`, "--slide-time": `${Math.max(600, slide * 25)}ms` } as CSSProperties}>
        <span>{children}</span>
      </span>
      {badge && <span className="sidebar-badge">{badge}</span>}
      {note != null && <small>{note}</small>}
    </>
  );
  const row = { "aria-current": selected ? ("page" as const) : undefined, onClick, onDoubleClick, onPointerEnter: enter, onPointerLeave: () => setSlide(0) };
  return (
    <div className={cx("sidebar-item", !!end && "has-end")}>
      {href ? (
        <a href={href} {...row}>
          {inside}
        </a>
      ) : (
        <button type="button" {...row}>
          {inside}
        </button>
      )}
      {end && <div className="sidebar-end">{end}</div>}
    </div>
  );
}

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
