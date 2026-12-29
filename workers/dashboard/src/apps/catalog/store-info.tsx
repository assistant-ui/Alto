// The panel beside Explore, the app: the one its page has (explore-info.tsx), which Alto draws and answers itself. The app
// only says whose it is (lib/store-shown.ts), so what the panel tells of the person's apps and files stays with Alto, and
// a press on its Add is a press in Alto.
import { Suspense, useState, useSyncExternalStore } from "react";
import apps from "virtual:store-apps";
import { onStoreShown, showInStore, storeShown } from "../../lib/store-shown";
import { useAdding } from "./use-adding";
import { useStore } from "./use-store";
import { ErrorBoundary } from "../../components/error-boundary";
import { ExploreInfo } from "./explore-info";
import { BesidePage } from "../../shell/panels/page-panels";

export function StoreInfo({ tab }: { tab: string }) {
  const shown = useSyncExternalStore(onStoreShown, storeShown);
  const now = shown?.tab === tab ? shown : undefined;
  const { adding, add } = useAdding();
  const store = useStore(add);
  /** It stays drawn while the panel leaves. */
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  const did = last?.did;
  const app = apps.find((a) => a.did === did) ?? store?.more.find((a) => a.did === did);
  return (
    <BesidePage name="explore-app" title="Info" label={app?.name ?? "App"} open={!!now} onClose={() => showInStore(undefined)} onOpen={() => showInStore(last)}>
      {did && (
        <ErrorBoundary resetOn={did} fallback={() => <p className="m-0 py-1 px-4 text-ui leading-ui text-kit-ink-2">Couldn't open this app's info. Reload to try again.</p>}>
          <Suspense>
            <ExploreInfo shown={{ did, app }} add={(app) => store?.add(app)} adding={adding} onShow={({ did }) => showInStore({ tab, did })} />
          </Suspense>
        </ErrorBoundary>
      )}
    </BesidePage>
  );
}
