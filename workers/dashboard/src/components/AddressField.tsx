// The header's bar as a field (AddressBar.tsx): what it finds is in a list under it, as Search's dialog finds it
// (QuickOpen.tsx useSearch). It opens with the name it had selected, as a browser's address field does, over everything
// there is; what is typed takes the name's place. Escape, a press elsewhere, and a pick put it away.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { Icon } from "./Icon";
import { FoundRow, NothingFound, goTo, useSearch } from "./QuickOpen";

const row =
  "[&_button]:[--icon:20px] [&_button]:flex [&_button]:items-center [&_button]:gap-2.5 [&_button]:w-full [&_button]:h-8.5 [&_button]:py-0 [&_button]:px-2.5 [&_button]:border-0 [&_button]:rounded-[10px] [&_button]:bg-transparent [&_button]:text-inherit [&_button]:[font:inherit] [&_button]:text-start [&_button[aria-selected=true]]:bg-kit-hover [&_button>span:last-child]:min-w-0 [&_button>span:last-child]:overflow-hidden [&_button>span:last-child]:text-ellipsis [&_button>span:last-child]:whitespace-nowrap";

export function AddressField({ className, name, icon, onClose }: { className: string; name?: string; icon?: ReactNode; onClose: (refocus?: boolean) => void }) {
  const navigate = useNavigate();
  const field = useRef<HTMLInputElement>(null);
  /** What was typed; nothing yet while the name is still there. */
  const [value, setValue] = useState<string>();
  const search = useSearch(value ?? "", (to) => {
    onClose();
    goTo(to, navigate);
  });
  const { shown, typed, notes } = search;
  // No row is lit until something is typed or a row is picked, so Enter on the name alone opens nothing.
  const lit = typed || search.picked ? search.on : undefined;

  useLayoutEffect(() => {
    field.current!.focus({ preventScroll: true });
    field.current!.select();
  }, []);

  return (
    <div className="address-field relative">
      <label className={`${className} cursor-text text-(color:--kit-ink-3)`}>
        {value === undefined && icon ? icon : <Icon name="search-01" size={16} />}
        <input
          ref={field}
          type="text"
          role="combobox"
          className="flex-1 min-w-0 h-full p-0 border-0 rounded-none bg-transparent text-ink text-ui leading-ui [font-family:inherit] outline-none placeholder:text-(color:--kit-ink-3)"
          aria-label="Search"
          aria-autocomplete="list"
          aria-controls="quick-open-list"
          aria-expanded={shown.length > 0}
          aria-activedescendant={lit ? `quick-open-${search.pick}` : undefined}
          placeholder="Search apps, files and settings"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          value={value ?? name ?? ""}
          onChange={(e) => {
            setValue(e.target.value);
            search.setPicked(undefined);
          }}
          // The window losing its focus isn't the field losing it: it is still there on coming back.
          onBlur={(e) => document.activeElement !== e.currentTarget && onClose()}
          onKeyDown={(e) => {
            if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
            if (escapes(e)) {
              e.preventDefault();
              onClose(true);
            } else if (e.key === "Enter" && !typed && !lit) {
              e.preventDefault();
              onClose(true);
            } else if (e.key === "ArrowDown" && !lit) {
              e.preventDefault();
              if (shown.length) search.move(0);
            } else search.onKeyDown(e);
          }}
        />
      </label>
      <div
        className="absolute z-20 top-[calc(100%_+_6px)] left-0 right-0 max-h-[min(440px,calc(var(--vv-height,100dvh)_-_72px))] flex flex-col overflow-hidden rounded-[15px] bg-kit-surface shadow-kit-menu text-ink text-ui leading-ui [--find-ink-2:var(--kit-ink-2)] [--find-ink-3:var(--kit-ink-3)] [&_p]:m-0 [-webkit-app-region:no-drag] [transform-origin:50%_0] motion-safe:[transition:opacity_150ms_ease-out,scale_200ms_var(--kit-ease)] starting:opacity-0 starting:[scale:0.98]"
        // A press in the list, its scrollbar included, leaves the caret in the field.
        onMouseDown={(e) => e.preventDefault()}
      >
        {shown.length ? (
          <ul id="quick-open-list" className={`list-none m-0 p-1.5 pt-0.5 overflow-y-auto [overscroll-behavior:contain] [scroll-padding-block:32px_6px] ${row}`} role="listbox" aria-label="Found">
            {shown.map((h, i) => (
              <FoundRow key={h.key} search={search} hit={h} i={i} lit={h === lit} />
            ))}
            <li role="presentation">{notes}</li>
          </ul>
        ) : (
          <div className="py-8 px-4 text-(color:--kit-ink-2) text-center">
            <NothingFound search={search} />
            {notes}
          </div>
        )}
      </div>
    </div>
  );
}
