import "./diff-view.css";

/** What changed in a file: what went on red, what came on green, and up to three lines around it. `from`: the number of the first line of both. `branch` and `project`: where it is. */
export function DiffView({ file, before, after, from = 1, branch, project }: { file: string; before: string; after: string; from?: number; branch?: string; project?: string }) {
  const [was, now] = [before.split("\n"), after.split("\n")];
  let top = 0;
  while (top < Math.min(was.length, now.length) && was[top] === now[top]) top++;
  let foot = 0;
  while (foot < Math.min(was.length, now.length) - top && was.at(-1 - foot) === now.at(-1 - foot)) foot++;
  const cut = was.slice(top, was.length - foot).map((text, i) => ({ text, n: from + top + i, kind: "cut" }));
  const come = now.slice(top, now.length - foot).map((text, i) => ({ text, n: from + top + i, kind: "new" }));
  const start = Math.max(0, top - 3);
  const rows = [
    ...now.slice(start, top).map((text, i) => ({ text, n: from + start + i, kind: "same" })),
    ...cut,
    ...come,
    ...now.slice(now.length - foot).slice(0, 3).map((text, i) => ({ text, n: from + now.length - foot + i, kind: "same" })),
  ];
  return (
    <figure className="diff">
      <figcaption>
        {branch && (
          <p>
            {branch} {project && <span>{project}</span>}
          </p>
        )}
        <p>
          <span className="diff-file">{file}</span>
          <ins aria-label={`${come.length} added`}>+{come.length}</ins>
          <del aria-label={`${cut.length} removed`}>−{cut.length}</del>
        </p>
      </figcaption>
      <div className="diff-lines" tabIndex={0} role="region" aria-label={`Changes in ${file}`}>
        <table>
          <tbody>
            {rows.map(({ text, n, kind }) => (
              <tr key={`${kind}${n}`} className={`is-${kind}`}>
                <td>{n}</td>
                <td>
                  {kind !== "same" && <span className="sr-only">{kind === "cut" ? "Removed: " : "Added: "}</span>}
                  <code>{text || " "}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
