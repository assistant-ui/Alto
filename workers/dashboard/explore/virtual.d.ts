declare module "virtual:store-apps" {
  /** An app the App Store lists (./store-apps.ts). */
  const apps: { name: string; /** Its shelf: a key of CATEGORIES in ./Apps.tsx. */ category: string; description: string; /** Finishes "Needs …". */ needs?: string; publisher: string; /** appos.apis, when the app is in this repository. */ apis?: string[]; /** Its store icon, as a data: URL. */ icon?: string; /** Not in the App Store yet: shown, but it can't be added. */ soon?: boolean }[];
  export default apps;
}

declare module "virtual:docs" {
  /** A guide (./guides.ts). `html` is made from this repository's own Markdown when the page is built. */
  const docs: { slug: string; title: string; summary: string; minutes: number; html: string }[];
  export default docs;
}
