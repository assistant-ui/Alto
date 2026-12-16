/** vite.config.ts's kitCli: the kit's CLI and every file it imports, by path ("./packages/…"), each as its text. */
declare module "virtual:bakeoff-kit-cli" {
  const files: Record<string, string>;
  export default files;
}
