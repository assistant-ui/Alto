// Webviews (the Markdown preview, extensions' panels) need an origin of their own per webview. Microsoft's CDN serves
// the host page for every stable commit, this tag's included; the workbench fills in {{uuid}} and {{commit}}.
import type { OptionModule } from "../options";

const TEMPLATE = "https://{{uuid}}.vscode-cdn.net/stable/{{commit}}/out/vs/workbench/contrib/webview/browser/pre/";

export default (() => ({ productConfiguration: { webviewContentExternalBaseUrlTemplate: TEMPLATE } })) satisfies OptionModule;
