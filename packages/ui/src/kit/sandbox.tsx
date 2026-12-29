// A sandbox: an app to try, on the colors of its icon, with its code on the other side. After Library's (apps/browse
// sandbox.tsx). An entry of its own, so an app without one doesn't load the highlighter or the resizing.
import { ArrowRight01Icon, Folder01Icon, ReloadIcon } from "@hugeicons/core-free-icons";
import { Tree, TreeGroup, TreeItem, TreeItemIndicator, TreeItemLabel } from "@ui-sdk/react/tree";
import { Fragment, useState, type ReactNode } from "react";
import { Code } from "./code";
import { CopyButton } from "./copy-button";
import { FilesSplit, KindIcon, type FilesAt } from "./code-files";
import { Icon } from "./icons";
import { cx } from "./cx";
import { IconButton } from "./controls/icon-button";
import { ScrollFade } from "./scroll-fade";
import { Segments } from "./controls/selection";

export type SandboxFile = { path: string; text: string };
type Side = "preview" | "code";

/**
 * `children` is what runs: an iframe, or something of the app's own. Reload starts it again, and it runs on while its code
 * is read. It is only as shut in as the app makes it: code that isn't trusted goes in an iframe with a `sandbox` of its
 * own. `files`: its code, to read, by whole paths ("src/app.tsx"). `index.html` is open first, or the first of them. `icon`: the address of
 * the app's icon, whose colors it stands on. `foot`: a line under it, as what becomes of the things done here.
 */
export function Sandbox({ label = "Sandbox", icon, files, foot, className, children }: { label?: string; icon?: string; files: SandboxFile[]; foot?: ReactNode; className?: string; children: ReactNode }) {
  const [side, setSide] = useState<Side>("preview");
  const [runs, setRuns] = useState(0);
  const [reading, setReading] = useState<Reading>({});
  const open = fileOf(files, reading);
  return (
    <section className={cx("sand", className)} aria-label={label}>
      {icon && (
        <div className="sand-ground" aria-hidden>
          {[0, 1, 2].map((i) => (
            <img key={i} src={icon} alt="" draggable={false} />
          ))}
        </div>
      )}
      <div className="sand-bar">
        <Segments label="Show" value={side} options={[{ value: "preview", label: "Preview" }, { value: "code", label: "Code" }]} onChange={setSide} />
        {side === "preview" ? (
          <div className="sand-pill">
            <IconButton icon={ReloadIcon} label="Reload" onClick={() => setRuns(runs + 1)} />
          </div>
        ) : (
          open && (
            <div className="sand-pill">
              <span className="sand-name">{open.path.split("/").at(-1)}</span>
              <CopyButton key={open.path} text={open.text} label="Copy code" />
            </div>
          )
        )}
      </div>
      <div className="sand-box">
        <div className="sand-live" hidden={side !== "preview"}>
          <Fragment key={runs}>{children}</Fragment>
        </div>
        {side === "code" && <CodeOf files={files} at={reading} onAt={setReading} />}
      </div>
      {foot && <p className="sand-foot">{foot}</p>}
    </section>
  );
}

/** What is read of an app's code: the file, the folders that are shut, and the room its files take. */
export type Reading = FilesAt & { path?: string; closed?: string[] };
const fileOf = (files: SandboxFile[], at: Reading) => files.find((f) => f.path === at.path) ?? files.find((f) => f.path === "index.html") ?? files[0];

/** An app's files and the code of the one that is open, all of what they are put in. `named`: over the code is its name, with a button that copies it, where nothing else has them. */
export function CodeOf({ files, at, onAt, named }: { files: SandboxFile[]; at: Reading; onAt: (now: Reading) => void; named?: boolean }) {
  const open = fileOf(files, at);
  return (
    open && (
      <FilesSplit at={at} onAt={(now) => onAt({ ...at, ...now })}>
        <Files files={files} open={open.path} closed={at.closed ?? []} onOpen={(path) => onAt({ ...at, path })} onClosed={(closed) => onAt({ ...at, closed })} />
        <div key={open.path} className="sand-text">
          {named && (
            <div className="code-head">
              <span>{open.path}</span>
              <CopyButton text={open.text} label="Copy code" />
            </div>
          )}
          <Code bare code={open.text} language={open.path.split(".").at(-1)} title={open.path} />
        </div>
      </FilesSplit>
    )
  );
}

/** The files as a tree: in each folder its folders first, then its files, by their names. */
function Files({ files, open, closed, onOpen, onClosed }: { files: SandboxFile[]; open: string; closed: string[]; onOpen: (path: string) => void; onClosed: (closed: string[]) => void }) {
  const folders = [...new Set(files.flatMap(({ path }) => path.split("/").slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join("/")}/`)))];
  return (
    <ScrollFade className="sand-files">
      <Tree className="sand-tree" aria-label="Files" mode="none" current={open} expanded={folders.filter((f) => !closed.includes(f))} onExpandedChange={(now: string[]) => onClosed(folders.filter((f) => !now.includes(f)))} onAction={(id: string) => !id.endsWith("/") && onOpen(id)}>
        <Inside paths={files.map((f) => f.path)} folder="" />
      </Tree>
    </ScrollFade>
  );
}

function Inside({ paths, folder }: { paths: string[]; folder: string }) {
  const here = paths.filter((p) => p.startsWith(folder)).map((p) => p.slice(folder.length));
  const within = [...new Set(here.filter((p) => p.includes("/")).map((p) => p.split("/")[0]!))].sort((a, b) => a.localeCompare(b));
  return (
    <>
      {within.map((name) => (
        <Row key={name} id={`${folder}${name}/`} name={name} icon={<Icon name={Folder01Icon} size={16} />}>
          <Inside paths={paths} folder={`${folder}${name}/`} />
        </Row>
      ))}
      {here
        .filter((p) => !p.includes("/"))
        .sort((a, b) => a.localeCompare(b))
        .map((name) => (
          <Row key={name} id={folder + name} name={name} icon={<KindIcon path={name} />} />
        ))}
    </>
  );
}

function Row({ id, name, icon, children }: { id: string; name: string; icon: ReactNode; children?: ReactNode }) {
  return (
    <TreeItem value={id} label={name}>
      <div className="sand-row">
        <span className="sand-arrow">
          {children && (
            <TreeItemIndicator>
              <Icon name={ArrowRight01Icon} size={14} />
            </TreeItemIndicator>
          )}
        </span>
        {icon}
        <TreeItemLabel className="sand-row-name">{name}</TreeItemLabel>
      </div>
      {children && (
        <TreeGroup className="sand-group">
          <div>{children}</div>
        </TreeGroup>
      )}
    </TreeItem>
  );
}
