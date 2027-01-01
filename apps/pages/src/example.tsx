// An example on a sandbox page: a component of the page's own files, live, with the code that uses it a tab away. It
// runs once the person presses Run on the page (main.tsx), with the files as they were then; turning back to Preview
// after they changed its code runs it again. One that somebody else, or an agent, adds or changes since waits for a press
// of its own: what ran goes on running until then. It loads as it comes into sight, and is as high as what it draws.
import { PlayIcon } from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { Icon, IconButton } from "alto-ui/kit";
import { CopyButton } from "alto-ui/kit/copy-button";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SandboxFile } from "../../shared/sandbox/files";
import { MAX } from "../shared/doc";
import { CodeField } from "../../shared/sandbox/code-field";
import { examplePage } from "../../shared/sandbox/react";
import { Frame } from "../../shared/sandbox/frame";
import { ViewProblem } from "../../shared/sandbox/view-problem";
import { Tabs } from "./sandbox";
import "./example.css";

/** The page's files as they run, and its examples' texts by their blocks as they were when Run was pressed: a new list of those runs every one again. */
export type Ran = { files: SandboxFile[]; examples: ReadonlyMap<string, string> };

export function Example({ id, text, ran, canEdit, dark, focus, onRun, onWrite, onProblem }: { id: string; text: string; ran: Ran | undefined; canEdit: boolean; dark: boolean; focus: boolean; onRun: () => void; onWrite: (text: string) => boolean; onProblem: (text: string) => void }) {
  // What is shown is this person's own, the moment they type it; what someone else changed meanwhile replaces it.
  const [code, setCode] = useState(text);
  const mine = useRef(text);
  useEffect(() => {
    if (text !== mine.current) (setCode((mine.current = text)), setPressed(false));
  }, [text]);
  /** Whether the person's press covers its text as it is: what they type in one that runs goes on running. One they just made is theirs. */
  const [pressed, setPressed] = useState(focus || ran?.examples.get(id) === text);
  const examples = useRef(ran?.examples);
  if (examples.current !== ran?.examples) {
    examples.current = ran?.examples;
    if (ran) setPressed(ran.examples.get(id) === code);
  }
  const type = (typed: string) => {
    if (typed.length > MAX.text) return onProblem(`An example holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
    const was = mine.current;
    mine.current = typed;
    if (onWrite(typed)) setCode(typed);
    else mine.current = was;
  };

  const [open, setOpen] = useState(focus);
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const look = new IntersectionObserver((told) => told.some((at) => at.isIntersecting) && (setSeen(true), look.disconnect()), { rootMargin: "200px" });
    look.observe(box.current!);
    return () => look.disconnect();
  }, []);
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  const [page, setPage] = useState<{ html: string; ran: Ran; code: string }>();
  useEffect(() => {
    if (!ran || !pressed || !seen || open || (page?.ran === ran && page.code === code)) return;
    let gone = false;
    setProblem(undefined);
    examplePage(ran.files, code).then(
      (html) => !gone && setPage({ html, ran, code }),
      (e: unknown) => {
        if (gone) return;
        setPage(undefined);
        setProblem(errorText(e));
      },
    );
    return () => void (gone = true);
  }, [ran, pressed, seen, open, tries]);
  const failure = ran && pressed && problem;
  const [height, setHeight] = useState(120);
  const tall = useCallback((said: number) => setHeight(Math.min(720, Math.max(88, Math.ceil(said)))), []);

  return (
    <section ref={box} className="example" aria-label="Example" data-view={open ? "code" : "preview"}>
      <div className="example-head">
        <Tabs label="Example" code={open} onCode={setOpen} />
        <div className="example-does">
          {ran && !pressed && page && <IconButton icon={PlayIcon} label="Changed since it ran. Run it" aria-label="Run" onClick={() => (setPressed(true), setOpen(false))} />}
          <CopyButton text={code} label="Copy code" />
        </div>
      </div>
      {/* It stays, hidden, under the code: what runs goes on running. */}
      <div className="example-stage" style={{ height: failure ? "auto" : height }}>
        {failure ? (
          <ViewProblem problem={failure} onRetry={() => setTries((n) => n + 1)} />
        ) : ran && (pressed || page) ? (
          page && <Frame className="example-frame" title="Example" html={page.html} running dark={dark} onHeight={tall} />
        ) : (
          <button type="button" className="outline-btn" onClick={ran ? () => setPressed(true) : onRun}>
            <Icon name={PlayIcon} />
            Run
          </button>
        )}
      </div>
      {open && <CodeField path="example.tsx" text={code} dark={dark} canEdit={canEdit} hint="<Button>Save</Button>" focus={focus} onType={type} />}
    </section>
  );
}
