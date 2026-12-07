// The built-in extensions (extensions/, which builtins.ts collects into virtual:vscode-builtins): the app's own, served
// next to this page, and Open VSX's by id. The workbench enables proposed API for each of the app's own whose
// package.json names some (`enabledApiProposals`), such as workspace-fs's search providers and its port to this page.
import builtins from "virtual:vscode-builtins";
import type { OptionModule, Uri } from "../options";

type BuiltinOptions = {
  additionalBuiltinExtensions: (Uri | (typeof builtins.gallery)[number])[];
  enabledExtensionProposedApi: string[];
};

export default (({ vscode }): BuiltinOptions => ({
  additionalBuiltinExtensions: [...builtins.paths.map((path) => vscode.URI.parse(new URL(path, location.href).href)), ...builtins.gallery],
  enabledExtensionProposedApi: [...builtins.proposedApi],
})) satisfies OptionModule;
