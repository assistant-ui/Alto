import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { notifications } from "../lib/cloud";
import { useAccounts } from "../lib/accounts";
import { Avatar } from "./Avatar";
import { useMenu } from "./useMenu";

type Notice = Awaited<ReturnType<typeof notifications>>[number];

/**
 * The person's avatar, last in the header: the first signed-in account's face
 * (or a blank one), and a menu with the accounts, Manage accounts and the
 * notifications apps sent.
 */
export function AccountMenu() {
  const { accounts, cloud } = useAccounts();
  const navigate = useNavigate();
  const { open, setOpen, ref, button, close, onKeyDown } = useMenu();
  const first = accounts[0];
  const r = open ? button.current?.getBoundingClientRect() : undefined;

  return (
    <div className="account-menu" ref={ref} onKeyDown={onKeyDown}>
      <button
        ref={button}
        className="account-menu-button"
        aria-label={first ? `Accounts: ${first.label}` : "Accounts: not signed in"}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {first ? <Avatar label={first.label} image={first.image} small /> : <BlankAvatar />}
      </button>
      {open && (
        // Fixed under the button: the header clips its overflow.
        <div
          className="menu account-menu-list"
          role="menu"
          aria-label="Accounts"
          style={{ right: Math.max(12, window.innerWidth - (r?.right ?? window.innerWidth - 12)), top: (r?.bottom ?? 40) + 8 }}
        >
          {accounts.length === 0 ? (
            <p className="account-menu-empty">Not signed in</p>
          ) : (
            <ul className="account-menu-accounts" aria-label="Signed in">
              {accounts.map((a) => (
                <li key={a.host}>
                  <Avatar label={a.label} image={a.image} small />
                  <span>
                    {a.label}
                    <small>{a.email ? `${a.hostLabel} · ${a.email}` : a.hostLabel}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <button
            role="menuitem"
            onClick={() => {
              close(false);
              navigate("/accounts");
            }}
          >
            {accounts.length === 0 ? "Sign in…" : "Manage accounts"}
          </button>
          {cloud.status === "signed-in" && <Notifications />}
        </div>
      )}
    </div>
  );
}

function BlankAvatar() {
  return (
    <span className="avatar avatar-small avatar-blank" aria-hidden>
      <svg viewBox="0 0 16 16" width="14" height="14">
        <circle cx="8" cy="5.5" r="2.75" fill="currentColor" />
        <path d="M2.5 14c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5z" fill="currentColor" />
      </svg>
    </span>
  );
}

/** The cloud's notifications to the person: what apps sent them (appos.notify()). */
function Notifications() {
  const [notes, setNotes] = useState<Notice[] | null>(null);
  useEffect(() => {
    void notifications().then(setNotes, () => setNotes([]));
  }, []);
  return (
    <>
      <hr />
      <div className="account-menu-notes">
        <p className="account-label">Notifications</p>
        {notes === null ? (
          <p className="account-empty">Loading…</p>
        ) : notes.length === 0 ? (
          <p className="account-empty">None yet.</p>
        ) : (
          <ul className="account-notes">
            {notes.slice(0, 8).map((n) => (
              <li key={`${n.at}-${n.title}`}>
                <strong>{n.title}</strong>
                {n.body && <span>{n.body}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
