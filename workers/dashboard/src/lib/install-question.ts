// What appOS asks before it installs from a URL someone else named (an install link, an agent's tool call). The
// question is appOS's own dialog (PermissionPrompts' UrlInstallDialog), and the address shows whole, as text in a box
// of its own, so the URL can't write the question's words or hide its query.

import { promptQueue } from "./prompt-queue";

/** Where an install from a URL may come from: https, or http on this machine. Anything else (data:, blob:, javascript:) isn't asked about. */
export function installSource(url: string): URL | undefined {
  let href: URL;
  try {
    href = new URL(url, location.href);
  } catch {
    return undefined;
  }
  const local = href.hostname === "localhost" || href.hostname === "127.0.0.1" || href.hostname.endsWith(".localhost");
  return href.protocol === "https:" || (href.protocol === "http:" && local) ? href : undefined;
}

export interface UrlInstallPrompt {
  id: number;
  /** Who asked: an install link, or an agent through appOS's tools. */
  asker: "link" | "agent";
  /** The address as given, whole. */
  href: string;
  /** Checked (installSource): the question. Absent: the notice that appOS doesn't install from such an address. */
  url?: URL;
  answer: (install: boolean) => void;
}

const prompts = promptQueue<UrlInstallPrompt>();
export const currentUrlInstallPrompt = prompts.current;
export const onUrlInstallPrompts = prompts.on;
/** The dialog's answer; dismissed is a no. */
export const answerUrlInstallPrompt = prompts.answer;

/** What became of an install from a URL: the person's yes or no, or "refused": no https address, so nobody was asked. */
export type UrlInstallAnswer = "yes" | "no" | "refused";

/**
 * Asks the person whether to install from `url`. An address installSource refuses answers "refused" at once, and the
 * person sees a notice of what was refused and why (so a link or an agent can't fail without a word).
 */
export async function askToInstallFrom(url: string, asker: UrlInstallPrompt["asker"]): Promise<UrlInstallAnswer> {
  const checked = installSource(url);
  if (!checked) {
    void prompts.ask({ asker, href: url });
    return "refused";
  }
  const [install] = await prompts.ask({ asker, href: checked.href, url: checked });
  return install ? "yes" : "no";
}
