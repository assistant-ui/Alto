// The agents pinned to the top bar: the person's agent sessions they pinned (from the session's page in Agents, or
// here), each a button in one of the header's bars, after the tabs, in the order they were pinned. In an app whose file
// is in the Alto cloud, a tap opens that file in the agent's session and its agent hears it (file-agents.ts
// addToSession, as the tab menu's Add agent does): the agent is told the file opened (session.file.opened, who opened it)
// and plays along. Where the file started that session, the tap opens the pin's menu first, which says what its app
// reads again. A pin already in the app shown is pressed, and a tap on it opens its menu. Anywhere else a tap
// shows the session in Agents. A right-click, or a touch held on it, opens its menu: Show in Agents, Remove from the
// app shown, Unpin.
import { useRef, useState, type MouseEvent } from "react";
import { useLocation } from "react-router";
import { AgentDots } from "./agent-dots";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu";
import { showAgent } from "../../shell/tabs/tab-menu";
import { barButton, barWords, headerBar } from "../../components/looks";
import { useAccount } from "../../account/session";
import { activeAppId } from "../../shell/tabs/navigation/addresses";
import { useTabInfo } from "../../shell/tabs/tabs";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { readsAgain } from "./agent-start";
import { addToSession, inCloud, pin, removeFromSession, usePinnedAgents, useTabFile, type PinnedAgent, type TabFile } from "./file-agents";
import { PinItem } from "../../components/pin-button";
import { Name } from "../../components/file-name";

/** What went wrong, said once the menu is gone (as the tab's menu says it). */
const run = (work: Promise<unknown>, what: string) => work.catch((e: unknown) => window.alert(`${what}: ${e instanceof Error ? e.message : String(e)}`));

/** How long a touch is held on a pin before its menu opens. */
const HOLD_MS = 500;

export function PinnedAgents() {
  const signedIn = useAccount().status === "signed-in";
  const active = activeAppId(useLocation().pathname);
  const file = useTabFile(active ?? "");
  const shown = active && inCloud(file) ? file : null;
  const app = useTabInfo(active ?? "")?.name ?? "this app";
  const pins = usePinnedAgents(signedIn, shown);
  if (!pins.length) return null;
  return (
    <div className={`${headerBar} pinned-agents [&.pinned-agents]:flex-[0_1_auto] min-w-0`} role="toolbar" aria-label="Pinned agents">
      {pins.map((p) => (
        <Pin key={p.session.id} pin={p} file={shown} app={app} />
      ))}
    </div>
  );
}

function Pin({ pin: { session, here }, file, app }: { pin: PinnedAgent; file: TabFile | null; app: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  /** A touch held on it: its timer, and whether it opened the menu (then the touch's click does nothing more). */
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; opened?: boolean }>({});
  const where = session.problem ?? (session.provider && session.host ? `${session.provider} on ${session.host}` : "");
  const openMenu = (e: MouseEvent<HTMLElement> | { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 6 });
  };
  const again = file && !here ? readsAgain(session, shownName(file.app.name, file.app.bundleId)) : undefined;
  const add = (to: TabFile) => {
    setBusy(true);
    void run(addToSession(to, session.id, again), `Couldn't add ${session.name} to ${app}`).finally(() => setBusy(false));
  };
  const tap = (e: MouseEvent<HTMLButtonElement>) => {
    if (hold.current.opened) return void (hold.current.opened = false);
    if (busy) return;
    // The app shown has a file the agent can have: it opens in the session, and the agent hears it.
    if (file && !here && !again) return add(file);
    if (file) return openMenu(e);
    showAgent(session.id);
  };
  const label = file ? (here ? `${session.name}, in ${app}` : `${session.name}: add to ${app}`) : `${session.name}: show in Agents`;
  return (
    <>
      <button
        type="button"
        className={`${barButton} pinned-agent max-w-40 min-w-0 aria-pressed:bg-kit-tint aria-pressed:text-kit-on-tint [&[aria-pressed='true']_.agent-mark>span]:bg-current aria-busy:opacity-60`}
        aria-label={label}
        title={where ? `${label} (${where})` : label}
        aria-pressed={file ? here : undefined}
        aria-busy={busy || undefined}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={tap}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(e);
        }}
        onPointerDown={(e) => {
          if (e.pointerType !== "touch") return;
          const target = e.currentTarget;
          hold.current = {
            timer: setTimeout(() => {
              hold.current.opened = true;
              openMenu({ currentTarget: target });
            }, HOLD_MS),
          };
        }}
        onPointerUp={() => clearTimeout(hold.current.timer)}
        onPointerCancel={() => clearTimeout(hold.current.timer)}
        onPointerLeave={() => clearTimeout(hold.current.timer)}
      >
        <AgentDots />
        <span className={barWords}><Name>{session.name}</Name></span>
      </button>
      {menu && (
        <Menu label={session.name} x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}>
          <MenuItem media={<AgentDots />} description={where || undefined} whole={!!session.problem} onClick={() => showAgent(session.id)}>
            Show {session.name}
          </MenuItem>
          {file && again && (
            <MenuItem icon="add-01" description={again} whole onClick={() => add(file)}>
              Add to {app}
            </MenuItem>
          )}
          {file && here && (
            <MenuItem icon="remove-circle" onClick={() => void run(removeFromSession(file, session.id), `Couldn't remove ${session.name} from ${app}`)}>
              Remove from {app}
            </MenuItem>
          )}
          <MenuSeparator />
          <PinItem pinned onChange={() => (setMenu(null), void run(pin(session.id, false), `Couldn't unpin ${session.name}`))} />
        </Menu>
      )}
    </>
  );
}
