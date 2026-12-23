// The kit's pieces, each running from its file in examples/ and shown as that file's own code.
import { ArrowUpRight01Icon, SourceCodeIcon } from "@hugeicons/core-free-icons";
import { cx, Icon } from "alto-ui/kit";
import { Code, CopyButton } from "alto-ui/kit/code";
import { useState, type ComponentType } from "react";
import { CHARTS, COMPONENTS, MOTION, type Pieces, type Stage } from "./pieces";

const RUN = import.meta.glob<ComponentType>("./examples/*.tsx", { eager: true, import: "default" });
const CODE = import.meta.glob<string>("./examples/*.tsx", { eager: true, import: "default", query: "?raw" });

/** Opens a piece as a file of its own. None where nothing may be opened: in a file somebody only views. */
export type Open = ((piece: string) => void) | undefined;

/** A piece running, with its code under it. `alone`: in a file of its own, where the code is there from the start. */
export function Shown({ file, stage, alone, open }: { file: string; stage?: Stage; alone?: boolean; open?: Open }) {
  const [shown, setShown] = useState(!!alone);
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
        <span className="shown-end">
          {open && (
            <button type="button" className="tb" aria-describedby={`${file}-name`} onClick={() => open(file)}>
              <Icon name={ArrowUpRight01Icon} />
              Open
            </button>
          )}
          <CopyButton text={code} label="Copy code" />
        </span>
      </div>
      {shown && <Code bare code={code} language="tsx" />}
    </div>
  );
}

const show = (pieces: Pieces, open: Open) =>
  pieces.map(([file, name, about, stage]) => (
    <section key={file} id={file} className="piece" aria-labelledby={`${file}-name`}>
      <h2 id={`${file}-name`}>{name}</h2>
      <p className="about">{about}</p>
      <Shown file={file} stage={stage} open={open} />
    </section>
  ));
export const Components = ({ open }: { open: Open }) => show(COMPONENTS, open);
export const Motion = ({ open }: { open: Open }) => show(MOTION, open);
export const Charts = ({ open }: { open: Open }) => show(CHARTS, open);
