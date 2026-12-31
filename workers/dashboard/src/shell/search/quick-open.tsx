// Search, which ⌘K or Ctrl+K and its button open (beside All tabs, or while the top bar is put away beside Forward): a dialog in the kit's Command's own styles
// (the kit's own filters what it is given, and what is found here comes late), which is Agentbase's, over the page out of focus: a field across the top, and under it two parts: at the left everything that was found, by kind (apps, those not added yet too, drafts in Dev, Alto's places, guides, agent sessions, folders, and files on this device or any host),
// at the right the one the pointer or the keyboard is on, large, which a phone has no room for. Found by name
// (alto-ui/find, as the Files app's search), never by what's in a file, and opened as Home and Alto's menus open it.
import "alto-ui/kit/command.css?scoped=quick-open";
import { useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { FileName } from "../../components/file-name";
import { IconButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { FoundPreview } from "./found-preview";
import { Icon } from "../../components/icon";
import { useIsMobile } from "../../components/panels";
import { useFiles } from "../../files/listing/use-files";
import { openMore } from "../panels/more";
import { HitIcon, NothingFound, SHOWN, goTo, isOurs, useFound, useSelection, type Hit, type Where } from "./results";

function useSearch(query: string, done: (to: Where) => void) {
  /** Why the last pick didn't open, and the words it was found by: it is about nothing else's. */
  const [error, setError] = useState<{ query: string; text: string }>();
  const { found, typed, missing, waiting, partly } = useFound(query, useFiles());
  const selection = useSelection(query, found, "quick-open", done, (e) => setError({ query, text: e instanceof Error ? e.message : String(e) }));
  const open = (h: Hit) => {
    setError(undefined);
    void selection.open(h);
  };

  const notes = [
    found.length > SHOWN && `${found.length - SHOWN} more. Type more of the name to find them.`,
    ...missing,
    error?.query === query && error.text,
  ].map((text, i) => text && <p key={i} className={`m-0 pt-3 px-1 ${i ? "text-danger" : ""}`} role={i ? "alert" : undefined}>{text}</p>);

  const onKeyDown = (e: KeyboardEvent) => {
    // While an input method (Japanese, Chinese…) is choosing a word, its keys are its own: Enter takes the word.
    // An Esc that ends what is being composed must not close the dialog, either.
    if (e.key === "Escape" && !escapes(e)) e.preventDefault();
    if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      selection.move(e.key);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (selection.on) open(selection.on);
    }
  };
  return { ...selection, typed, open, onKeyDown, notes, waiting, partly };
}

/** A row of what was found, under its kind's name where that begins, drawn as the sidebar's are and taller for a finger. `lit`: the one Enter opens. */
function FoundRow({ search, hit: h, i, lit }: { search: ReturnType<typeof useSearch>; hit: Hit; i: number; lit: boolean }) {
  return (
    <li role="presentation">
      {h.group !== search.shown[i - 1]?.group && <p className="command-label m-0">{h.group}</p>}
      <button
        type="button"
        id={`quick-open-${i}`}
        role="option"
        aria-selected={lit}
        aria-busy={search.opening === h.key}
        tabIndex={-1}
        className="mi flex items-center w-full max-desk:min-h-11! py-0 px-2 border-0 bg-transparent text-ink text-body leading-body desk:text-ui desk:leading-ui [font-family:inherit] font-normal text-start outline-none aria-selected:bg-kit-hover [&_.icon-tile]:rounded-xs [&_svg]:text-kit-ink-2"
        // A press keeps the caret in the field, so typing goes on.
        onMouseDown={(e) => e.preventDefault()}
        // Moving the pointer picks, so the row it's on is the one Enter opens; a list scrolled under a still one doesn't.
        onPointerMove={() => search.setPicked(h.key)}
        onClick={() => search.open(h)}
      >
        <HitIcon icon={h.icon} />
        <span className="flex-auto min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
          <FileName name={h.name} ext={h.ext} ours={isOurs(h)} />
          {h.within && <span className="text-(color:--kit-ink-3)"> in {h.within}</span>}
        </span>
      </button>
    </li>
  );
}

/** Going anywhere puts it away (Layout). */
export function QuickOpen({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const search = useSearch(query, (to) => {
    // Closed while it was looked up: the person stays where they are.
    if (!dialog.current?.open) return;
    // Closed first: while it is open nothing else on the page can have the keys.
    dialog.current?.close();
    if ("customize" in to) openMore("customize");
    else goTo(to, navigate);
  });
  const { shown, pick, on, notes } = search;
  const phone = useIsMobile();

  return (
    // It keeps its height, so nothing moves as the list gets shorter; a phone's, the list alone, is as high as what is found, and gives way to the keyboard.
    <Dialog
      ref={dialog}
      onClose={onClose}
      dismissOnBackdrop
      aria-label="Search"
      className="quick-open open:flex flex-col [--line:var(--kit-line)] [--ink:var(--kit-ink)] [--ink-2:var(--kit-ink-2)] [--track:var(--kit-track)] [--press:var(--kit-press)] [--mono:var(--font-mono)] [--dialog-width:768px] [--from-top:max(calc(var(--safe-top)_+_16px),calc(var(--vv-height,100dvh)_*_0.12))] [&.dialog]:p-0 [&.dialog]:mt-[var(--from-top)] [&.dialog]:mx-auto [&.dialog]:mb-auto desk:[&.dialog]:h-[492px] [&.dialog]:max-h-[min(492px,calc(var(--vv-height,100dvh)_-_var(--from-top)_-_16px_-_var(--safe-bottom)))] overflow-hidden text-kit-ink-2 [&.dialog]:text-ui [&.dialog]:leading-ui [&.quick-open]:backdrop:bg-[#0000004d] [&.quick-open]:backdrop:[backdrop-filter:blur(8px)]"
    >
      <div className="command-root command-box">
        <div className="command-head max-desk:pr-1!">
          <Icon name="search-01" size={16} />
          <input
            type="text"
            role="combobox"
            className="p-0 border-0 rounded-none bg-transparent text-ink [font-family:inherit] outline-none"
            aria-label="Search"
            aria-autocomplete="list"
            aria-controls="quick-open-list"
            aria-expanded={shown.length > 0}
            aria-activedescendant={on ? `quick-open-${pick}` : undefined}
            placeholder="Search apps, files and settings"
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              search.setPicked(undefined);
            }}
            onKeyDown={search.onKeyDown}
          />
          {phone ? (
            <IconButton icon="cancel-01" label="Close search" className="flex-none outline-none! focus-visible:bg-kit-hover" onClick={() => dialog.current?.close()} />
          ) : (
            <button type="button" aria-label="Close search" className="command-esc border-0 cursor-pointer outline-none!" onClick={() => dialog.current?.close()}>
              esc
            </button>
          )}
        </div>
        <div className="command-body">
          <div className="command-side min-w-0 min-h-0 max-desk:flex-1! max-desk:w-auto!">
            {shown.length ? (
              <ul
                id="quick-open-list"
                className="command-list m-0 list-none [scrollbar-width:thin] [scroll-padding-block:34px_6px] [--icon:16px]"
                role="listbox"
                aria-label="Found"
              >
                {shown.map((h, i) => (
                  <FoundRow key={h.key} search={search} hit={h} i={i} lit={h === on} />
                ))}
                <li role="presentation" className="px-1">{notes}</li>
              </ul>
            ) : (
              <div className="command-none min-h-0 overflow-y-auto max-desk:py-7! text-balance [&_p]:m-0">
                <NothingFound search={search} />
                {notes}
              </div>
            )}
          </div>
          {!phone && (
            <div className="command-shown">
              {on ? <FoundPreview key={on.key} hit={on} /> : !search.waiting && <p className="m-auto">Nothing to preview</p>}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
