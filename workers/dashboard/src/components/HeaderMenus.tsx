import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { notifications, signIn, signOut, type CloudNotice } from "../lib/cloud";
import { useAccounts } from "../lib/accounts";
import { appWithBundleId } from "../lib/apps";
import { shownName } from "../lib/shown-name";
import { openWhenReady } from "../lib/opening";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { openRemoteApp } from "../lib/remote-apps";
import { openSettings } from "../lib/sandbox";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { Avatar } from "./Avatar";
import { OpenUrlSheet } from "./HomeSheets";
import { Menu } from "./Menu";
import { SHOW_IOS_HINT } from "./PwaPrompts";

/** Last in the header, across from appOS's tab: New, and the person's avatar with its menu. */
export function HeaderMenus() {
  return (
    <div className="header-menus">
      <NewMenu />
      <AccountMenu />
    </div>
  );
}

/** New: Dev (the person's own apps, and new ones) and Open by URL (an app from its address). */
function NewMenu() {
  const navigate = useNavigate();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [openUrl, setOpenUrl] = useState(false);
  const go = (id: string) => openWhenReady(id, () => navigate(`/apps/${id}`));

  return (
    <div>
      <button
        ref={button}
        className="ghost header-new"
        aria-label="New"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d="M6 1.5v9M1.5 6h9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <span>New</span>
      </button>
      {open && (
        <Menu
          label="New"
          anchor={button.current}
          align="end"
          className="header-menu"
          onClose={() => setOpen(false)}
          items={[
            { label: "Dev", run: () => navigate("/dev") },
            { label: "Open by URL…", run: () => setOpenUrl(true) },
          ]}
        />
      )}
      {openUrl && <OpenUrlSheet onClose={() => setOpenUrl(false)} onOpen={async (url) => go((await openRemoteApp(url)).id)} />}
    </div>
  );
}

/**
 * The person's avatar (the first signed-in account's face, or a blank one) and
 * appOS's menu: Manage accounts (the accounts the shell is signed in to, in Settings), the
 * notifications apps sent, Install appOS (Chromium's install dialog, or the
 * iOS hint), Settings, and Sign in or Sign out of the appOS Cloud (where it has a sign-in).
 */
function AccountMenu() {
  const { accounts, cloud } = useAccounts();
  const navigate = useNavigate();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { canInstall } = usePwa();
  const installable = canInstall || (isIosSafari() && !isStandalone());
  const first = accounts[0];

  return (
    <div>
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
        <Menu
          label={PRODUCT_NAME}
          anchor={button.current}
          align="end"
          className="header-menu account-menu"
          onClose={() => setOpen(false)}
          items={[
            {
              key: "accounts",
              label: (
                <>
                  {accounts.length > 0 && (
                    <span className="avatar-stack" aria-hidden>
                      {accounts.slice(0, 3).map((a) => (
                        <Avatar key={a.host} label={a.label} image={a.image} small />
                      ))}
                    </span>
                  )}
                  <span className="header-menu-accounts">
                    Manage accounts
                    <small>
                      {accounts.length === 0 ? "Not signed in" : accounts.length === 1 ? accounts[0].label : `${accounts.length} accounts`}
                    </small>
                  </span>
                </>
              ),
              run: () => openSettings("accounts"),
            },
            ...(cloud.status === "signed-in"
              ? [
                  {
                    key: "notes",
                    node: (
                      <Notifications
                        open={(path) => {
                          setOpen(false);
                          navigate(path);
                        }}
                      />
                    ),
                  },
                ]
              : []),
            ...(installable
              ? [
                  {
                    label: `Install ${PRODUCT_NAME}`,
                    run: () => (canInstall ? void promptInstall() : void window.dispatchEvent(new Event(SHOW_IOS_HINT))),
                  },
                ]
              : []),
            { label: "Settings", run: () => openSettings() },
            ...(cloud.status === "signed-out" ? [{ label: "Sign in", run: () => void signIn() }] : []),
            ...(cloud.status === "signed-in" ? [{ label: "Sign out", run: () => void signOut() }] : []),
            {
              key: "version",
              node: (
                <p className="header-menu-version">
                  {PRODUCT_NAME} {PRODUCT_VERSION}
                </p>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}

/**
 * The cloud's notifications to the person: what apps sent them (appos.notify()), and appOS's own, each under the name
 * of the app it is from. One with a file's address (a file filling up) opens that file when tapped.
 */
function Notifications({ open }: { open: (path: string) => void }) {
  const [notes, setNotes] = useState<(CloudNotice & { appName?: string })[] | null>(null);
  useEffect(() => {
    void notifications()
      .then((list) => Promise.all(list.slice(0, 8).map(async (n) => ({ ...n, appName: (await appWithBundleId(n.app).catch(() => undefined))?.name }))))
      .then(setNotes, () => setNotes([]));
  }, []);
  return (
    <div className="header-menu-notes">
      <p className="account-label">Notifications</p>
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
              </li>
            );
          })}
        </ul>
      )}
      <hr />
    </div>
  );
}
