// What an app by itself shows of Alto's own: its menu (New, the app's files, the account, Open in Alto) and the questions and dialogs the
// app's frame can bring up, the very ones Alto's window has. Loaded at the first of them (main.tsx Chrome).
import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from "react";
import { Router, type Navigator } from "react-router";
import "../tailwind.css";
import { Menu, MenuItem, MenuLabel, MenuSeparator, loadMenus } from "../components/menu";
import { LazyPart } from "../components/error-boundary";
import { Add01Icon, LinkSquare02Icon, Login03Icon, Logout03Icon, Settings01Icon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { Said } from "../shell/panels/said";
import { AllowSheet, useAllowWanted } from "../runtime/dbat/allow";
import { allowNotNow } from "../runtime/dbat/remote";
import { anyPrompt, onAnyPrompt, refuseAll } from "../runtime/permissions/prompt-kinds";
import { answerPick, currentPick, onPicks } from "../files/picker/picker";
import { loadOwnFiles, startLists, type Own } from "../files/app-scope";
import { openHomeFile } from "../files/opening/open-file";
import { OPEN_SHARE, type ShareAsk } from "../shell/shell-actions";
import { OPEN_SETTINGS, openSettings } from "../shell/settings/open";
import type { SettingsPane } from "../shell/settings/panes";
import { useAccount } from "../account/session";
import { signOutPressed } from "../account/sign-in/sign-out";
import { DEVICE, hostLabel } from "../files/location";
import { failed } from "../shell/panels/say";
import type { MiniApp } from "./apps";
import { newFile, theApp } from "./find";
import { signInHere } from "./kept-page";
import { chromeWanted, onChromeWanted, openHere, takeHeld, wantMenu } from "./wanted";

const FilePicker = lazy(() => import("../files/picker/file-picker").then((m) => ({ default: m.FilePicker })));
const ShareSheet = lazy(() => import("../files/sharing/share-sheet").then((m) => ({ default: m.ShareSheet })));
const PermissionPrompts = lazy(() => import("../runtime/permissions/permission-prompts").then((m) => ({ default: m.PermissionPrompts })));
const AccountsDialog = lazy(() => import("../account/identity/accounts").then((m) => ({ default: m.AccountsDialog })));
const SettingsDialog = lazy(() => import("../shell/settings/settings").then((m) => ({ default: m.SettingsDialog })));

/** Alto's dialogs lead to its pages, which this page has none of: each opens in Alto, in a window of its own. */
const toAlto: Navigator = {
  createHref: (to) => (typeof to === "string" ? to : `${to.pathname ?? "/"}${to.search ?? ""}${to.hash ?? ""}`),
  go: () => {},
  push: (to) => void window.open(toAlto.createHref(to), "_blank", "noopener"),
  replace: (to) => toAlto.push(to),
};

export function Chrome({ app, open }: { app: MiniApp; open?: string }) {
  const { menu } = useSyncExternalStore(onChromeWanted, chromeWanted);
  const prompting = useSyncExternalStore(onAnyPrompt, anyPrompt);
  const picking = useSyncExternalStore(onPicks, () => currentPick()?.id);
  const allowWanted = useAllowWanted();
  const [share, setShare] = useState<ShareAsk>();
  const [settings, setSettings] = useState<{ pane: SettingsPane; setting?: string }>();
  useEffect(() => {
    const onShare = (e: Event) => setShare((e as CustomEvent<ShareAsk>).detail);
    const onSettings = (e: Event) => setSettings((e as CustomEvent<{ pane: SettingsPane; setting?: string }>).detail);
    window.addEventListener(OPEN_SHARE, onShare);
    window.addEventListener(OPEN_SETTINGS, onSettings);
    takeHeld();
    return () => {
      window.removeEventListener(OPEN_SHARE, onShare);
      window.removeEventListener(OPEN_SETTINGS, onSettings);
    };
  }, []);
  return (
    <Router location={location.pathname} navigator={toAlto}>
      <Suspense fallback={null}>
        {menu && <AppMenu app={app} open={open} />}
        <Said overApp />
        <LazyPart name="allow" title="Alto's question" resetOn={allowWanted} onFail={allowNotNow}>
          <AllowSheet />
        </LazyPart>
        {prompting && (
          <LazyPart name="questions" title="Alto's question" onFail={refuseAll}>
            <PermissionPrompts />
          </LazyPart>
        )}
        {picking !== undefined && (
          <LazyPart key={picking} name="picker" title="The file dialog" onFail={() => answerPick(picking, null)}>
            <FilePicker />
          </LazyPart>
        )}
        {settings && !allowWanted && (
          <LazyPart name="settings" title="Settings" onFail={() => setSettings(undefined)}>
            {settings.pane === "accounts" ? <AccountsDialog setting={settings.setting} onClose={() => setSettings(undefined)} /> : <SettingsDialog pane={settings.pane} setting={settings.setting} onPane={(pane) => setSettings({ pane })} onClose={() => setSettings(undefined)} />}
          </LazyPart>
        )}
        {share && (
          <LazyPart key={share.liveWorker} name="share" title="Share" onFail={() => setShare(undefined)}>
            <ShareSheet app={share.app} liveWorker={share.liveWorker} title={share.title} onClose={() => setShare(undefined)} />
          </LazyPart>
        )}
      </Suspense>
    </Router>
  );
}

/** The most files the menu lists; Alto has the rest. */
const FILES = 12;

function AppMenu({ app, open }: { app: MiniApp; open?: string }) {
  const account = useAccount();
  const [ready, setReady] = useState(false);
  const [files, setFiles] = useState<Own[]>();
  const [hosts, setHosts] = useState<{ missing: string[]; loading: string[] }>({ missing: [], loading: [] });
  const [makes, setMakes] = useState(false);
  useEffect(() => {
    let gone = false;
    void loadMenus().then(() => !gone && setReady(true), () => wantMenu(false));
    if (account.status !== "signed-in") return;
    void theApp(app)
      .then(async (installed) => {
        // One that lives in one file has none to make or to choose from.
        if (gone || installed.home) return;
        setMakes(true);
        const show = ({ own, missing, loading }: Awaited<ReturnType<typeof loadOwnFiles>>) => {
          if (gone) return;
          const { recent, all } = startLists(own);
          setFiles([...new Set([...recent, ...all])]);
          setHosts({ missing, loading });
        };
        show(await loadOwnFiles(installed, show));
      })
      .catch(failed);
    return () => void (gone = true);
  }, [app, account.status]);
  if (!ready) return null;
  const several = new Set(files?.map((f) => f.file.host)).size > 1;
  return (
    <Menu label={app.name} anchor={document.getElementById("mini-name")!} sideOffset={4} className="min-w-[248px] max-w-[min(340px,100vw_-_16px)]" onClose={() => wantMenu(false)}>
      {makes && (
        <MenuItem icon={Add01Icon} onClick={() => void newFile(app).then((id) => id && openHere(id), failed)}>
          New
        </MenuItem>
      )}
      {makes && <MenuSeparator />}
      {makes && !files?.length && <MenuLabel>{files && !hosts.loading.length ? "No files yet" : "Looking for your files…"}</MenuLabel>}
      {files?.slice(0, FILES).map((f) => (
        <MenuItem key={f.entry.address} checked={!!open && f.file.liveFile?.id === open} description={several || f.file.host === DEVICE ? hostLabel(f.file.host) : undefined} onClick={() => void openHomeFile(f.file).then(openHere, failed)}>
          {f.entry.name}
        </MenuItem>
      ))}
      {hosts.missing.map((host) => (
        <MenuLabel key={host}>{hostLabel(host)} doesn't answer</MenuLabel>
      ))}
      {makes && <MenuSeparator />}
      <MenuItem icon={LinkSquare02Icon} onClick={() => void window.open(open ? `/apps/${open}` : "/", "_blank", "noopener")}>
        Open in Alto
      </MenuItem>
      {account.status === "signed-in" ? (
        <>
          <MenuItem icon={UserCircleIcon} description={account.user.email ?? undefined} onClick={() => openSettings("accounts")}>
            Accounts and hosts
          </MenuItem>
          <MenuItem icon={Settings01Icon} onClick={() => openSettings()}>
            Settings
          </MenuItem>
          <MenuItem icon={Logout03Icon} onClick={signOutPressed}>
            Sign out
          </MenuItem>
        </>
      ) : (
        <MenuItem icon={Login03Icon} onClick={signInHere}>
          Sign in
        </MenuItem>
      )}
    </Menu>
  );
}
