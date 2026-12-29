// A start page or the new tab's page becoming what was picked on it (start-pane.tsx, new-tab-pane.tsx): the same tab, in its
// place in the strip, and a step of its own in the history, so Back is the page again and Forward what was picked.
import type { NavigateFunction } from "react-router";
import { tabAt } from "../../shell/tabs/navigation/addresses";
import { appUrl } from "../../shell/tabs/navigation/location";
import { type OpenAt, markOpenStart } from "../../lib/opening";
import { getTabs, isHeld, replaceTab } from "../../shell/tabs/tabs";
import { renameScreen } from "../../shell/windows/windows";

/** What the two steps say of each other, in their state: the page's, the tab it became; that tab's, the page it was; and both, whether the tab was open already (`own`). They name tabs, not steps: every new tab has the one id. */
type Step = { became?: string; own?: boolean; was?: string } | null;

/**
 * Tab `from` becomes tab `at`: its place in the strip, the side window, the URL. `skip`: the page opened it by itself,
 * the person saw nothing of it, so Back goes past it, to the page that became it, if one did. `at` may name a page of its app, as openAt has it.
 */
export function become(from: string, at: string | OpenAt, navigate: NavigateFunction, skip = false): void {
  const { id: to, path } = typeof at === "string" ? { id: at, path: undefined } : at;
  const url = path === undefined ? `/apps/${to}` : appUrl(to, path);
  // One that had a tab of its own keeps it: Back opens the page beside it, and Forward closes the page again.
  const own = getTabs().includes(to);
  markOpenStart();
  renameScreen(from, to);
  replaceTab(from, to);
  if (tabAt(window.location.pathname)?.id !== from) return;
  const kept = window.history.state as { usr?: Step } | null;
  if (skip) return void navigate(url, { replace: true, state: { was: kept?.usr?.was, own } });
  // No render: React Router reads it on Back.
  window.history.replaceState({ ...kept, usr: { ...kept?.usr, became: to, own } }, "");
  navigate(url, { state: { was: from, own } });
}

/** The tab the history was at before, what its step says, and which step it is, as React Router counts them. */
let last: ({ id: string; at: number } & Step) | undefined;

/** The page Back opened beside the tab it became, until Forward. */
let beside: string | undefined;

/** Back or Forward came to tab `id`, closed since: it takes the place of the tab it became, or was. One with work still in flight stays open beside it. */
export function stepTo(id: string, state: unknown): void {
  const from = last;
  const step = (state as Step) ?? {};
  const at = (window.history.state as { idx?: number } | null)?.idx ?? NaN;
  last = { id, at, ...step };
  const { was } = step;
  // What the page became may have become another by itself since (`skip`): the step after this one says it was this page.
  const { id: became, own } = step.became && from?.was === id && from.at === at + 1 ? from : { id: step.became, own: step.own };
  const tabs = getTabs();
  if (became && tabs.includes(became) && !tabs.includes(id)) {
    if (own || isHeld(became)) beside = id;
    else replaceTab(became, id);
  } else if (was && tabs.includes(was) && (!tabs.includes(id) || beside === was)) replaceTab(was, id);
}
