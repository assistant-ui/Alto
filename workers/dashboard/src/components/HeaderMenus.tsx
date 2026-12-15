import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { notifications, signIn, signOut, type CloudNotice } from "../lib/cloud";
import { useAccounts } from "../lib/accounts";
import { appWithBundleId, type InstalledApp } from "../lib/apps";
import { grantsOf, requestPermission } from "../lib/permissions";
import { shownName } from "../lib/shown-name";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { openSettings } from "../lib/sandbox";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { Avatar } from "./Avatar";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./Menu";
import { SHOW_IOS_HINT } from "./PwaPrompts";

/**
 * The person's avatar (the first signed-in account's face, or a blank one) and
 * appOS's menu: Manage accounts (the accounts the shell is signed in to, in Settings), the
 * notifications apps sent, Install appOS (Chromium's install dialog, or the
 * iOS hint), Settings, and Sign in or Sign out of the appOS Cloud (where it has a sign-in).
 */
export function HeaderMenus() {
  const { accounts, cloud } = useAccounts();
  const navigate = useNavigate();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { canInstall } = usePwa();
  const installable = canInstall || (isIosSafari() && !isStandalone());
  const first = accounts[0];

  return (
    <div className="header-menus">
      <button
        ref={button}
        className="header-avatar"
        aria-label={first ? `${PRODUCT_NAME} menu: ${first.label}` : `${PRODUCT_NAME} menu: not signed in`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {first ? (
          <Avatar label={first.label} image={first.image} />
        ) : (
          <span className="avatar avatar-blank" aria-hidden>
            <svg viewBox="0 0 16 16" width="16" height="16">
              <circle cx="8" cy="5.5" r="2.75" fill="currentColor" />
              <path d="M2.5 14c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5z" fill="currentColor" />
            </svg>
          </span>
        )}
      </button>
      {open && (
        <Menu label={PRODUCT_NAME} anchor={button.current} align="end" width={300} className="header-menu" onClose={() => setOpen(false)}>
          <MenuItem
            media={accounts.length > 0 ? (
              <span className="avatar-stack" aria-hidden>
                {accounts.slice(0, 3).map((a) => (
                  <Avatar key={a.host} label={a.label} image={a.image} small />
                ))}
              </span>
            ) : null}
            description={accounts.length === 0 ? "Not signed in" : accounts.length === 1 ? accounts[0].label : `${accounts.length} accounts`}
            onClick={() => openSettings("accounts")}
          >
            Manage accounts
          </MenuItem>
          <MenuSeparator />
          {cloud.status === "signed-in" && (
            <>
              <MenuLabel>Notifications</MenuLabel>
              <Notifications
                open={(path) => {
                  setOpen(false);
                  navigate(path);
                }}
                close={() => setOpen(false)}
              />
              <MenuSeparator />
            </>
          )}
          {installable && (
            <MenuItem onClick={() => (canInstall ? void promptInstall() : void window.dispatchEvent(new Event(SHOW_IOS_HINT)))}>
              Install {PRODUCT_NAME}
            </MenuItem>
          )}
          <MenuItem onClick={() => openSettings()}>Settings</MenuItem>
          <MenuItem onClick={() => location.assign("/")}>About {PRODUCT_NAME}</MenuItem>
          {cloud.status === "signed-out" && <MenuItem onClick={() => void signIn()}>Sign in</MenuItem>}
          {cloud.status === "signed-in" && <MenuItem onClick={() => void signOut()}>Sign out</MenuItem>}
          <MenuSeparator />
          <MenuLabel>{PRODUCT_NAME} {PRODUCT_VERSION}</MenuLabel>
        </Menu>
      )}
    </div>
  );
}

/**
 * The cloud's notifications to the person: what apps sent them (appos.notify()), and appOS's own, each under the name
 * of the app it is from. One with a path (a file filling up, an app's notice) opens it when tapped. An app that lists
 * "notifications" in appos.apis and was never asked is asked from its newest notice here (src/lib/push.ts).
 */
function Notifications({ open, close }: { open: (path: string) => void; close: () => void }) {
  const [notes, setNotes] = useState<(CloudNotice & { appName?: string; ask?: InstalledApp })[] | null>(null);
  useEffect(() => {
    void notifications()
      .then(async (list) => {
        const asked = new Set<string>();
        const out = [];
        for (const n of list.slice(0, 8)) {
          const app = await appWithBundleId(n.app).catch(() => undefined);
          const ask = app?.apis?.includes("notifications") && !asked.has(n.app) && !(await grantsOf(n.app).catch(() => ({}) as Record<string, string>))["notifications"] ? app : undefined;
          asked.add(n.app);
          out.push({ ...n, appName: app?.name, ...(ask ? { ask } : {}) });
        }
        return out;
      })
      .then(setNotes, () => setNotes([]));
  }, []);
  return (
    <div className="header-menu-notes">
      {notes === null ? (
        <p className="account-empty">Loading…</p>
      ) : notes.length === 0 ? (
        <p className="account-empty">None yet.</p>
      ) : (
        <ul className="account-notes">
          {notes.map((n) => {
            const text = (
              <>
                {n.appName && <span>{shownName(n.appName)}</span>}
                <strong>{n.title}</strong>
                {n.body && <span>{n.body}</span>}
              </>
            );
            return (
              <li key={`${n.at}-${n.title}`}>
                {n.path ? (
                  <button type="button" className="account-note-open" onClick={() => open(n.path!)}>
                    {text}
                  </button>
                ) : (
                  text
                )}
                {n.ask && (
                  <button
                    type="button"
                    className="account-note-allow"
                    onClick={() => {
                      close();
                      void requestPermission(n.ask!, "notifications");
                    }}
                  >
                    Allow notifications from {shownName(n.ask.name)}…
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
