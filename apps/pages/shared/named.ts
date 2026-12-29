// The page's title and its file's name, as they last were together (src/named.ts): what tells the owner's page, on any
// device, which of the two was changed since. The page's file keeps it.
export interface Named {
  name: string;
  title: string;
  /** Names a page was giving the file since: nobody's change of it, whether or not the page heard that it was done. */
  giving?: string[];
}
/** What a page had before it when it says how the two are now. `title`: the one it saw, where it takes the name for a title. */
export interface Seen {
  named?: Named;
  title?: string;
}
/** How many names being given are kept, the last ones. */
export const GIVING = 20;

const said = (n: Named | undefined) => JSON.stringify(n && [n.name, n.title, n.giving]);
export const sameNamed = (a: Named | undefined, b: Named | undefined): boolean => said(a) === said(b);
/** Whether a page that saw `seen` saw the page as it is: one that hasn't heard the last title yet changes nothing. */
export const isSeen = (page: { title: string; named?: Named }, seen: Seen): boolean => sameNamed(page.named, seen.named) && (seen.title === undefined || seen.title === page.title);
