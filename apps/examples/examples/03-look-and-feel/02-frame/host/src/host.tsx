import { useState } from "react";
import { type EmbedError, type EmbeddedApp } from "@assistant-ui/appos-host";
import { AppOSApp, type AppOSAppProps } from "@assistant-ui/appos-host/react";

const SOURCES = [
  { label: "Sunrise", src: "/apps/frame.wbn" },
  { label: "A page, not a bundle", src: "/index.html" },
];

// One frame for every app on your site: the app's name and icon in your own header, and your own words for what
// went wrong. It takes everything <AppOSApp> takes and passes it on.
function AppFrame({ onVerified, onError, style, ...props }: AppOSAppProps) {
  const [app, setApp] = useState<EmbeddedApp>();
  const [error, setError] = useState<EmbedError>();
  return (
    <>
      <div className="toolbar">
        {app?.icon && <img src={app.icon} alt="" width={20} height={20} />}
        <strong>{app?.name ?? (error ? "Can't open this app" : "Opening…")}</strong>
        {error && <span className="error">{error.code === "not-a-bundle" ? "That file isn't an app." : error.message}</span>}
      </div>
      <AppOSApp
        {...props}
        onVerified={(verified) => {
          setApp(verified);
          onVerified?.(verified);
        }}
        onError={(failed) => {
          setError(failed);
          onError?.(failed);
        }}
        style={{ flex: 1, ...style }}
      />
    </>
  );
}

export default function Host() {
  const [src, setSrc] = useState(SOURCES[0].src);
  return (
    <>
      <div className="toolbar" role="radiogroup" aria-label="App">
        {SOURCES.map((s) => (
          <label key={s.src}>
            <input type="radio" name="src" checked={src === s.src} onChange={() => setSrc(s.src)} /> {s.label}
          </label>
        ))}
      </div>
      {/* A new key gives the new app a fresh frame, and its own state. */}
      <AppFrame key={src} src={src} />
    </>
  );
}
