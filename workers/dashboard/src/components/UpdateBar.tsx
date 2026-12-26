import { useAppUpdate } from "../lib/alto-desktop";
import { applyUpdate, dismissUpdate, usePwa } from "../lib/pwa";
import { PRODUCT_NAME } from "../name";
import { Icon } from "./Icon";
import { IconButton } from "./Button";
import { Tooltip } from "./Tooltip";
import { barButton, barWords, headerBar } from "./looks";

/**
 * A new version is waiting: a bar in the header, never over the page, where an app has its own controls. First of the
 * bars at the header's end, so the others stay where they are as it comes and goes. Its × puts it away until the next
 * version; the account's menu has Reload to update either way (HeaderMenus.tsx), which is all a phone has.
 */
export function UpdateBar() {
  const { updateReady, updateDismissed } = usePwa();
  const restart = useAppUpdate();
  // Alto Desktop's own update goes first: it brings the page's with it.
  if (restart) {
    return (
      <div className={headerBar} role="region" aria-label="Update">
        <Tooltip
          side="bottom"
          trigger={
            <button type="button" className={barButton} aria-label="Restart to update" onClick={restart}>
              <Icon name="refresh" size={16} />
              <span className={barWords}>Restart to update</span>
            </button>
          }
        >
          Restart Alto to update. Running agents go on
        </Tooltip>
      </div>
    );
  }
  if (!updateReady || updateDismissed) return null;
  return (
    <div className={`${headerBar} max-desk:hidden`} role="region" aria-label="Update">
      <Tooltip
        side="bottom"
        trigger={
          <button type="button" className={barButton} onClick={applyUpdate}>
            <Icon name="refresh" size={16} />
            Update
          </button>
        }
      >
        Reload {PRODUCT_NAME}
      </Tooltip>
      <IconButton
        label="Not now"
        tip="Not now"
        icon="cancel-01"
        onClick={() => {
          dismissUpdate();
          // The button is gone: the keyboard goes on from the account's, whose menu still has the update.
          document.querySelector<HTMLElement>(".header-avatar, .nav-sidebar .sidebar-account")?.focus();
        }}
      />
    </div>
  );
}
