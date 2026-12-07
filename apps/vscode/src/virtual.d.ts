// The built-in extensions' list, from the Vite config (builtins.ts, extensions/).
declare module "virtual:vscode-builtins" {
  const builtins: import("../builtins").WorkbenchBuiltins;
  export default builtins;
}
