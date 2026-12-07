// The runner's Extension Development Host (devhost.ts). As the dev host, the workbench runs the extension the runner
// staged; otherwise it has the commands the runner opens, reloads and closes the dev host with.
import { DEV_HOST_EVENT } from "../../extensions/runner/commands";
import { devHostCommands } from "../devhost";
import type { OptionModule, Uri } from "../options";

type DevHostOptions = {
  developmentOptions?: { extensions: Uri[] };
  commands?: { id: string; handler: (...args: never[]) => unknown }[];
};

export default (({ vscode, devHost }): DevHostOptions => ({
  developmentOptions: devHost && { extensions: [vscode.URI.parse(devHost.extension)] },
  commands: devHost ? undefined : devHostCommands((event) => vscode.commands.executeCommand(DEV_HOST_EVENT, event)),
})) satisfies OptionModule;
