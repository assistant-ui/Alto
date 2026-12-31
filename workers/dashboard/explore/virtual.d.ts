declare module "virtual:store-apps" {
  /** An app the store lists (./store-apps.ts). */
  const apps: { name: string; /** What it is published as. */ did: string; /** What search matches beside its description, when not its name alone (../former-names.ts). */ finds?: string; /** Its category in the catalog, named in ./app-details.tsx. */ category: string; description: string; /** Finishes "Needs …". */ needs?: string; publisher: string; /** alto.apis, when the app is in this repository. */ apis?: string[]; /** Its store icon, as a data: URL. */ icon?: string; /** Not in the store yet: shown, but it can't be added. */ soon?: boolean; /** Listed for the team alone (../team-apps.ts, or not published yet): its row says so. Only in the shell. */ team?: boolean }[];
  export default apps;
}

declare module "virtual:legal" {
  /** The privacy policy and the terms, as HTML (./legal.ts). */
  const legal: Record<"privacy" | "terms", { title: string; html: string }>;
  export default legal;
}
declare module "virtual:docs" {
  /** Search and navigation metadata for the guides and examples (./guides.ts). */
  const docs: import("./doc-list").Doc[];
  export default docs;
}
declare module "virtual:doc-articles" {
  /** Each chapter contains the HTML for its articles, keyed by slug. */
  const chapters: Record<string, () => Promise<{ default: Record<string, string> }>>;
  export default chapters;
}
/** A stylesheet kept to Explore's page in the shell (./scoped-css.ts). */
declare module "*.css?scoped";
declare module "*.css?scoped=app-info";
declare module "*.css?scoped=welcome-film";
declare module "*.css?scoped=explore-video";
declare module "*.css?scoped=explore-idea";
declare module "*.css?scoped=ex-today";
declare module "*.css?scoped=accounts-dialog";
declare module "*.css?scoped=video-dialog";
declare module "*.css?scoped=quick-open";
