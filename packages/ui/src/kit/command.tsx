import { Search01Icon } from "@hugeicons/core-free-icons";
import { Command as Root, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandItemText, CommandList } from "@ui-sdk/react/command";
import { Dialog, DialogBackdrop, DialogClose, DialogContent } from "@ui-sdk/react/dialog";
import { useState, type ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import { keyParts, useMac } from "./overlays/tip";
import "./command.css";

/** `about`: a line on what it does. `action`: what Enter does with it, "Open" without. `preview`: what shows beside the list in place of its icon, name and line. */
export type CommandAction = { value: string; label: string; icon?: AnyIcon; shortcut?: string; end?: string; about?: string; action?: string; preview?: ReactNode; keywords?: string[]; disabled?: boolean; onSelect: () => void };
export type CommandGroups = { label: string; items: CommandAction[] }[];

const Keys = ({ shortcut }: { shortcut: string }) => (
  <span className="command-keys">
    {keyParts(shortcut, useMac()).map((key) => (
      <kbd key={key}>{key}</kbd>
    ))}
  </span>
);

/** What an app can do and where it can go, over the page, found by typing, with the one the arrow keys are on shown beside the list. It closes as one is run. An item's `shortcut` runs it while this is open, so the app hears it at other times. */
export function Command({ open, onOpenChange, label, placeholder = "Search", groups }: { open: boolean; onOpenChange: (open: boolean) => void; label: string; placeholder?: string; groups: CommandGroups }) {
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop className="confirm-scrim is-blurred" />
      <DialogContent className="dialog command-box" aria-label={label}>
        <Found label={label} placeholder={placeholder} groups={groups} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

// Its own component, so what was typed is gone the next time it opens.
function Found({ label, placeholder, groups, close }: { label: string; placeholder: string; groups: CommandGroups; close: () => void }) {
  const items = groups.flatMap((group) => group.items);
  const [query, setQuery] = useState("");
  const [on, setOn] = useState<string | null>(items.find((item) => !item.disabled)?.value ?? null);
  const shown = items.find((item) => item.value === on);
  return (
    <Root className="command-root" value={on} onValueChange={(to) => setOn(to)} query={query} onQueryChange={(to) => setQuery(to)}>
      <div className="command-head">
        <Icon name={Search01Icon} size={16} />
        <CommandInput aria-label={label} placeholder={placeholder} />
        <DialogClose className="command-esc" aria-label="Close">
          esc
        </DialogClose>
      </div>
      <div className="command-body">
        <div className="command-side">
          <CommandEmpty className="command-none">Nothing matches “{query}”</CommandEmpty>
          <CommandList className="command-list">
            {groups.map((group) => (
              <CommandGroup key={group.label}>
                <CommandGroupLabel className="command-label">{group.label}</CommandGroupLabel>
                {group.items.map((item) => (
                  <CommandItem
                    key={item.value}
                    className="mi"
                    value={item.value}
                    label={item.label}
                    keywords={item.keywords}
                    shortcut={item.shortcut}
                    disabled={item.disabled}
                    onSelect={() => {
                      close();
                      item.onSelect();
                    }}
                  >
                    {item.icon && <Icon name={item.icon} size={16} />}
                    <span className="mi-text">
                      <CommandItemText />
                    </span>
                    {item.end && <span className="mi-end">{item.end}</span>}
                    {item.shortcut && <Keys shortcut={item.shortcut} />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </div>
        {/* The list says all of it, so a screen reader doesn't hear it twice. */}
        <div className="command-shown" aria-hidden>
          {shown ? (
            <>
              <div className="command-preview">
                {shown.preview ?? (
                  <>
                    {shown.icon && (
                      <span className="command-tile">
                        <Icon name={shown.icon} size={16} />
                      </span>
                    )}
                    <strong>{shown.label}</strong>
                    {shown.about && <p>{shown.about}</p>}
                    {shown.shortcut && <Keys shortcut={shown.shortcut} />}
                  </>
                )}
              </div>
              <div className="command-foot">
                <kbd>↵</kbd>
                {shown.action ?? "Open"}
              </div>
            </>
          ) : (
            <div className="command-none">Nothing to preview</div>
          )}
        </div>
      </div>
    </Root>
  );
}
