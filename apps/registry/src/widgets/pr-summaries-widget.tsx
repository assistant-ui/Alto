// For the PR Summaries app (apps/prsummary). `summaries` are its Saved, newest first.
import { GitPullRequestIcon, LinkSquare02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, type CSSProperties } from "react";
import { useGitHub } from "./github";
import "./widget.css";
import "./pr-summaries-widget.css";

export type Saved = { key: string; ref: string; title: string; url?: string; markdown: string };
type Said = { number: number; title: string; html_url: string; body: string | null; author_association: string; user: { type: string } | null };
/** A description's words: no headings, comments, pictures, boxes to tick or code. */
const plain = (markdown: string) =>
  markdown
    .replace(/<!--[\s\S]*?(-->|$)/g, "")
    .replace(/```[\s\S]*?(```|$)/g, "")
    .replace(/!\[.*?\]\(.*?\)|<[^>]+>/g, "")
    .replace(/^\s*(#+\s.*|[-*] \[.\].*|\|.*|---+)$/gm, "")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/[*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** `repo`: a public one on GitHub, whose newest pull requests are read as their authors wrote them. An app that has its own summaries gives them, and nothing is asked of GitHub. */
export default function PrSummariesWidget({ repo = "vercel/next.js", summaries: own }: { repo?: string; summaries?: Saved[] }) {
  const read = useGitHub(own ? undefined : repo, async (ask) =>
    (await ask<Said[]>("/pulls?state=open&sort=created&direction=desc&per_page=20"))
      // From people who have worked on it before, with something said about it.
      .filter((one) => one.user?.type === "User" && /MEMBER|OWNER|COLLABORATOR|CONTRIBUTOR/.test(one.author_association) && plain(one.body ?? "").length > 60)
      .slice(0, 5)
      .map((one): Saved => ({ key: String(one.number), ref: `${repo.split("/")[1]}#${one.number}`, title: one.title, url: one.html_url, markdown: one.body ?? "" })),
  );
  const summaries = own ?? (read && read !== "failed" ? read : []);
  // How many were put at the back so far.
  const [gone, setGone] = useState(0);
  const many = summaries.length;
  if (!many)
    return (
      <div className="widget pr-summaries-widget">
        <article data-place="0" className={own || read ? "pr-summaries-widget-none" : "pr-summaries-widget-wait"} role="status" aria-label={own || read ? undefined : "Asking GitHub"}>
          {own || Array.isArray(read) ? <p>No summaries yet</p> : read === "failed" ? <p>GitHub didn't answer. Try again in a while.</p> : [0, 1, 2, 3].map((i) => <i key={i} />)}
        </article>
      </div>
    );
  return (
    <div className="widget pr-summaries-widget">
      {summaries.map((one, i) => {
        const place = (((i - gone) % many) + many) % many;
        return (
          <article key={one.key} data-place={Math.min(place, 3)} data-back={(gone > 0 && place === many - 1) || undefined} inert={place > 0} style={{ "--place": Math.min(place, 3), zIndex: many - place } as CSSProperties}>
            <button type="button" aria-label={`${one.title}. Press for the next`} onClick={() => setGone(gone + 1)} />
            <header>
              <i>
                <HugeiconsIcon icon={GitPullRequestIcon} size={22} />
              </i>
              <small>{one.ref}</small>
            </header>
            <h2>{one.title}</h2>
            <p>{plain(one.markdown)}</p>
            {one.url && (
              <a href={one.url} target="_blank" rel="noreferrer" aria-label="Open the pull request" title="Open the pull request">
                <HugeiconsIcon icon={LinkSquare02Icon} size={16} />
              </a>
            )}
          </article>
        );
      })}
    </div>
  );
}
