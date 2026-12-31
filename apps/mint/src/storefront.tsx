// The store as its visitors see it: its name, and the apps that are live. The public
// page itself is alto.town's (workers/town/pages.ts).
import { Skeleton } from "alto-ui/kit";
import { CopyButton } from "alto-ui/kit/copy-button";
import { AppTile, huesOf } from "./app-tile";
import type { App, Store } from "./store";

export function Storefront({ store, apps }: { store: Store; apps: App[] }) {
  const live = apps.flatMap((app) => app.shown ?? []);
  const hues = huesOf(apps);
  return (
    <div className="front">
      <header>
        <span className="front-mark" aria-hidden>
          {store.slug[0]!.toUpperCase()}
        </span>
        <div>
          <h3>{store.slug}</h3>
          <p>{live.length === 1 ? "1 app" : `${live.length} apps`}</p>
        </div>
        {/* Its page is there while an app is. */}
        {live.length > 0 && <CopyButton text={store.catalog} label="Copy store link" />}
      </header>
      {live.length ? (
        <ul>
          {live.map((app) => (
            <li key={app.slug}>
              <AppTile name={app.name} hue={hues.get(app.slug)} cover />
              <strong>{app.name}</strong>
              {app.description && <p>{app.description}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="front-none">Nothing is in your store now. Apps show here while they are live.</p>
      )}
    </div>
  );
}

export const StorefrontWaiting = () => (
  <div className="front">
    <header>
      <Skeleton width={56} height={56} radius={28} />
      <span className="words-waiting">
        <Skeleton width={88} height={14} />
        <Skeleton width={48} height={12} />
      </span>
    </header>
    <ul>
      {[0, 1].map((i) => (
        <li key={i}>
          <Skeleton width="100%" height={144} radius={12} />
          <span className="words-waiting">
            <Skeleton width={80} height={14} />
            <Skeleton width={112} height={12} />
          </span>
        </li>
      ))}
    </ul>
  </div>
);
