declare module "virtual:store-apps" {
  /** An app the App Store lists (./store-apps.ts). */
  const apps: { name: string; description: string; /** Finishes "Needs …". */ needs?: string; publisher: string; /** appos.apis, when the app is in this repository. */ apis?: string[] }[];
  export default apps;
}
