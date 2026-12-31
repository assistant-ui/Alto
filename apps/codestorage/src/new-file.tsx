import { Button, Input } from "alto-ui";
import { File as FileIcon } from "lucide-react";
import { useRef, useState } from "react";
import { commitFirst, composing } from "alto-ui/keys";
import { cleanPath } from "../shared/git";
import { showMarks } from "alto-ui/hidden-marks";
import { changes, draftSoon, enc, put } from "./changes";
import { baseName, committed, parentDir } from "./committed";
import { Crumbs } from "./crumbs";
import { Editing, Editor } from "./file-view";
import { keepNew, keptNew } from "./kept-edits";
import { go } from "./navigation";
import { fail, say } from "./say";
import { branch, setCreating, setIsFile, setPath } from "./state";
import { Box, Grow, PAGE, TOOLBAR } from "./ui";

export function NewFile({ dir }: { dir: string }) {
  const name = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  // The branch it was opened on, and what was left there before Done or Cancel.
  const [{ on, left }] = useState(() => ({ on: branch, left: keptNew(branch, dir) }));
  /** The name typed so far. */
  const [named, setNamed] = useState(left?.name ?? "");
  const keep = () => {
    setNamed(name.current!.value);
    const file = { name: name.current!.value, text: area.current!.value };
    keepNew(on, dir, file.name || file.text ? file : undefined);
  };
  const create = async (text: string) => {
    // The folder keeps its name, which may be one cleanPath would change (`a\b`).
    const typed = cleanPath(name.current!.value);
    const p = typed && dir ? `${dir}/${typed}` : typed;
    if (!p) {
      name.current!.focus();
      return say("Name the file (no .. or .git in the path).");
    }
    // Anything committed there counts, a folder or a submodule (not shown) as much as a file.
    if ((changes.has(p) && changes.get(p) !== null) || (await committed(parentDir(p))).has(baseName(p))) return say(`${p} is there already.`);
    put(p, enc(text), null);
    draftSoon();
    keepNew(on, dir);
    await go(() => {
      setCreating(undefined);
      setPath(p);
      setIsFile(true);
    });
  };
  return (
    <div className={PAGE}>
      <div className={TOOLBAR}>
        <Crumbs
          p={dir}
          file={false}
          tail={
            <Input
              ref={name}
              autoFocus
              defaultValue={left?.name}
              onInput={keep}
              aria-label="New file name"
              placeholder="Name your file…"
              spellCheck={false}
              className="h-control w-64 font-mono text-meta"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !composing(e) && !commitFirst(e)) {
                  e.preventDefault();
                  area.current?.focus();
                }
              }}
            />
          }
        />
      </div>
      <Box
        label="New file"
        head={
          <>
            <Editing>
              <FileIcon />
              {`New file${dir ? ` in ${showMarks(dir)}/` : ""}`}
            </Editing>
            <Grow />
            <Button variant="ghost" size="sm" onClick={() => (keepNew(on, dir), void go(() => setCreating(undefined)))}>
              Cancel
            </Button>
            <Button size="sm" title="Keep it with your changes (Ctrl/Cmd+S)" onClick={() => void create(area.current?.value ?? "").catch(fail)}>
              Done
            </Button>
          </>
        }
      >
        <Editor ref={area} name={named} autoFocus={false} text={left?.text ?? ""} label="New file contents" placeholder="What goes in it" onInput={keep} onDone={(text) => create(text).catch(fail)} />
      </Box>
    </div>
  );
}
