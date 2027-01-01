import { Button, cn, confirm, SEGMENT, SEGMENT_ON, SEGMENTS, Textarea } from "alto-ui";
import { Copy, Download, Pencil, Trash2 } from "lucide-react";
import { type ReactNode } from "react";
import { formatSize } from "alto-ui/files";
import { asText, imageType, imageUrl } from "../shared/content";
import { isTarget } from "../shared/git";
import { highlight } from "alto-ui/highlight";
import { beside } from "../shared/versions";
import { Boundary } from "alto-ui/boundary";
import { hasMarks, showMarks } from "alto-ui/hidden-marks";
import { shortcutKey } from "alto-ui/keys";
import { codeKey } from "alto-ui/use-code-text";
import { plural } from "./ui";
import { BranchPicker } from "./branch-picker";
import { baseOf, bytesOf, changes, countEdit, enc, put, stageDelete, stageText, undo } from "./changes";
import { baseName, committed, head, parentDir, statusOf } from "./committed";
import { Crumbs } from "./crumbs";
import { download } from "./import-export";
import { began, type Began, keepEdit, leftEdit, takeOther } from "./kept-edits";
import { LatestLine } from "./latest-line";
import { isMarkdown, Markdown } from "./markdown-view";
import { openPath, shut } from "./navigation";
import { render } from "./render";
import { copy, fail, say } from "./say";
import { branch, canWrite, editing, raw, setEditing, setRaw, setSource, source, type Status } from "./state";
import { BADGE, Box, BOX_BODY, Dot, Empty, Grow, IconButton, Marks, META, NOTE, PAGE, STATUS_BADGE, TOOLBAR } from "./ui";

export const SHOW_MAX = 2 * 1024 * 1024;
const HIGHLIGHT_MAX = 512 * 1024;

export const NotHere = ({ p }: { p: string }) => (
  <Empty>
    <p>{showMarks(`There is no ${p} on ${branch}.`)}</p>
    <Button variant="link" onClick={() => openPath("", false)}>
      Go to the top of the repository
    </Button>
  </Empty>
);

// --- Code: a file

const codeLines = (text: string) => (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");

function CodeBlock({ text: written, html }: { text: string; html?: string }) {
  const text = showMarks(written);
  const lines = codeLines(text);
  return (
    <div className="flex overflow-x-auto font-mono text-meta leading-5">
      <pre aria-hidden className="sticky left-0 shrink-0 bg-background py-3 pr-3 pl-4 text-right text-muted-foreground/70 select-none dark:bg-[color-mix(in_oklch,var(--background),var(--foreground)_2%)]">
        {lines.map((_, i) => i + 1).join("\n")}
      </pre>
      {html !== undefined ? <pre className="flex-1 py-3 pr-4" dangerouslySetInnerHTML={{ __html: `<code>${showMarks(html)}</code>` }} /> : <pre className="flex-1 py-3 pr-4"><code>{text}</code></pre>}
    </div>
  );
}

/** A text box for a file: ⌘S keeps it, Tab and Enter indent as in the other code editors (alto-ui/use-code-text). */
export function Editor({
  name,
  text,
  label,
  placeholder,
  onDone,
  onInput,
  autoFocus = true,
  ref,
}: {
  /** The file's: how it is indented goes by it (codeKey). */
  name: string;
  text: string;
  label: string;
  placeholder?: string;
  onDone: (text: string) => Promise<void>;
  onInput?: (text: string) => void;
  autoFocus?: boolean;
  ref?: React.Ref<HTMLTextAreaElement>;
}) {
  return (
    <Textarea
      ref={ref}
      autoFocus={autoFocus}
      defaultValue={text}
      onInput={onInput && ((e) => onInput(e.currentTarget.value))}
      spellCheck={false}
      aria-label={label}
      placeholder={placeholder}
      className="field-sizing-fixed min-h-[60vh] resize-y rounded-none border-0 px-4 py-3 font-mono text-meta leading-5 focus-visible:ring-0 dark:bg-transparent"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && shortcutKey(e) === "s") {
          e.preventDefault();
          // Held, it is one save: each repeat would read the file again, and give up the save before it.
          if (!e.repeat) void onDone(e.currentTarget.value);
        } else codeKey(e, name);
      }}
    />
  );
}

