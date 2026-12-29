// scripts/apps/app-kit.ts: the kit's files an app starts with, /kit.css and /icons.svg, by path.
declare module "virtual:app-kit" {
  const kit: Record<string, string>;
  export default kit;
}
