// The kit's small motions: each says that something changed, came or is on its way. Copied from the Base design system
// (its Motion page), timings and all; drawn with motion.css. With less motion asked for, what they say just shows.
import { FavouriteIcon } from "@hugeicons/core-free-icons";
import { Children, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { Avatar, cx, Tip } from "./index";
import { Icon, type AnyIcon } from "./icons";

const nth = (i: number) => ({ "--i": i }) as CSSProperties;

/** What it was before its last change, and how many it has had. */
function useChange<T>(value: T): { now: T; was?: T; n: number } {
  const [change, setChange] = useState<{ now: T; was?: T; n: number }>({ now: value, n: 0 });
  if (change.now === value) return change;
  const next = { now: value, was: change.now, n: change.n + 1 };
  setChange(next);
  return next;
}

/** A number whose changed digits pop in: from under it as it grows, from over it as it shrinks. */
export function NumberPop({ value }: { value: number | string }) {
  const { now, was = now, n } = useChange(String(value));
  const number = (text: string) => parseFloat(text.replace(/[^0-9.-]/g, ""));
  const chars = [...now];
  const before = [...was];
  let order = 0;
  return (
    <span className="number-pop" data-down={number(now) < number(was) || undefined}>
      <span className="sr-only">{now}</span>
      {chars.map((char, i) => {
        const fromEnd = chars.length - 1 - i;
        const changed = n > 0 && before[before.length - 1 - fromEnd] !== char;
        return (
          <span key={`${fromEnd}:${char}${changed ? `:${n}` : ""}`} aria-hidden className={cx("number-pop-char", changed && "is-new")} style={changed ? nth(order++) : undefined}>
            {char}
          </span>
        );
      })}
    </span>
  );
}

/** A label that changes in place: the old one leaves upward as the new one comes from below, and the width follows. */
export function TextSwap({ children }: { children: string }) {
  const { now, was, n } = useChange(children);
  const node = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const measure = () => void (node.current && setWidth(node.current.offsetWidth));
    measure();
    // Measured in another font, it would be cut short or stand apart.
    if (document.fonts.status === "loading") void document.fonts.ready.then(measure);
  }, [now]);
  return (
    <span className="text-swap" style={{ width }}>
      {was !== undefined && (
        <span key={`was${n}`} className="text-swap-was" aria-hidden>
          {was}
        </span>
      )}
      <span key={n} ref={node} className={cx("text-swap-now", n > 0 && "is-new")}>
        {now}
      </span>
    </span>
  );
}

/** Two icons trading places in one slot: copy and copied, menu and close. */
export function IconSwap({ name, size = 16 }: { name: AnyIcon; size?: number }) {
  const { now, was, n } = useChange(name);
  return (
    <span className="icon-swap" style={{ width: size, height: size }}>
      {was !== undefined && (
        <span key={`was${n}`} className="icon-swap-was">
          <Icon name={was} size={size} />
        </span>
      )}
      <span key={n} className={n > 0 ? "is-new" : undefined}>
        <Icon name={now} size={size} />
      </span>
    </span>
  );
}

const RAYS = [0, 1, 2, 3, 4, 5, 6, 7];
/** A heart that fills with a pop and a burst. With a `count`, its digits pop too. The rest of its props are the button's, so a `Tip` can be around it. */
export function LikeButton({ liked, count, label = "Like", onChange, ...props }: { liked: boolean; count?: number; label?: string; onChange: (liked: boolean) => void } & Omit<ComponentProps<"button">, "onChange" | "onClick">) {
  // Only a press bursts: one that opens liked, or that somebody else changed, just shows.
  const [pops, setPops] = useState(0);
  const popping = liked && pops > 0;
  return (
    <button
      type="button"
      className="like"
      aria-pressed={liked}
      aria-label={count === undefined ? label : `${label}, ${count}`}
      {...props}
      onClick={() => {
        if (!liked) setPops(pops + 1);
        onChange(!liked);
      }}
    >
      <span key={pops} className={cx("like-heart", popping && "is-popping")}>
        <Icon name={FavouriteIcon} size={18} />
        {popping && (
          <span className="like-burst" aria-hidden>
            {RAYS.map((i) => (
              <i key={i} style={{ "--a": `${i * 45 + 22}deg`, "--d": i % 2 ? "13px" : "10px" } as CSSProperties} />
            ))}
          </span>
        )}
      </span>
      {count !== undefined && <NumberPop value={count} />}
    </button>
  );
}

