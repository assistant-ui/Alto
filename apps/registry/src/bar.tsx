// The bar: the registry by its file's name, a field to find a component, what the page adds at its end, and for a file Share.
import { DropletIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { useEarlierChats } from "alto-ui/alto-eyes";
import { AppName } from "alto-ui/app-name";
import { alto } from "@alto-os/sdk";
import { Bar, cx, Icon, IconButton, Menu, SharePill, TextField } from "alto-ui/kit";
import { ThemeToggle } from "alto-ui/kit/theme";
import { useEffect, useState, type ReactNode } from "react";
import { Mark } from "../../kit/src/mark";
import { setGlass, useGlass } from "./glass";

function GlassToggle() {
  const on = useGlass();
  return <IconButton icon={DropletIcon} label="Liquid glass" on={on} onClick={() => setGlass(!on)} />;
}

/** How everything is drawn: on glass, and light or dark. */
export const Looks = () => (
  <div className="pill looks">
    <GlassToggle />
    <ThemeToggle />
  </div>
);

/** What the person called this registry; nothing until it has a name. */
function useName(file?: string) {
  const [name, setName] = useState<string>();
  useEffect(() => {
    if (!file) return;
    const load = () => void alto.files.list().then((all) => setName(all.find((one) => one.actor === file)?.name), () => {});
    load();
    // It may be renamed in Alto meanwhile.
    addEventListener("focus", load);
    return () => removeEventListener("focus", load);
  }, [file]);
  return name;
}

/** `file`: its LiveWorker's id. */
export function AppBar({ file, query, onQuery, viewOnly, onShare, children }: { file?: string; query?: string; onQuery?: (query: string) => void; viewOnly?: boolean; onShare?: () => void; children?: ReactNode }) {
  const name = useName(file);
  const earlier = useEarlierChats(file, "Registry");
  const mark = (
    <>
      <Mark />
      {name ? <span className="registry-name">{name}</span> : <span className="sr-only"><AppName /></span>}
    </>
  );
  return (
    <Bar
      left={
        <>
          {/* It has a menu only while there are earlier chats to keep. */}
          {earlier ? (
            <Menu
              label={name ?? "Registry"}
              width={200}
              trigger={
                <button type="button" className={cx("pill kit-mark has-menu", name && "is-named")}>
                  {mark}
                  <Icon name="chevron-down" />
                </button>
              }
            >
              {earlier}
            </Menu>
          ) : (
            <span className={cx("pill kit-mark", name && "is-named")}>{mark}</span>
          )}
          {onQuery && (
            <div className="registry-find">
              <TextField label="Search components" placeholder="Search" icon={Search01Icon} clear value={query ?? ""} onChange={(e) => onQuery(e.target.value)} />
            </div>
          )}
        </>
      }
      right={
        <>
          {viewOnly && (
            <p className="pill is-words">
              <span>View only</span>
            </p>
          )}
          {children}
          <Looks />
          {onShare && <SharePill people={[]} onPeople={() => {}} onShare={onShare} />}
        </>
      }
    />
  );
}
