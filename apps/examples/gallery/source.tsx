// A Code tab: one codebase of the example, its site's or its app's, as a file tree in a narrow column with the open
// file's code beside it, as Bakeoff shows a run's files. Both are Pierre's and as they come: the tree is @pierre/trees,
// the code @pierre/diffs's File (GitHub's light or dark theme, code-theme.ts, by the page's prefers-color-scheme), an image as itself.
// The example's highlighted lines (what its agent changed, or its essential lines: essentials.ts) are highlighted, and
// the tree marks the files that have them. Loaded on the first visit to a Code tab.
import { useCopy } from "alto-ui/use-copy";
import { getFiletypeFromFileName } from "@pierre/diffs";
import { File } from "@pierre/diffs/react";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { useEffect, useMemo, useState } from "react";
import { loadGrammars, PAGE_BACKGROUND, THEMES } from "./code-theme.ts";
import type { Codebase, SourceFile } from "./examples.ts";

// Languages Diffs can't tell from the file name.
const LANGS: Record<string, string> = { webmanifest: "json", gitignore: "text" };

/** The language Diffs highlights a file in. */
const langOf = (path: string) => LANGS[path.slice(path.lastIndexOf(".") + 1)] ?? getFiletypeFromFileName(path);

// What marks a file with highlighted lines, in the tree and the phone's picker.
const MARK = "●";

/**
 * CSS for Diffs' shadow root: each highlighted line looks as Diffs draws a selected line, in its own colors. Its
 * `selectedLines` takes one range, and the user's own selection; an example has several.
 */
function highlightCSS(lines: number[]): string | undefined {
  if (!lines.length) return undefined;
  const any = (attr: string) => `:is(${lines.map((n) => `[${attr}="${n}"]`).join(",")})`;
  const bg = (light: string, dark: string) =>
    `--diffs-computed-selected-line-bg: light-dark(color-mix(in lab, var(--diffs-computed-diff-line-bg) ${light}, var(--diffs-selection-mix-target)), color-mix(in lab, var(--diffs-computed-diff-line-bg) ${dark}, var(--diffs-selection-mix-target)));`;
  return `${any("data-line")} { ${bg("82%", "75%")} }\n${any("data-column-number")} { ${bg("75%", "60%")} color: var(--diffs-selection-number-fg); }`;
}

export default function Source({ slug, codebase, file }: { slug: string; codebase: Codebase; file: SourceFile }) {
  const files = codebase.files;
  const [text, setText] = useState<{ file: SourceFile; contents: string } | { file: SourceFile; error: string }>();
  useEffect(() => {
    let live = true;
    Promise.all([file.load(), file.image ? undefined : loadGrammars([langOf(file.path)])]).then(
      ([contents]) => live && setText({ file, contents }),
      (e: unknown) => live && setText({ file, error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [file]);
  // The file shown until the next one is read and its grammar is in (a moment, from the bundle): never a loader or a blank pane between files.
  const shown = text;
  const showing = shown?.file ?? file;
  const contents = shown && "contents" in shown ? shown.contents : undefined;
  const css = useMemo(
    () => (contents !== undefined && showing.highlight ? highlightCSS(showing.highlight(contents)) : undefined),
    [contents, showing],
  );
  const { said, copy } = useCopy(contents ?? "");
  return (
    <section className="pane source-pane">
      <aside className="files">
        <Files slug={slug} codebase={codebase} current={file} />
      </aside>
      <div className="file">
        <div className="pane-head file-head">
          <span className="path">{file.path}</span>
          {/* On a phone the tree column is hidden; this picks the file instead. */}
          <select
            className="file-picker"
            aria-label="File"
            value={file.path}
            onChange={(e) => (location.hash = `#/${slug}/${e.target.value}`)}
          >
            {files.map((f) => (
              <option key={f.path} value={f.path}>
                {f.highlight ? `${f.path} ${MARK}` : f.path}
              </option>
            ))}
          </select>
          {contents !== undefined && showing === file && !file.image && (
            <button type="button" className="copy-file" onClick={copy} aria-live="polite">{said ?? "Copy"}</button>
          )}
        </div>
        <div key={showing.path} className="code" role="region" aria-label={showing.path} tabIndex={0}>
          {!shown ? null : "error" in shown ? (
            <p className="error pad">{shown.error}</p>
          ) : showing.image ? (
            <img className="image pad" src={shown.contents} alt={showing.path} />
          ) : (
            <File
              file={{ name: showing.path, contents: shown.contents, lang: langOf(showing.path) }}
              options={{ theme: THEMES, disableFileHeader: true, overflow: "wrap", unsafeCSS: `${PAGE_BACKGROUND} ${css ?? ""}` }}
            />
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * One codebase's files as a tree, rooted at its folder, every folder open. Picking a file opens it in the URL, and the
 * URL picks the file.
 */
function Files({ slug, codebase, current }: { slug: string; codebase: Codebase; current: SourceFile }) {
  const prefix = `${codebase.dir}/`;
  const [paths] = useState(() => codebase.files.map((f) => f.path.slice(prefix.length)));
  const own = current.path.slice(prefix.length);
  const [marked] = useState(() => new Set(codebase.files.filter((f) => f.highlight).map((f) => f.path.slice(prefix.length))));
  const { model } = useFileTree({
    paths,
    renderRowDecoration: ({ item }) => (marked.has(item.path) ? { text: MARK, title: "Has highlighted lines" } : null),
    initialExpansion: "open",
    initialSelectedPaths: [own],
    onSelectionChange: (selected) => {
      const path = selected.find((p) => paths.includes(p));
      if (path && location.hash !== `#/${slug}/${prefix}${path}`) location.hash = `#/${slug}/${prefix}${path}`;
    },
  });
  // A file opened by the URL (a README link, the phone's picker, Back) is the one selected.
  useEffect(() => {
    for (const path of model.getSelectedPaths()) if (path !== own) model.getItem(path)?.deselect();
    if (!model.getSelectedPaths().includes(own)) model.getItem(own)?.select();
  }, [model, own]);
  return <FileTree model={model} className="tree" aria-label="Files" />;
}
