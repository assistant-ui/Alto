import { NavLink } from "react-router";
import { useGoHome } from "../lib/use-go-home";
import { PRODUCT_NAME } from "../name";
import { AltoFace } from "./AltoFace";
import { lightTab } from "./Tabs";
import { Tooltip } from "./Tooltip";
import { barWords, homeTab } from "./looks";


/**
 * Alto's mark and name, first in the header, before the tabs: the link to Home. A phone's has the mark alone. The mark
 * is the face drawn in Alto's own ink (AltoFace), so it reads in Alto's dark theme on a device set to light, where the
 * picture file (public/icons/icon.svg) would follow the device.
 */
export function HomeTab() {
  const goHome = useGoHome();
  return (
    <Tooltip
      side="bottom"
      trigger={
        <NavLink to="/" end onClick={goHome} onPointerMove={lightTab} className={`${homeTab} text-ui font-book max-desk:w-7 max-desk:p-0`} draggable={false} aria-label={`${PRODUCT_NAME} Home`}>
          <AltoFace size={20} />
          <span className={barWords}>{PRODUCT_NAME}</span>
        </NavLink>
      }
    >
      Home
    </Tooltip>
  );
}
