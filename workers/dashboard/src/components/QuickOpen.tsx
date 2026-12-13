// Quick open (⌘K or Ctrl+K, Layout.tsx): any of the user's files, on this device and every host, found by name and
// opened in its app, as Home opens one. Names only (appos-ui/find, as the Files app's search), never what's in a file.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { findByName } from "appos-ui/find";
import { AppIcon } from "./AppIcon";
import { useSheet } from "./HomeSheets";
import { folderNames, hostLabel, loadFileTree, openHomeFile, type HomeFile, type HostFolder } from "../lib/files";
import { openWhenReady } from "../lib/opening";

/** The most it lists: enough to pick from; more of the name finds the rest. */
const SHOWN = 50;

export function QuickOpen({ onClose }: { onClose: () => void }) {
  const sheet = useSheet(onClose);
  const navigate = useNavigate();
  const [tree, setTree] = useState<{ files: HomeFile[]; folders: HostFolder[] } | Error>();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    loadFileTree().then(
      (t) => !stale && setTree(t),
      (e: unknown) => !stale && setTree(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      stale = true;
    };
  }, []);

  const loaded = tree && !(tree instanceof Error) ? tree : undefined;
  // Home's order (the last opened first), best match first once a name is typed.
  const found = loaded ? findByName(loaded.files, query, (f) => f.title) : [];
  const shown = found.slice(0, SHOWN);
  const pick = Math.min(at, Math.max(0, shown.length - 1));
  // Where a file is: its host, then its folders, so two of one name are told apart.
  const place = (f: HomeFile) => [hostLabel(f.host), ...folderNames(loaded?.folders ?? [], f.folder, f.host)].join(" › ");

  const open = (f: HomeFile) => {
    setOpening(f.key);
    setError(undefined);
    openHomeFile(f).then(
      (id) => {
        sheet.ref.current?.close();
        openWhenReady(id, () => navigate(`/apps/${id}`));
      },
      (e: unknown) => {
        setOpening(undefined);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const move = (i: number) => {
    setAt(i);
    document.getElementById(`quick-open-${i}`)?.scrollIntoView({ block: "nearest" });
  };

  return (
    <dialog {...sheet} className="app-info quick-open" aria-label="Open a file">
      <input
        type="text"
        role="combobox"
        aria-label="File name"
        aria-autocomplete="list"
        aria-controls="quick-open-list"
        aria-expanded={shown.length > 0}
        aria-activedescendant={shown.length ? `quick-open-${pick}` : undefined}
        placeholder="Open a file by name"
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          // While an input method (Japanese, Chinese…) is choosing a word, its keys are its own: Enter takes the word.
          // Safari sends that Enter after the word is in, as key code 229.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (shown.length) move(Math.min(shown.length - 1, Math.max(0, pick + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (shown[pick] && !opening) open(shown[pick]);
          }
        }}
      />
      {tree instanceof Error ? (
        <p className="error quick-open-note" role="alert">
          Couldn't list your files: {tree.message}
        </p>
      ) : !loaded ? (
        <p className="quick-open-note">Loading your files…</p>
      ) : !found.length ? (
        <p className="quick-open-note">{query.trim() ? `No files match “${query.trim()}”. Quick open looks at names, not what's in files.` : "No files yet. Open an app to make one."}</p>
      ) : (
        <ul id="quick-open-list" role="listbox" aria-label="Files">
          {shown.map((f, i) => (
            <li
              key={f.key}
              id={`quick-open-${i}`}
              role="option"
              aria-selected={i === pick}
              // Moving the pointer picks, so the row it's on is the one Enter opens; a list scrolled under a still one doesn't.
              onPointerMove={() => i !== pick && setAt(i)}
              onClick={() => !opening && open(f)}
            >
              <AppIcon name={f.app.name} icon={f.app.icon} appKey={f.app.key} />
              <span className="file-row-text">
                <span className="file-row-title">
                  {f.title}
                  {f.app.extension && <span className="quick-open-ext">.{f.app.extension}</span>}
                </span>
                <span className="file-row-meta">{opening === f.key ? "Opening…" : place(f)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {found.length > SHOWN && <p className="quick-open-note">{`${found.length - SHOWN} more. Type more of the name to find them.`}</p>}
      {error && (
        <p className="error quick-open-note" role="alert">
          {error}
        </p>
      )}
    </dialog>
  );
}
