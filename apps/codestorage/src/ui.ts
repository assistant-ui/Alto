// The pieces CodeStorage's pages are made of: elements, icons, avatars and
// times. Icon shapes after Lucide (ISC license), drawn in the text color.

export type Kid = Node | string | false | null | undefined | 0;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids.filter((k): k is Node | string => k !== false && k !== null && k !== undefined && k !== 0));
  return node;
}

export const button = (label: Kid | Kid[], onclick: (e: MouseEvent) => void, props: Partial<HTMLButtonElement> = {}) =>
  el("button", { type: "button", onclick, ...props }, ...(Array.isArray(label) ? label : [label]));

const ICONS = {
  folder: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  file: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z|M14 2v4a2 2 0 0 0 2 2h4",
  code: "m16 18 6-6-6-6|m8 6-6 6 6 6",
  commit: "M3 12h6|M15 12h6|C12 12 3",
  history: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8|M3 3v5h5|M12 7v5l4 2",
  branch: "M6 3v12|C18 6 3|C6 18 3|M18 9a9 9 0 0 1-9 9",
  chart: "M3 3v16a2 2 0 0 0 2 2h16|M18 17V9|M13 17V5|M8 17v-3",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4|m7 10 5 5 5-5|M12 15V3",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4|m17 8-5-5-5 5|M12 3v12",
  copy: "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Z|M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
  check: "M20 6 9 17l-5-5",
  pencil: "M21.17 6.81a1 1 0 0 0-3.98-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z|m15 5 4 4",
  trash: "M3 6h18|M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6|M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2",
  book: "M12 7v14|M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
  repo: "M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|C9 7 4|M22 21v-2a4 4 0 0 0-3-3.87|M16 3.13a4 4 0 0 1 0 7.75",
  caret: "m6 9 6 6 6-6",
  chevron: "m9 18 6-6-6-6",
  plus: "M5 12h14|M12 5v14",
  cloud: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z",
  device: "M18 5a2 2 0 0 1 2 2v8.53a2 2 0 0 0 .21.9l1.07 2.12a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.07-2.12A2 2 0 0 0 4 15.53V7a2 2 0 0 1 2-2z|M20.05 15.99H3.95",
  text: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z|M14 2v4a2 2 0 0 0 2 2h4|M10 9H8|M16 13H8|M16 17H8",
  close: "M18 6 6 18|m6 6 12 12",
  key: "m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4|m21 2-9.6 9.6|C7.5 15.5 5.5",
  terminal: "m4 17 6-6-6-6|M12 19h8",
} as const;

export type IconName = keyof typeof ICONS;

const SVG = "http://www.w3.org/2000/svg";

/** A 16px icon; `C x y r` parts are circles, the rest path data. */
export function icon(name: IconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon", `icon-${name}`);
  for (const part of ICONS[name].split("|")) {
    if (part.startsWith("C")) {
      const [cx, cy, r] = part.slice(1).trim().split(/\s+/);
      const c = document.createElementNS(SVG, "circle");
      c.setAttribute("cx", cx);
      c.setAttribute("cy", cy);
      c.setAttribute("r", r);
      svg.append(c);
    } else {
      const p = document.createElementNS(SVG, "path");
      p.setAttribute("d", part);
      svg.append(p);
    }
  }
  return svg;
}

/** A button that shows only an icon; `label` names it for screen readers and the tooltip. */
export function iconButton(name: IconName, label: string, onclick: (e: MouseEvent) => void, props: Partial<HTMLButtonElement> = {}) {
  const b = button(icon(name), onclick, { ...props, ariaLabel: label, title: props.title || label });
  b.classList.add("icon-only");
  return b;
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A person's initials in a circle tinted by who they are. */
export function avatar(name: string, email: string, size = 20): HTMLElement {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? email ?? "?").slice(0, 2)).toUpperCase();
  const a = el("span", { className: "avatar", title: `${name} <${email}>`, ariaHidden: "true" }, initials);
  a.style.setProperty("--hue", String((hash(email.toLowerCase() || name) % 12) * 30));
  a.style.setProperty("--size", `${size}px`);
  return a;
}

const RELATIVE = typeof Intl !== "undefined" ? new Intl.RelativeTimeFormat("en", { numeric: "auto" }) : undefined;

const UNITS: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["minute", 60, 3600],
  ["hour", 3600, 86400],
  ["day", 86400, 7 * 86400],
  ["week", 7 * 86400, 30 * 86400],
  ["month", 30 * 86400, 365 * 86400],
  ["year", 365 * 86400, Infinity],
];

/** "3 days ago", "last week", "yesterday": how long ago `ms` was. */
export function ago(ms: number, now = Date.now()): string {
  const s = Math.round((ms - now) / 1000);
  const a = Math.abs(s);
  if (a < 45) return "just now";
  const [unit, size] = UNITS.find(([, , below]) => a < below)!;
  const n = Math.round(s / size) || Math.sign(s) || -1;
  return RELATIVE ? RELATIVE.format(n, unit) : `${Math.abs(n)} ${unit}s ago`;
}

export const fullDate = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A relative time with the exact one on hover. */
export const when = (ms: number) => el("time", { className: "ago", dateTime: new Date(ms).toISOString(), title: fullDate(ms) }, ago(ms));

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
