// A skill of the assistant's (lib/dev-skills.ts) as it reads: Library shows one in a dialog (pages/Library.tsx).
import { createElement, useEffect, useState, type ReactNode } from "react";
import type { Skill } from "../lib/dev-skills";

/** A skill's text in parts: a heading, a paragraph, a list, a table, a picture (a line that is one SVG) or fenced code. */
type SkillPart =
  | { kind: "heading" | "text" | "image"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "code"; lang: string; text: string };

function skillParts(body: string): SkillPart[] {
  const parts: SkillPart[] = [];
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const last = parts[parts.length - 1];
    const item = /^(?:(-)|\d+\.) (?:\[ \] )?(.*)$/.exec(line);
    if (line.startsWith("```")) {
      const end = lines.indexOf("```", i + 1);
      parts.push({ kind: "code", lang: line.slice(3).trim(), text: lines.slice(i + 1, end < 0 ? undefined : end).join("\n") });
      i = end < 0 ? lines.length : end;
    } else if (line.startsWith("## ")) parts.push({ kind: "heading", text: line.slice(3) });
    else if (item) {
      const ordered = !item[1];
      if (last?.kind === "list" && last.ordered === ordered) last.items.push(item[2]);
      else parts.push({ kind: "list", ordered, items: [item[2]] });
    } else if (line.startsWith("|")) {
      // The rule under a table's head (|---|---|) is not a row.
      if (/^[|\s:-]+$/.test(line)) continue;
      const cells = line.slice(1, line.endsWith("|") ? -1 : undefined).split("|").map((c) => c.trim());
      if (last?.kind === "table") last.rows.push(cells);
      else parts.push({ kind: "table", rows: [cells] });
    } else if (line.startsWith("<svg")) parts.push({ kind: "image", text: line });
    else if (line.trim()) parts.push({ kind: "text", text: line });
  }
  return parts;
}

/** A line's words, with what it marks: **strong** and `code`. */
function words(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((t, i) =>
    t.startsWith("**") ? <strong key={i}>{t.slice(2, -2)}</strong> : t.startsWith("`") && t.length > 1 ? <code key={i}>{t.slice(1, -1)}</code> : t,
  );
}

/** Code in the editor's colours (lib/highlight.ts), once its grammar is in; plain until then, and for a kind with none. */
function SkillCode({ lang, text }: { lang: string; text: string }) {
  const [html, setHtml] = useState<string>();
  useEffect(() => {
    let stale = false;
    void import("../lib/highlight").then((m) => m.highlighterFor(`a.${lang}`)).then((paint) => !stale && paint && setHtml(paint(text)), () => {});
    return () => {
      stale = true;
    };
  }, [lang, text]);
  return html === undefined ? <pre tabIndex={0}>{text}</pre> : <pre tabIndex={0} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** A skill as it reads, in the shell's type: headings, paragraphs, lists and tables, code in colour, and an SVG as the picture over its code. */
export function SkillBody({ skill }: { skill: Skill }) {
  return (
    <div className="dev-skill flex-1 min-h-0 overflow-auto p-4 text-body leading-body text-ink [&_p]:mt-0 [&_p]:mx-0 [&_p]:mb-3 [&_ul]:mt-0 [&_ul]:mx-0 [&_ul]:mb-3 [&_ol]:mt-0 [&_ol]:mx-0 [&_ol]:mb-3 [&_figure]:mt-0 [&_figure]:mx-0 [&_figure]:mb-3 [&>pre]:mt-0 [&>pre]:mx-0 [&>pre]:mb-3 [&_h3]:mt-5 [&_h3]:mx-0 [&_h3]:mb-2 [&_h3]:text-heading [&_h3]:leading-heading [&_h3]:font-medium [&_figure]:flex [&_figure]:flex-col [&_figure]:items-start [&_figure]:gap-2 [&_figure_pre]:self-stretch [&_figure_pre]:m-0 [&_:is(ul,_ol)]:pl-5 [&_strong]:font-medium [&_:is(p,_li,_td,_th)_code]:py-px [&_:is(p,_li,_td,_th)_code]:px-1 [&_:is(p,_li,_td,_th)_code]:rounded-xs [&_:is(p,_li,_td,_th)_code]:bg-muted [&_:is(p,_li,_td,_th)_code]:not-italic [&_:is(p,_li,_td,_th)_code]:font-normal [&_:is(p,_li,_td,_th)_code]:text-caption [&_:is(p,_li,_td,_th)_code]:leading-caption [&_:is(p,_li,_td,_th)_code]:font-mono [&_table]:w-full [&_table]:border-collapse [&_table]:text-ui [&_table]:leading-ui [&&_:is(th,_td)]:py-1.5 [&&_:is(th,_td)]:pr-3 [&&_:is(th,_td)]:pl-0 [&_:is(th,_td)]:border-b [&_:is(th,_td)]:border-b-line [&_:is(th,_td)]:text-left [&_:is(th,_td)]:align-top [&_:is(th,_td)]:whitespace-nowrap [&_th]:text-muted-foreground [&_th]:font-normal [&_li+li]:mt-1.5 [&_pre]:max-h-80 [&_pre]:p-3 [&_pre]:overflow-auto [&_pre]:border [&_pre]:border-line [&_pre]:rounded-md [&_pre]:not-italic [&_pre]:font-normal [&_pre]:text-caption [&_pre]:leading-ui [&_pre]:font-mono [&_pre]:whitespace-pre [&_figure_pre]:whitespace-pre-wrap [&_figure_pre]:wrap-anywhere [&_pre:focus-visible]:[outline:2px_solid_var(--ring)] [&_pre:focus-visible]:-outline-offset-2">
      <p className="dev-skill-lede [.dev-skill_&]:mb-4 [.dev-skill_&]:text-muted-foreground">{skill.description}</p>
      {skillParts(skill.body).map((part, i) =>
        part.kind === "heading" ? (
          <h3 key={i}>{part.text}</h3>
        ) : part.kind === "text" ? (
          <p key={i}>{words(part.text)}</p>
        ) : part.kind === "list" ? (
          createElement(part.ordered ? "ol" : "ul", { key: i }, part.items.map((item) => <li key={item}>{words(item)}</li>))
        ) : part.kind === "table" ? (
          // A table scrolls sideways in a narrow panel.
          <div key={i} className="dev-skill-table mt-0 mx-0 mb-3 overflow-x-auto">
            <table>
              <thead>
                <tr>
                  {part.rows[0].map((cell) => (
                    <th key={cell}>{words(cell)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {part.rows.slice(1).map((row) => (
                  <tr key={row[0]}>
                    {row.map((cell, n) => (
                      <td key={n}>{words(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : part.kind === "code" ? (
          <SkillCode key={i} lang={part.lang} text={part.text} />
        ) : (
          <figure key={i}>
            <img src={`data:image/svg+xml,${encodeURIComponent(part.text)}`} alt="" width={64} height={64} />
            <SkillCode lang="svg" text={part.text} />
          </figure>
        ),
      )}
    </div>
  );
}
