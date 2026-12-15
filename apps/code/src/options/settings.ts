// The settings' defaults, until the person changes them.
import type { OptionModule } from "../options";

const SETTINGS = {
  // The theme follows appOS's light or dark (theme.ts) until the person picks one.
  "window.autoDetectColorScheme": true,
  // No AI provider here; this also keeps chat's parts the build left out (trim.ts) from loading.
  "chat.disableAIFeatures": true,
  // Its model isn't in the bundle (trim.ts). The hints run it for untitled editors whatever languageDetection says.
  "workbench.editor.languageDetection": false,
  "workbench.editor.languageDetectionHints": { untitledEditors: false, notebookEditors: false },
  // Seeded workspaces open their own files; a Welcome tab would sit in front of them.
  "workbench.startupEditor": "none",
};

export default (() => ({ configurationDefaults: SETTINGS })) satisfies OptionModule;
