import { NavLink } from "react-router";
import { PRODUCT_NAME } from "../name";
import { AppIcon } from "./AppIcon";
import { Tooltip } from "./Tooltip";

/** appOS's mark, first in the header, before the tabs: the link to Home. Search and the account float (src/components/HeaderMenus.tsx). */
export function HomeTab() {
  return (
    <Tooltip
      side="bottom"
      trigger={
        <NavLink to="/" end className="home-tab" draggable={false} aria-label={`${PRODUCT_NAME} Home`}>
          <AppIcon name={PRODUCT_NAME} icon="/icons/icon.svg" appKey="appos" />
        </NavLink>
      }
    >
      Home
    </Tooltip>
  );
}
