import { withAppOS } from "@assistant-ui/appos/next";

// appOS's build adapter: `next build` also writes the app as an appOS app, in .next/appos/, and packs it into the bundle
// a host page loads, dist/app.wbn (withAppOS's `out` names another path).
// The app's code doesn't change; next dev works as always.
export default withAppOS({});
