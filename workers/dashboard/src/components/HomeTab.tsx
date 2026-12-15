import { NavLink } from "react-router";
import { PRODUCT_NAME } from "../name";
import { AppIcon } from "./AppIcon";

/** appOS's own tab, first in the header: the link to Home. Its menus are across the header (src/components/HeaderMenus.tsx). */
export function HomeTab() {
  return (
    <NavLink to="/home" end className="home-tab" draggable={false}>
      <AppIcon name={PRODUCT_NAME} icon="/icons/icon.svg" appKey="appos" />
      <span className="app-tab-name">{PRODUCT_NAME}</span>
    </NavLink>
  );
}
