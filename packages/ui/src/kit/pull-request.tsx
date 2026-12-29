import { AlertCircleIcon, ArrowUpRight01Icon, Loading03Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "./icons";
import "./pull-request.css";

const CHECKS = { passed: Tick02Icon, failed: AlertCircleIcon, running: Loading03Icon };

/** A pull request: what happened to it, what it is, and how its `checks` went, in `about`'s words. */
export const PullRequestCard = ({ state, number, title, href, checks, about }: { state: string; number: number; title: string; href: string; checks: keyof typeof CHECKS; about: string }) => (
  <article className="pull-card">
    <header>
      {state}
      <a href={href} target="_blank" rel="noreferrer">
        View PR <Icon name={ArrowUpRight01Icon} size={14} />
      </a>
    </header>
    <h3>
      #{number} · {title}
    </h3>
    <p className={`is-${checks}`}>
      <Icon name={CHECKS[checks]} size={16} />
      {about}
    </p>
  </article>
);