/** What says that `p`, with `data`, is a symbolic link, if it is one there. */
export const linkNote = (there: Awaited<ReturnType<typeof committed>>, p: string, data: Uint8Array | null | undefined) =>
  data &&
  there.get(baseName(p))?.mode === "120000" && (
    <Marks>{isTarget(data) ? "This is a symbolic link. Its text is the path it goes to." : "This was a symbolic link. Your text isn't a path, so it will be committed as a file."}</Marks>
  );

export async function fileView(p: string): Promise<ReactNode> {
  const at = head;
  // Both read `head` at once: it may be another by the first answer.
  const [st, data, there, base] = await Promise.all([statusOf(p), bytesOf(p), committed(parentDir(p)), baseOf(at, p)]);
  return (
    <div className={PAGE}>
      <div className={TOOLBAR}>
        <BranchPicker />
        <Crumbs p={p} file />
        <IconButton icon={Copy} label="Copy the path" onClick={() => void copy(p, "path")} />
      </div>
      {data !== undefined && st !== "added" && (
        <Box
          head={
            <Boundary of={head} instead={<span className={NOTE}>This couldn't be shown.</span>}>
              <LatestLine target={p} file />
            </Boundary>
          }
        />
      )}
      {await fileBox(at, p, data, base, st, linkNote(there, p, data))}
    </div>
  );
}

export const Editing = ({ children }: { children: ReactNode }) => <span className="flex items-center gap-2 text-muted-foreground [&_svg]:size-4">{children}</span>;

async function fileBox(at: string | undefined, p: string, bytes: Uint8Array | null | undefined, base: Began["base"], st: Status | undefined, link: ReactNode): Promise<ReactNode> {
  if (bytes === null)
    return (
      <Box
        label={showMarks(p)}
        head={
          <>
            <span className={cn(BADGE, STATUS_BADGE.deleted)}>deleted</span>
            <Grow />
            <Button variant="outline" size="sm" onClick={() => void undo(p)}>
              Restore
            </Button>
          </>
        }
      >
        <p className={cn(BOX_BODY, "text-muted-foreground")}>Deleted in your changes. Commit to delete it, or restore it.</p>
      </Box>
    );
  const shown = branch;
  const { left, other } = canWrite ? await leftEdit(shown, p) : {};
  // Keep using the draft's key. The default branch may have no copy of the file the edit began on.
  const on = left?.branch ?? shown;
  const data = bytes ?? (left && on !== shown ? enc(left.was) : undefined);
  if (!data) return <NotHere p={p} />;
  const text = asText(data);
  if (text !== undefined && left && branch === shown) setEditing(true);
  if (text !== undefined && editing) {
    let area: HTMLTextAreaElement | null = null;
    const opened: Began = left ? { was: left.was, base: left.base } : { was: text.replace(/\r\n?/g, "\n"), base };
    const from = () => (area && began.get(area)?.path === p ? began.get(area)! : opened);
    const done = async (value: string) => {
      // Back at the text it began from (a text box reads CRLF as LF): nothing to stage, and a save still finishing
      // stages nothing either, as with Cancel; a draft another window kept meanwhile stands. A later edit came first: it stands.
      if (value === from().was) countEdit();
      else {
        // Theirs from another window or device, come in while this was typed: it stays, beside this one.
        const other = changes.get(p);
        const its = other && new TextDecoder().decode(other).replace(/\r\n?/g, "\n");
        if (other && its !== from().was && its !== value) put(beside(p, "other device", changes), other, null);
        if (!(await stageText(at, p, value, data, from()))) return;
      }
      keepEdit(on, p);
      setEditing(false);
      await shut();
    };
    return (
      <Box
        label={showMarks(p)}
        head={
          <>
            <Editing>
              <Pencil />
              <span>
                Editing <strong className="text-foreground">{showMarks(baseName(p))}</strong>
              </span>
            </Editing>
            <Grow />
            {left && left.was !== text.replace(/\r\n?/g, "\n") && <span className={NOTE}>The file changed since you began this edit.</span>}
            <Button variant="ghost" size="sm" onClick={() => (countEdit(), keepEdit(on, p), setEditing(false), void shut())}>
              Cancel
            </Button>
            <Button size="sm" title="Keep this edit with your changes (Ctrl/Cmd+S)" onClick={() => void done(area?.value ?? text).catch(fail)}>
              Done
            </Button>
          </>
        }
      >
        {link}
        {hasMarks(left?.text ?? text) && <Marks>{"This has hidden characters that change the order it reads in. They can't be shown while you edit it."}</Marks>}
        <Editor
          name={p}
          ref={(e) => {
            area = e;
            if (e && began.get(e)?.path !== p) began.set(e, { path: p, ...opened });
          }}
          text={left?.text ?? text}
          label={showMarks(`Edit ${p}`)}
          onDone={(value) => done(value).catch(fail)}
          onInput={(value) => keepEdit(on, p, { was: from().was, base: from().base, text: value })}
        />
      </Box>
    );
  }
  const show = text !== undefined && data.length <= SHOW_MAX;
  const md = show && isMarkdown(p) && !!text;
  const lines = text ? codeLines(text) : [];
  const loc = lines.filter((l) => l.trim()).length;
  const remove = async () => {
    const seen = changes.get(p);
    // Restore brings back what is committed, not these.
    if (seen !== undefined && !(await confirm({ title: `Delete ${showMarks(baseName(p))}?`, text: "It has changes you haven't committed. Those can't be brought back.", action: "Delete" }))) return;
    if (!(await stageDelete(at, p, seen))) say(`Not deleted: ${baseName(p)} was changed in another window meanwhile.`);
    else if (st === "added") return openPath(parentDir(p), false);
    await render();
  };
  let body: ReactNode;
  if (show && !text) body = <p className={cn(BOX_BODY, "text-muted-foreground")}>This file is empty.</p>;
  else if (md && !source) body = <Markdown text={text!} p={p} />;
  else if (show && raw) body = <pre className="overflow-x-auto px-4 py-3 font-mono text-meta leading-5">{showMarks(text!)}</pre>;
  else if (show) {
    const html = data.length <= HIGHLIGHT_MAX ? await highlight(text!, p).catch(() => undefined) : undefined;
    body = <CodeBlock text={text!} html={html} />;
  } else if (imageType(p)) {
    const url = imageUrl(p, data)!;
    body = (
      <div className="grid place-items-center bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-6">
        <img className="max-h-[70vh] max-w-full" src={url} alt={showMarks(p)} onLoad={() => URL.revokeObjectURL(url)} onError={() => URL.revokeObjectURL(url)} />
      </div>
    );
  } else body = <p className={cn(BOX_BODY, "text-muted-foreground")}>{text === undefined ? "A binary file." : "Too large to show here."}</p>;
  return (
    <Box
      label={showMarks(p)}
      head={
        <>
          {md && (
            <span role="group" aria-label="Show as" className={SEGMENTS}>
              {(
                [
                  ["Preview", false],
                  ["Code", true],
                ] as const
              ).map(([label, on]) => (
                <button key={label} type="button" aria-pressed={source === on} className={cn(SEGMENT, source === on && SEGMENT_ON)} onClick={() => (setSource(on), void render())}>
                  {label}
                </button>
              ))}
            </span>
          )}
          <span className={META}>
            {show && (
              <>
                {`${plural(lines.length, "line")} (${loc.toLocaleString("en")} loc)`}
                <Dot />
              </>
            )}
            {formatSize(data.length)}
          </span>
          {st && <span className={cn(BADGE, STATUS_BADGE[st])}>{st}</span>}
          <Grow />
          <span className="flex items-center gap-0.5">
            {show && (!md || source) && (
              <Button variant="ghost" size="sm" aria-pressed={raw} title="Show it as plain text" className="aria-pressed:bg-muted" onClick={() => (setRaw(!raw), void render())}>
                Raw
              </Button>
            )}
            {show && <IconButton icon={Copy} label="Copy the file" onClick={() => void copy(text!, "file")} />}
            <IconButton icon={Download} label="Download" onClick={() => download(baseName(p), data)} />
            {canWrite && show && <IconButton icon={Pencil} label="Edit this file" onClick={() => (setEditing(true), void render())} />}
            {canWrite && <IconButton icon={Trash2} label="Delete this file" className="hover:text-destructive" onClick={() => void remove().catch(fail)} />}
          </span>
        </>
      }
    >
      {link}
      {text !== undefined && other && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-foreground/[0.06] px-4 py-2">
          <span className={NOTE}>{other === "open" ? "Another window has an unfinished edit of this file." : "There is another unfinished edit of this file."}</span>
          <Button variant="outline" size="sm" onClick={() => void takeOther(on, p).then((took) => (took && setEditing(true), render())).catch(fail)}>
            Open it
          </Button>
        </div>
      )}
      {show && hasMarks(text!) && (!md || source) && <Marks />}
      <Boundary of={body}>{body}</Boundary>
    </Box>
  );
}
