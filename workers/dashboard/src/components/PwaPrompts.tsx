import { useEffect, useState } from "react";
import { applyUpdate, dismissIosHint, shouldShowIosHint, usePwa } from "../lib/pwa";
import { PRODUCT_NAME } from "../name";
import { Icon } from "./Icon";

/** Shows the iOS hint again (the Install appOS menu item, src/components/HeaderMenus.tsx). */
export const SHOW_IOS_HINT = "appos:show-ios-hint";

/** "Update available" when a new version is waiting, and the one-time iOS
 * Add to Home Screen hint. */
export function PwaPrompts() {
  const { updateReady } = usePwa();
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    if (shouldShowIosHint()) {
      setIosHint(true);
      // Once: it doesn't come back on the next visit, closed or not.
      dismissIosHint();
    }
    const show = () => setIosHint(true);
    window.addEventListener(SHOW_IOS_HINT, show);
    return () => window.removeEventListener(SHOW_IOS_HINT, show);
  }, []);

  return (
    <>
      {updateReady && (
        <div className="pwa-banner" role="region" aria-label="Update">
          <span>Update available</span>
          <button className="ghost" onClick={applyUpdate}>
            Reload
          </button>
        </div>
      )}
      {iosHint && !updateReady && (
        <div className="pwa-banner" role="region" aria-label={`Install ${PRODUCT_NAME}`}>
          <span>
            Install {PRODUCT_NAME}: tap <Icon name="share-03" size={14} /> Share, then Add to Home Screen.
          </span>
          <button className="ghost" aria-label="Close" onClick={() => setIosHint(false)}>
            <Icon name="cancel-01" size={14} />
          </button>
        </div>
      )}
    </>
  );
}
