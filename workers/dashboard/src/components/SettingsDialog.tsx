import { useState } from "react";
import { Accounts } from "../pages/Accounts";
import { AiVoiceSection, AppPermissions, ConnectionSections, RolesSection } from "../pages/Settings";
import { useSheet } from "./HomeSheets";

/** The dialog's tabs. OPEN_SETTINGS (src/lib/sandbox.ts) names one in its detail; with none, AI & voice. */
export type SettingsTab = "accounts" | "ai" | "roles" | "connections" | "apps";

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "accounts", label: "Accounts" },
  { id: "ai", label: "AI & voice" },
  { id: "roles", label: "Roles" },
  { id: "connections", label: "Connections" },
  { id: "apps", label: "Permissions" },
];

/**
 * Settings and Accounts in one dialog, from the avatar's menu (and an app's appos.openSettings()): tabs down the side,
 * one short section at a time, over whatever page the person is on. The same sections as the /settings and /accounts
 * pages, which stay for links and a provider's sign-in.
 */
export function SettingsDialog({ tab: first, onClose }: { tab: SettingsTab; onClose: () => void }) {
  const [tab, setTab] = useState<SettingsTab>(first);
  const sheet = useSheet(onClose);
  return (
    <dialog {...sheet} className="settings-dialog" aria-label="Settings">
      <nav className="settings-dialog-nav" aria-label="Settings">
        <h2 className="settings-dialog-title">Settings</h2>
        {TABS.map((t) => (
          <button key={t.id} type="button" className={t.id === tab ? "active" : undefined} aria-current={t.id === tab ? "page" : undefined} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="settings-dialog-body">
        <button type="button" className="ghost settings-dialog-close" aria-label="Close settings" onClick={() => sheet.ref.current?.close()}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        <div className="settings settings-dialog-content">
          {tab === "accounts" && <Accounts embedded />}
          {tab === "ai" && <AiVoiceSection />}
          {tab === "roles" && <RolesSection />}
          {tab === "connections" && <ConnectionSections />}
          {tab === "apps" && <AppPermissions />}
        </div>
      </div>
    </dialog>
  );
}
