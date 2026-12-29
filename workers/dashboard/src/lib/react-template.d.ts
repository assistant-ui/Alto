// scripts/build/react-runtime.ts: the React project's local ES modules, by file name.
declare module "virtual:react-template" {
  const files: Record<string, string>;
  export default files;
}
