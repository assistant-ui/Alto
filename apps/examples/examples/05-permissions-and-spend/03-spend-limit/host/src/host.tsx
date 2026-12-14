import { useState } from "react";
import { type SpendLimit, type SpendStore } from "@assistant-ui/appos-host";
import { AppOSApp } from "@assistant-ui/appos-host/react";
import { echoModel } from "./echo-model";

const LIMITS: SpendLimit[] = [0.01, 1, null];

// What the app spent today, kept for this tab only. The default store is localStorage, per app, on this site.
const KEY = "spend-limit-example";
const tabStore: SpendStore = {
  get: () => sessionStorage.getItem(KEY),
  set: (value) => sessionStorage.setItem(KEY, value),
};

export default function Host() {
  const [limit, setLimit] = useState<SpendLimit>(0.01);
  return (
    <>
      <div className="toolbar" role="radiogroup" aria-label="Daily limit">
        Limit per day:
        {LIMITS.map((l) => (
          <label key={String(l)}>
            <input type="radio" name="limit" checked={limit === l} onChange={() => setLimit(l)} />{" "}
            {l === null ? "none" : `$${l}`}
          </label>
        ))}
      </div>
      <AppOSApp
        src="/apps/spend-limit.wbn"
        services={{ ai: echoModel }}
        permissions={{ ai: "granted" }}
        spendLimit={limit}
        spendStore={tabStore}
        style={{ flex: 1 }}
      />
    </>
  );
}
