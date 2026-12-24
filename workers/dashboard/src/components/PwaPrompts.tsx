import { useEffect, useState } from "react";
import { useAppUpdate } from "../lib/alto-desktop";
import { applyUpdate, dismissIosHint, dismissUpdate, SHOW_IOS_HINT, shouldShowIosHint, usePwa } from "../lib/pwa";
import { PRODUCT_NAME } from "../name";
import { Icon } from "./Icon";
import { IconButton, ghostButton } from "./Button";
import { Tooltip } from "./Tooltip";
import { barButton, barWords, headerBar } from "./looks";

const pwaBanner = "pwa-banner fixed left-0 right-0 bottom-[calc(16px_+_var(--safe-bottom))] z-26 w-max max-w-[calc(100vw_-_24px)] my-0 mx-auto flex items-center gap-2 py-1 pr-1 pl-3.5 border border-border rounded-full bg-background [box-shadow:0_4px_16px_rgb(0_0_0_/_0.1)] text-ui [&>span]:min-w-0 [&_button.ghost]:flex-none [&_button.ghost]:rounded-full [&_span_svg]:[vertical-align:-2px]";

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

/** The one-time iOS Add to Home Screen hint. */
export function PwaPrompts() {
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
      {iosHint && (
        <div className={pwaBanner} role="region" aria-label={`Install ${PRODUCT_NAME}`}>
          <span>
            Install {PRODUCT_NAME}: tap <Icon name="share-03" size={14} /> Share, then Add to Home Screen.
          </span>
          <button className={ghostButton} aria-label="Close" onClick={() => setIosHint(false)}>
            <Icon name="cancel-01" size={14} />
          </button>
        </div>
      )}
    </>
  );
}
