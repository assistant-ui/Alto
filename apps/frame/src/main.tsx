// Frame's page: a design tool on an infinite canvas, one design per appOS file (storage.ts). The editor (App.tsx)
// works on a pure document model (model/) whose every change is a batch of ops with its inverse, so undo is a batch
// and multiplayer can send the same batches.
import "./styles.css";
import { appos } from "@assistant-ui/appos";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { currentFileId, fileStorage, keepUnreadable } from "./storage";

appos.setName("Frame");

void currentFileId().then((id) =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App storage={fileStorage(id)} backup={(json) => keepUnreadable(id, json)} />
    </StrictMode>,
  ),
);
