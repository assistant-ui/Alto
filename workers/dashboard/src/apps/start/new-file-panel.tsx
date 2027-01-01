// New, in a panel beside an app's start page, as the kit's Panel shows what is selected: the file as it
// will be, then its name and where it is kept, a row each: the host, where there is a choice of it, and in the cloud a
// folder. With no name and no folder it is what New makes anywhere (newOf), a draft for an app whose files
// start as one.
import { useEffect, useRef, useState } from "react";
import { SettingsRow, SettingsSection } from "alto-ui/kit/settings";
import { Button } from "../../components/button";
import { fieldProblem, invalid, RowChoice, rowField, shake } from "../../components/choice-field";
import { HostIcon } from "../../components/glyph";
import { Icon } from "../../components/icon";
import { MenuItem } from "../../components/menu";
import { PanelCover, panelRows, panelFoot } from "../../shell/panels/page-panels";
import type { InstalledApp } from "../records/model";
import { startsAsDraft } from "../../files/drafts/drafts";
import { keepsFilesOnHosts } from "../../files/create";
import { beginsInPage } from "../../files/drafts/guest-files";
import { isUnread, useAccount } from "../../account/session";
import { DRAFT_LASTS } from "../../lib/guest";
import type { NewFileAt } from "../../files/create";
import { isServerHost } from "../../runtime/live-workers/hosts";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { lastPlace } from "../../files/picker/picker";
import { DEVICE, hostInSentence, hostLabel } from "../../files/location";
import { AppCover, CardPage } from "./cards";

/** Said of a new file while the cloud can't be reached, for an app whose files begin in their page. */
const NOT_YET = "Alto can't reach the cloud right now. The file is saved there once it can. Keep its page open until then.";

/** `hosts`: where it can be kept, the likeliest first; this device alone for an app that keeps none elsewhere. */
export function NewFilePanel({ app, hosts, folders, busy, onMake, onOpen, onClose }: { app: InstalledApp; hosts: string[]; folders: { id: string; path: string }[]; busy: boolean; /** `taken` hears that the name is. */ onMake: (at: NewFileAt, taken: (why: string) => void) => void; /** Opens files that are there already, on a host. */ onOpen?: () => void; onClose: () => void }) {
  const [name, setName] = useState("");
  /** Why the last try made nothing, till something is changed. */
  const [problem, setProblem] = useState("");
  // Not autoFocus: that scrolls the page sideways to the panel, which is still on its way in.
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  const [host, setHost] = useState(() => (app.placement === "server" ? hosts.find(isServerHost) : undefined) ?? hosts[0]!);
  const [picked, setFolder] = useState(() => lastPlace(app.bundleId)?.folder ?? "");
  // The last one may be gone since.
  const folder = folders.find((f) => f.id === picked);
  // Only the cloud and this device name a file as it is made; another host names it after its app.
  const named = host === CLOUD || host === DEVICE;
  // Without an account, what would be this device's is a draft in the cloud for a few apps, once something is on it.
  const account = useAccount();
  const drafts = host === DEVICE && account.status === "signed-out" && beginsInPage(app);
  // The same while Alto can't read who is signed in (begunInstead): it is whoever's that is, once it can.
  const waits = host === DEVICE && isUnread(account) && beginsInPage(app);
  // Nor does one that keeps its files on hosts alone ever have one on this device, whatever can't be reached now.
  const inCloud = drafts || waits || (host === DEVICE && keepsFilesOnHosts(app));
  const unnamed = host === CLOUD && !folder && startsAsDraft(app) ? "Untitled" : app.name;
  return (
    <form
      className="flex-1 min-h-0 flex flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        setProblem("");
        onMake({ host, folder: host === CLOUD ? (folder?.id ?? "") : "", name: named ? name.trim() : "" }, (why) => {
          setProblem(why);
          if (!first.current) return;
          shake(first.current);
          first.current.select();
        });
      }}
    >
      <PanelCover
        cover={
          <AppCover app={app}>
            <span className="absolute inset-0 pt-7 flex justify-center [&>*]:flex-none [&>*]:w-40">
              <CardPage app={app}>{(named && name.trim()) || unnamed}</CardPage>
            </span>
          </AppCover>
        }
        name="New file"
        about={`In ${app.name}`}
        onClose={onClose}
      />
      <div className={panelRows}>
        <SettingsSection>
          {named && (
            <SettingsRow label="Name">
              <span className="grid gap-1.5 w-44">
                <input ref={first} type="text" aria-invalid={problem ? true : undefined} aria-describedby={problem ? "new-file-problem" : undefined} className={`${rowField} ${invalid} w-full placeholder:text-kit-ink-2 pointer-coarse:text-[length:16px]`} placeholder={unnamed} aria-label="Name" maxLength={120} autoComplete="off" spellCheck={false} value={name} onChange={(e) => (setName(e.target.value), setProblem(""))} />
                {problem && <span id="new-file-problem" role="alert" className={fieldProblem}>{problem}</span>}
              </span>
            </SettingsRow>
          )}
          <SettingsRow label="Keep it on" about={drafts ? DRAFT_LASTS : waits ? NOT_YET : app.placement === "server" && !isServerHost(host) ? `${app.name} works best on a server. Agents reach it only while ${host === DEVICE ? "this device" : hostInSentence(host)} is awake.` : undefined}>
            {hosts.length > 1 ? (
              <RowChoice label="Keep it on" media={<HostIcon host={host} size={16} />} text={hostLabel(host)}>
                {hosts.map((h) => (
                  <MenuItem key={h} media={<HostIcon host={h} size={16} />} checked={h === host} onClick={() => (setHost(h), setProblem(""))}>
                    {hostLabel(h)}
                  </MenuItem>
                ))}
              </RowChoice>
            ) : (
              <span className="flex items-center gap-1.5 text-kit-ink-2">
                <HostIcon host={inCloud ? CLOUD : host} size={16} />
                {drafts ? "Alto cloud, as a draft" : hostLabel(inCloud ? CLOUD : host)}
              </span>
            )}
          </SettingsRow>
          {host === CLOUD && folders.length > 0 && (
            <SettingsRow label="Folder">
              <RowChoice label="Folder" media={<Icon name="folder-01" size={16} />} text={folder?.path ?? "Top of your files"}>
                <MenuItem checked={!folder} onClick={() => (setFolder(""), setProblem(""))}>
                  Top of your files
                </MenuItem>
                {folders.map((f) => (
                  <MenuItem key={f.id} checked={f === folder} onClick={() => (setFolder(f.id), setProblem(""))}>
                    {f.path}
                  </MenuItem>
                ))}
              </RowChoice>
            </SettingsRow>
          )}
        </SettingsSection>
        {!named && problem && <p role="alert" className={fieldProblem}>{problem}</p>}
      </div>
      <footer className={panelFoot}>
        {onOpen && <Button outlined disabled={busy} onClick={onOpen}>Open a file…</Button>}
        <Button type="submit" disabled={busy}>Create</Button>
      </footer>
    </form>
  );
}
