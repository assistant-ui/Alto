// What every viewer is given and shares: the original to read, and whom to tell that it shows or can't.
import { MinusSignIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { Icon, IconButton, Item, Menu, type AnyIcon, type Toast } from "alto-ui/kit";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Reader } from "alto-ui/original-parts";

export type ViewerProps = {
  reader: Reader;
  /** What it is called now: a rename changes it under the same reader. */
  name: string;
  /** It shows: its skeleton goes. */
  onReady: () => void;
  /**
   * `"none"`: the file's own bytes are why, so another try would say the same, and only Download is offered. Only a
   * failed import needs a new page, `"reload"`: React keeps the result of a lazy load.
   */
  onFail: (why: string, action?: "reload" | "none") => void;
  /** The share of it that is here, 0 to 1, for a viewer that needs all of it. */
  onProgress: (share: number) => void;
  /** Shows a notice. Returns what takes it away. */
  say: (toast: Omit<Toast, "id">) => () => void;
};

/** All of the original, for a viewer that can't start before that. `most`: the bytes it can show, and what to say of more, which isn't fetched. */
export function useWhole({ reader, onFail, onProgress }: ViewerProps, most?: { bytes: number; why: string }): Blob | undefined {
  const [blob, setBlob] = useState<Blob>();
  const tell = useRef({ onFail, onProgress });
  tell.current = { onFail, onProgress };
  useEffect(() => {
    if (most && reader.original.size > most.bytes) return tell.current.onFail(most.why, "none");
    let here = true;
    reader.whole((share) => here && tell.current.onProgress(share)).then(
      (b) => here && setBlob(b),
      (e: unknown) => here && tell.current.onFail(errorText(e)),
    );
    return () => void (here = false);
  }, [reader]);
  return blob;
}

/** A URL for `blob` while it is shown. */
export function useUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

/** A viewer's controls, a pill at the foot of the page. */
export const Tools = ({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) => (
  <div className="tools">
    <div className={wide ? "pill is-wide" : "pill"} role="toolbar" aria-label={label}>
      {children}
    </div>
  </div>
);

/** Said among a text's or a table's controls where not all of it can be read. */
export const NotUtf8 = () => <span className="fact">Some letters aren't UTF-8</span>;

/** The keys a viewer answers, unless something is being typed, a popup is open or a control takes the key itself. */
export function useKeys(answer: (e: KeyboardEvent) => boolean | void): void {
  const latest = useRef(answer);
  latest.current = answer;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const at = e.target as Element;
      if (e.defaultPrevented || at.closest("input, textarea, [role='slider'], [popover], dialog, [role='dialog']")) return;
      if ((e.key === " " || e.key === "Enter") && at.closest("button")) return;
      if (latest.current(e)) e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
/** The next size up or down from `scale`. */
export const zoomBy = (scale: number, by: 1 | -1): number => (by > 0 ? ZOOMS.find((z) => z > scale + 0.01) ?? ZOOMS.at(-1)! : [...ZOOMS].reverse().find((z) => z < scale - 0.01) ?? Math.min(scale, ZOOMS[0]!));

/** Smaller, the size it has with a menu of others, and larger. */
export function Zoom({ scale, fit, onFit, onScale }: { scale: number; fit: { label: string; icon: AnyIcon; on: boolean }; onFit: () => void; onScale: (scale: number) => void }) {
  return (
    <>
      <IconButton icon={MinusSignIcon} label="Zoom out" shortcut="-" side="top" disabled={scale <= ZOOMS[0]!} onClick={() => onScale(zoomBy(scale, -1))} />
      <Menu side="top" align="center" label="Zoom" trigger={<button type="button" className="tb zoom" aria-label={`Zoom, ${Math.round(scale * 100)}%`}>{Math.round(scale * 100)}%</button>}>
        <Item icon={fit.icon} checked={fit.on} onSelect={onFit}>
          {fit.label}
        </Item>
        {ZOOMS.map((z) => (
          <Item key={z} checked={!fit.on && Math.abs(z - scale) < 0.005} onSelect={() => onScale(z)}>
            {z * 100}%
          </Item>
        ))}
      </Menu>
      <IconButton icon={PlusSignIcon} label="Zoom in" shortcut="=" side="top" disabled={scale >= ZOOMS.at(-1)!} onClick={() => onScale(zoomBy(scale, 1))} />
    </>
  );
}

/** How much of something is done, 0 to 1. */
export const Progress = ({ label, share }: { label: string; share: number }) => (
  <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
    <div style={{ scale: `${share} 1` }} />
  </div>
);

/** In place of a viewer: what the file is, why it isn't shown, and the way to have it anyway. */
export const NoViewer = ({ icon, name, why, children }: { icon: AnyIcon; name: string; why: string; children?: ReactNode }) => (
  <div className="notice-page">
    <Icon name={icon} size={24} />
    <p className="notice-name">{name}</p>
    <p className="quiet">{why}</p>
    {children}
  </div>
);
