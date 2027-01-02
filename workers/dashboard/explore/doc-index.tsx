// The static page and the interactive reader share the same links and artwork.
import type { ReactNode } from "react";
import { docPath, type Doc, type sections as sectionsOf } from "./doc-list.ts";
import { DocStarts } from "./doc-starts.tsx";
import { Icon, Kbd } from "./ds/index.ts";
// Vite must bundle this TSX with the build config. Node loads package imports directly.
import { Icon as KitIcon } from "../../../packages/ui/src/kit/icons.tsx";
import { GithubLogo } from "alto-ui/kit/logos";
import { SOURCE } from "../src/name.ts";

/** Alto's source, over every page of the docs. */
export const Source = () => (
  <a className="ex-source" href={SOURCE} target="_blank" rel="noopener" aria-label="Alto on GitHub">
    <KitIcon name={GithubLogo} size={18} />
    <span>GitHub</span>
  </a>
);

export function Group({ name, items, current }: { name: string; items: Doc[]; current?: Doc }) {
  return (
    <div className="ex-guide-group">
      <h3>{name}</h3>
      <ul>
        {items.map((d) => (
          <li key={d.slug}>
            <a href={docPath(d)} data-doc aria-current={d === current ? "page" : undefined}>
              {d.title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SearchButton({ onClick }: { onClick?: () => void }) {
  return (
    <button className="ex-find-docs" type="button" onClick={onClick} disabled={!onClick} aria-label="Search docs" aria-haspopup="dialog" aria-keyshortcuts="/">
      <Icon name="search-01" size={17} />
      <span>Search docs</span>
      <Kbd>/</Kbd>
    </button>
  );
}

export function DocIndex({ sections, missing, search }: { sections: ReturnType<typeof sectionsOf>; missing?: boolean; search?: ReactNode }) {
  return (
    <div className="ex-explore ex-library">
      <header className="ex-library-head">
        <div>
          <div className="ex-library-title">
            <h1 tabIndex={-1}>Alto docs</h1>
            <a href="/docs/developer-preview" data-doc>
              Developer preview
            </a>
          </div>
          {missing ? (
            <p role="status">We couldn’t find that page. Search the docs or choose a guide below.</p>
          ) : (
            <p>
              New to Alto?{" "}
              <a href="/docs/what-is-alto" data-doc>
                Take a tour
              </a>{" "}
              or{" "}
              <a href="/docs/troubleshooting" data-doc>
                get help
              </a>
              .
            </p>
          )}
        </div>
        <Source />
        {search ?? <SearchButton />}
      </header>
      <nav className="ex-doc-tasks" aria-label="Common questions">
        <a href="/docs/troubleshooting#my-file-is-missing" data-doc>
          <Icon name="folder-open" size={17} />
          Find a lost file
        </a>
        <a href="/docs/devices" data-doc>
          <Icon name="smart-phone-01" size={17} />
          Switch devices
        </a>
        <a href="/docs/sharing#stop-sharing" data-doc>
          <Icon name="link-01" size={17} />
          Stop sharing
        </a>
        <a href="/docs/ai-and-voice#control-spending" data-doc>
          <Icon name="sliders-horizontal" size={17} />
          Limit AI costs
        </a>
      </nav>
      <DocStarts />
      <nav className="ex-jumps" aria-label="Guide sections">
        {sections.map(({ key, title }) => (
          <a key={key} href={`#${key}`}>
            {title}
          </a>
        ))}
      </nav>
      {sections.map(({ key, title, groups }) => (
        <section className="ex-library-section" key={key} aria-labelledby={key}>
          <h2 id={key} tabIndex={-1}>
            {title}
          </h2>
          <div>
            {groups.map(([name, items]) => (
              <Group key={name} name={name} items={items} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
