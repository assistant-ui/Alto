// The menu of an app of the person's in Explore's list, under its row's button: what an app's menu has anywhere.
// Its App info is the panel beside the page.
import type { AppSummary } from "../records/model";
import { failed } from "../../shell/panels/say";
import { useOpenApp } from "../../files/opening/use-open-app";
import { useAppActs } from "./app-acts";
import { Menu } from "../../components/menu";

/** `app`: whose menu is up, under `anchor` or at the point `at`: none, and only a question it asked still is. */
export function ExploreMenu({ app, anchor, at, onClose, showInfo }: { app?: AppSummary; anchor?: HTMLElement; at?: { x: number; y: number }; onClose: () => void; showInfo: () => void }) {
  const { launch } = useOpenApp(failed);
  const acts = useAppActs([], { openApp: ({ id }) => void launch(id), showInfo, fail: failed });
  return (
    <>
      {app && (
        <Menu label={app.name} anchor={anchor} {...(at && { x: at.x, y: at.y + 4 })} align="end" onClose={onClose}>
          {acts.items(app)}
        </Menu>
      )}
      {acts.info}
    </>
  );
}
