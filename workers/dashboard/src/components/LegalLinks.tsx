/** The privacy policy and the terms (explore/legal.ts): in the account's menu (HeaderMenus.tsx) and Settings' Accounts. */
export const LEGAL = [
  { href: "/privacy", label: "Privacy policy" },
  { href: "/terms", label: "Terms" },
] as const;

/** Each in a tab of its own. */
export const LegalLinks = () =>
  LEGAL.map((l) => (
    <a key={l.href} href={l.href} target="_blank" rel="noopener">
      {l.label}
    </a>
  ));
