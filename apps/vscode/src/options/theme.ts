// The theme: light or dark as appOS is, following it as it changes, with `window.autoDetectColorScheme` (settings.ts).
import { theme } from "appos-client";
import type { Listenable, OptionModule } from "../options";

type ThemeOptions = {
  initialColorTheme: { themeType: "light" | "dark" };
  /** Added by patches/host-color-scheme.patch. */
  hostColorScheme: { readonly dark: boolean; readonly onDidChange: Listenable<void> };
};

export default (({ vscode }): ThemeOptions => {
  const schemeChanged = new vscode.Emitter<void>();
  theme.onChange(() => schemeChanged.fire());
  return {
    initialColorTheme: { themeType: theme.get() },
    hostColorScheme: {
      get dark() {
        return theme.get() === "dark";
      },
      onDidChange: schemeChanged.event,
    },
  };
}) satisfies OptionModule;