/**
 * An onward link: on hover its chevron grows a stem into an arrow and steps right, and a line draws under its words.
 * A link with `href`, else a button.
 */
export function LearnMore({ href, className, children = "Learn more", ...props }: { href?: string; className?: string; children?: ReactNode } & Omit<ComponentProps<"a"> & ComponentProps<"button">, "children">) {
  const content = (
    <>
      <span className="learn-text">{children}</span>
      <svg className="learn-arrow" width={16} height={14} viewBox="0 0 16 14" fill="none" aria-hidden>
        <path className="learn-stem" d="M13 7H3.5" pathLength={1} />
        <path className="learn-head" d="M5.5 3 9.5 7l-4 4" />
      </svg>
    </>
  );
  return href ? (
    <a {...(props as ComponentProps<"a">)} href={href} className={cx("learn", className)}>
      {content}
    </a>
  ) : (
    <button type="button" {...(props as ComponentProps<"button">)} className={cx("learn", className)}>
      {content}
    </button>
  );
}

/** Muted words with a band of light passing through them, while something is on its way. */
export const ShimmerText = ({ children }: { children: ReactNode }) => <span className="shimmer">{children}</span>;

/** What opens under the row that was pressed, and closes the way it came. While it is closed nothing in it can be reached. */
export const Fold = ({ id, open, children }: { id?: string; open: boolean; children: ReactNode }) => (
  <div id={id} className="fold" data-open={open || undefined} inert={!open}>
    <div>{children}</div>
  </div>
);

/** Lines that rise in one after another, or with `by="word"` the words of a text. A new `key` plays it again. */
export function TextReveal({ by = "line", children }: { by?: "line" | "word"; children: ReactNode }) {
  let n = 0;
  return (
    <div className={cx("text-reveal", by === "word" && "is-words")}>
      {by === "word" && typeof children === "string"
        ? children.split(/(\s+)/).map((word, i) => (/^\s*$/.test(word) ? word : <span key={i} style={nth(n++)}>{word}</span>))
        : Children.toArray(children).map((line, i) => (
            <div key={i} style={nth(i)}>
              {line}
            </div>
          ))}
    </div>
  );
}

/** One shape of a skeleton: a line, or with `circle` a face. */
export const Skeleton = ({ width, height, radius, circle }: { width?: number | string; height?: number | string; radius?: number; circle?: boolean }) => <span className="skeleton" style={{ width, height, borderRadius: circle ? "50%" : radius }} aria-hidden />;

/** A placeholder that pulses while `loading`, then fades into the real thing. Draw `skeleton` in the shape of what comes. */
export function SkeletonReveal({ loading, skeleton, children }: { loading: boolean; skeleton: ReactNode; children: ReactNode }) {
  return (
    <div className="skeleton-reveal" data-loading={loading || undefined} aria-busy={loading || undefined}>
      <div className="skeleton-reveal-was" aria-hidden>
        {skeleton}
      </div>
      <div className="skeleton-reveal-now">{children}</div>
    </div>
  );
}

