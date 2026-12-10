// The theme: light or dark as appOS is (scheme.ts), following it as it changes, with `window.autoDetectColorScheme`
// (settings.ts).
import type { Listenable, OptionModule } from "../options";
import { onSchemeChange, scheme } from "../scheme";

type ThemeOptions = {
  initialColorTheme: { themeType: "light" | "dark" };
  /** Added by patches/host-color-scheme.patch. */
  hostColorScheme: { readonly dark: boolean; readonly onDidChange: Listenable<void> };
};

export default (({ vscode }): ThemeOptions => {
  const schemeChanged = new vscode.Emitter<void>();
  onSchemeChange(() => schemeChanged.fire());
  return {
    initialColorTheme: { themeType: scheme() },
    hostColorScheme: {
      get dark() {
        return scheme() === "dark";
      },
      onDidChange: schemeChanged.event,
    },
  };
}) satisfies OptionModule;
