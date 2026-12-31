import { useEffect, useState, type ReactNode } from "react";
import { onAppsChanged } from "./records/store";
import type { AppSummary } from "./records/model";
import { appOnHome } from "../shell/home/actions";
import { getHomeLayout } from "../shell/home/layout";
import { neverOnHome, slotOf } from "./catalog/public-apps";
import { failed, say } from "../shell/panels/say";
import { shownName } from "../../../../packages/protocol/src/shown-name";
import { MenuItem } from "../components/menu";

/**
 * Whether an app is on Home, and what hides it or shows it: only its icon goes or comes, and the app stays the person's. None for
 * an app only opened, or one Home never has an icon for; undefined till Home is read.
 */
export function useOnHome(): (app: AppSummary) => { on: boolean; label: string; icon: "view-off" | "home-01"; change: () => void } | null | undefined {
  const [hidden, setHidden] = useState<readonly string[]>();
  useEffect(() => {
    let stale = false;
    const read = () => void getHomeLayout().then((home) => !stale && setHidden((was) => ((home.hidden ?? []).join() === was?.join() ? was : (home.hidden ?? []))), () => {});
    read();
    const off = onAppsChanged(read);
    return () => {
      stale = true;
      off();
    };
  }, []);
  return (app) => {
    if (app.brought || neverOnHome(app)) return null;
    if (!hidden) return undefined;
    const slot = slotOf(app.bundleId);
    const on = !hidden.some((key) => key === app.id || key === slot);
    const name = shownName(app.name, app.bundleId);
    return {
      on,
      label: on ? "Hide from Home" : "Show on Home",
      icon: on ? "view-off" : "home-01",
      change: () => void appOnHome(app.id, !on).then(() => say(on ? `${name} is hidden from Home` : `${name} is on your Home`), failed),
    };
  };
}

/** That, as a row of an app's menu. Asked for where the menu is opened from, so the row is there as it opens. */
export function useHomeItem(): (app: AppSummary) => ReactNode {
  const onHome = useOnHome();
  return (app) => {
    const home = onHome(app);
    return (
      home && (
        <MenuItem icon={home.icon} onClick={home.change}>
          {home.label}
        </MenuItem>
      )
    );
  };
}