/** A plus that splits into its two to four actions like droplets, to its right. A pick, a press elsewhere or Escape puts them away. */
export function GooeyPlus({ label, actions }: { label: string; actions: { icon: AnyIcon; label: string; onSelect: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const filter = useId();
  const root = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => void (root.current!.contains(e.target as Node) || setOpen(false));
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      plus.current!.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={root} className="goo" data-open={open || undefined} style={{ "--n": actions.length } as CSSProperties}>
      <svg width={0} height={0} aria-hidden>
        {/* Blurred, then cut off where it is mostly there: two droplets near each other run together. */}
        <filter id={filter} x="-20%" y="-50%" width="140%" height="200%">
          <feGaussianBlur in="SourceGraphic" stdDeviation={4} result="blur" />
          <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8" result="goo" />
          <feComposite in="SourceGraphic" in2="goo" operator="atop" />
        </filter>
      </svg>
      <div className="goo-drops" style={{ filter: `url(#${CSS.escape(filter)})` }} aria-hidden>
        {actions.map((action, i) => (
          <span key={action.label} style={nth(i + 1)} />
        ))}
        <span className="goo-drop" />
      </div>
      <button ref={plus} type="button" className="goo-plus" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>
        <Icon name="plus" size={18} />
      </button>
      {actions.map((action, i) => (
        <Tip key={action.label} label={action.label}>
          <button
            type="button"
            className="goo-action"
            style={nth(i + 1)}
            aria-label={action.label}
            tabIndex={open ? 0 : -1}
            onClick={() => {
              plus.current!.focus({ preventScroll: true });
              setOpen(false);
              action.onSelect();
            }}
          >
            <Icon name={action.icon} />
          </button>
        </Tip>
      ))}
    </div>
  );
}

/**
 * A field that shakes as its `error` arrives, with the error under it. `tries` goes up with each try, so the same error
 * shakes again. Around a `.field`; its input gets `aria-invalid`.
 */
export function ErrorShake({ error, tries, children }: { error?: string; tries?: number; children: ReactNode }) {
  const field = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    const node = field.current!;
    // One that opens with its error stays still.
    if (shown.current && error) {
      node.classList.remove("is-shaking");
      void node.offsetWidth;
      node.classList.add("is-shaking");
    }
    shown.current = true;
  }, [error, tries]);
  return (
    <div className="error-shake" data-error={error ? "" : undefined}>
      <div ref={field}>{children}</div>
      {error && (
        <p key={error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const LIFT = [6, 3, 1];
const GROW = [1.12, 1.04, 1.01];
/** People in a row. The one under the pointer lifts and says its name, and its neighbours follow a little. `count`: how many there are, when `people` is only the first of them. */
export function AvatarGroup({ label, people, max = people.length, count = people.length, size = 32 }: { label: string; people: { name: string; image?: string }[]; max?: number; count?: number; size?: number }) {
  const [over, setOver] = useState<number>();
  const more = count - Math.min(max, people.length);
  const overlap = -Math.round(size * 0.14);
  return (
    <div className="avatar-group" role="group" aria-label={label} data-over={over !== undefined || undefined} onPointerLeave={() => setOver(undefined)}>
      {people.slice(0, max).map(({ name, image }, i) => {
        const far = over === undefined ? LIFT.length : Math.abs(over - i);
        return (
          <span key={i} data-over={far === 0 || undefined} style={{ "--lift": `${LIFT[far] ?? 0}px`, "--grow": GROW[far] ?? 1, zIndex: far === 0 ? 2 : 1, marginInlineStart: i && overlap } as CSSProperties} onPointerEnter={() => setOver(i)}>
            <Avatar name={name} image={image} size={size} />
            <span className="avatar-group-name">{name}</span>
          </span>
        );
      })}
      {more > 0 && (
        <span className="avatar-group-more" style={{ marginInlineStart: overlap, width: size, height: size, fontSize: Math.round(size * 0.36) }} role="img" aria-label={`${more} more`}>
          +{more}
        </span>
      )}
    </div>
  );
}

/** A tidy pile of two to five cards that fans out under the pointer. It opens over what is beside it: about one card's width for each card. */
export function CardStack({ width = 168, height = 112, children }: { width?: number; height?: number; children: ReactNode }) {
  const cards = Children.toArray(children);
  return (
    <div className="card-stack" style={{ width, height }}>
      {cards.map((card, i) => {
        const off = i - (cards.length - 1) / 2;
        return (
          <div key={i} style={{ "--k": off, "--a": Math.abs(off), zIndex: 10 - Math.round(Math.abs(off) * 2) } as CSSProperties}>
            {card}
          </div>
        );
      })}
    </div>
  );
}

/** Words as they come, from an assistant: the newest two are blue and settle into ink, with a caret after them while `streaming`. */
export function StreamingText({ children, streaming }: { children: string; streaming: boolean }) {
  const parts = children.split(/(\s+)/).filter(Boolean);
  const words = parts.filter((part) => part.trim()).length;
  let n = 0;
  return (
    <p className="streaming" aria-busy={streaming || undefined}>
      {parts.map((part, i) => (part.trim() ? <span key={i} data-new={(streaming && ++n > words - 2) || undefined}>{part}</span> : part))}
      {streaming && words > 0 && <i aria-hidden />}
    </p>
  );
}
