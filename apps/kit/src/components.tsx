// The kit's pieces, each running from its file in examples/ and shown as that file's own code.
import { ArrowUpRight01Icon, SourceCodeIcon } from "@hugeicons/core-free-icons";
import { cx, Icon, IconButton } from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { Code, CopyButton } from "alto-ui/kit/code";
import { useState, type ComponentType } from "react";
import { PIECES, type Pieces, type Stage } from "./pieces";

const RUN = import.meta.glob<ComponentType>("./examples/*.tsx", { eager: true, import: "default" });
const CODE = import.meta.glob<string>("./examples/*.tsx", { eager: true, import: "default", query: "?raw" });

/** Opens a piece as a file of its own. None where nothing may be opened: in a file somebody only views. */
export type Open = ((piece: string) => void) | undefined;

/** A piece running, with its code under it: a file of its own (file.tsx). */
export function Shown({ file, stage }: { file: string; stage?: Stage }) {
  const [shown, setShown] = useState(true);
  const Example = RUN[`./examples/${file}.tsx`]!;
  const code = CODE[`./examples/${file}.tsx`]!.trimEnd();
  return (
    <div className="shown">
      <div className={cx("stage", stage && `is-${stage}`)}>
        <Example />
      </div>
      <div className="shown-foot">
        <button type="button" className="tb" aria-expanded={shown} onClick={() => setShown(!shown)}>
          <Icon name={SourceCodeIcon} />
          {shown ? "Hide code" : "Show code"}
        </button>
        <CopyButton text={code} label="Copy code" />
      </div>
      {shown && <Code bare code={code} language="tsx" />}
    </div>
  );
}


/**
 * A page's pieces as a grid, each running in a cell under its name. One with a stage of its own size takes a whole row, as
 * code does, which is wide. A cell's buttons show its code in the right panel
 * (`Detail`, which `show` picks the piece of) and open it as a file.
 */
export function Grid({ pieces, open, shown, show }: { pieces: Pieces; open: Open; shown?: string; show: (piece: string) => void }) {
  const { isOpen, toggle } = usePanels();
  const beside = isOpen("right");
  return (
    <div className="grid">
      {pieces.map(([file, name, , stage]) => {
        const Example = RUN[`./examples/${file}.tsx`]!;
        const on = beside && shown === file;
        return (
          <section key={file} id={file} className={cx("cell", (stage || file === "code") && "is-wide")} aria-labelledby={`${file}-name`}>
            <div className="cell-head">
              <h2 id={`${file}-name`}>{name}</h2>
              <div className="cell-end">
                <IconButton
                  icon={SourceCodeIcon}
                  label={on ? "Hide code" : "Show code"}
                  data-open={on || undefined}
                  onClick={() => {
                    show(file);
                    if (on || !beside) toggle("right");
                  }}
                />
                {open && <IconButton icon={ArrowUpRight01Icon} label="Open as a file" onClick={() => open(file)} />}
              </div>
            </div>
            <div className={cx("stage", stage && `is-${stage}`)}>
              <Example />
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** The right panel: when to use the piece that was picked, and its code. */
export function Detail({ piece }: { piece?: string }) {
  const about = PIECES.find(([file]) => file === piece)?.[2];
  if (!about)
    return (
      <div className="alone">
        <p>Press a piece's code button to see its code here.</p>
      </div>
    );
  return (
    <div className="detail">
      <p className="about">{about}</p>
      <Code code={CODE[`./examples/${piece}.tsx`]!.trimEnd()} language="tsx" />
    </div>
  );
}
