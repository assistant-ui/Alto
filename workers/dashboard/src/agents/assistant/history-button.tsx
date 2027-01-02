// History, in the head of the assistant's panel: a menu with a new conversation, and the person's own, in Chat's own two sections, Pinned and Recents.
import { useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { IconButton } from "../../components/button";
import { Icon } from "../../components/icon";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "../../components/menu";
import { Skeleton } from "../../components/skeleton-reveal";
import { UNTITLED, type History } from "./history";
import { Name } from "../../components/file-name";

/** None until the panel's page says it has conversations (history.ts). `onPick`: one was picked, and shows. `onLeave`: Chat's own page opens instead, in a tab. */
export function HistoryButton({ history, onPick, onLeave }: { history: History; onPick: () => void; onLeave: () => void }) {
  const listed = useSyncExternalStore(history.subscribe, history.get);
  const navigate = useNavigate();
  const button = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  if (!listed) return null;
  const { chats, open: shown, earlier } = listed;
  const pinned = chats?.filter((c) => c.pinned) ?? [];
  const go = (id: string | null) => {
    history.go(id);
    onPick();
  };
  return (
    <span ref={button} className="flex-none inline-flex">
      <IconButton icon="history" label="History" tip="History" size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu label="History" anchor={button.current?.querySelector("button")} align="end" width={264} className="max-h-[min(420px,var(--radix-dropdown-menu-content-available-height))]" onClose={() => setOpen(false)}>
          <MenuItem icon="pencil-edit-02" onClick={() => go(null)}>
            New conversation
          </MenuItem>
          {(!chats || chats.length > 0) && <MenuSeparator />}
          {!chats && <Waiting />}
          {chats &&
            [["Pinned", pinned] as const, ["Recents", chats.filter((c) => !c.pinned).sort((a, b) => b.at - a.at)] as const].filter(([, some]) => some.length).map(([name, some]) => (
              <div key={name} role="group" aria-label={name}>
                <MenuLabel>{name}</MenuLabel>
                {some.map((c) => (
                  <MenuItem key={c.id} checked={c.id === shown} end={c.running ? <><span aria-hidden="true">…</span><span className="sr-only">Working</span></> : c.forked && <><Icon name="git-fork" size={14} /><span className="sr-only">Fork</span></>} onClick={() => go(c.id)}>
                    {c.title === UNTITLED ? c.title : <Name>{c.title}</Name>}
                  </MenuItem>
                ))}
              </div>
            ))}
          {earlier && (
            <>
              <MenuSeparator />
              <MenuItem
                icon="history"
                description="In this browser. Opens in a tab."
                onClick={() => {
                  onLeave();
                  navigate("/chat");
                }}
              >
                Alto's earlier chat
              </MenuItem>
            </>
          )}
        </Menu>
      )}
    </span>
  );
}

/** A section and its rows, before they are known. */
const Waiting = () => (
  <div role="status" aria-label="Reading your conversations">
    <div className="flex items-center h-6 px-2">
      <Skeleton width={40} />
    </div>
    {["72%", "44%", "58%"].map((width) => (
      <div key={width} className="flex items-center h-[28.57px] px-2">
        <Skeleton width={width} />
      </div>
    ))}
  </div>
);
