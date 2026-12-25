declare module "virtual:store-apps" {
  /** An app the store lists (./store-apps.ts). */
  const apps: { name: string; /** What it is published as. */ did: string; /** What search matches beside its description, when not its name alone (../former-names.ts). */ finds?: string; /** Its category in the catalog, named in ./AppDetails.tsx. */ category: string; description: string; /** Finishes "Needs …". */ needs?: string; publisher: string; /** alto.apis, when the app is in this repository. */ apis?: string[]; /** Its store icon, as a data: URL. */ icon?: string; /** Not in the store yet: shown, but it can't be added. */ soon?: boolean; /** Listed for the team alone (../team-apps.ts, or not published yet): its row says so. Only in the shell. */ team?: boolean }[];
  export default apps;
}

declare module "virtual:legal" {
  /** The privacy policy and the terms, as HTML (./legal.ts). */
  const legal: Record<"privacy" | "terms", { title: string; html: string }>;
  export default legal;
}
declare module "virtual:docs" {
  /** A page of the docs (./guides.ts). `html` is made from this repository's own Markdown when the page is built. */
  const docs: { slug: string; /** Its section in ./Docs.tsx. */ category: "concepts" | "api" | "examples"; /** An api page's folder or an example's area, as a title. */ group?: string; title: string; summary: string; minutes: number; html: string }[];
  export default docs;
}
/** A stylesheet kept to Explore's page in the shell (./scoped-css.ts). */
declare module "*.css?scoped";
