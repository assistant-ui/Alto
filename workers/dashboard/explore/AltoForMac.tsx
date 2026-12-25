// Alto for Mac, at /mac: what it is, its download, and what to do with it. The one place that has the download
// (../src/lib/mac-app.ts): the sidebar's button and the Agents page lead here.
import { useEffect, useState } from "react";
import { altoDesktop } from "../src/lib/alto-desktop";
import { askMacApp, onMac, useMacApp, type MacApp } from "../src/lib/mac-app";
import { Button, Icon } from "./ds";
import { MAC_NEEDS, MAC_NOTE, MAC_TEXT, MAC_TITLE } from "./mac-words";

const LINK = "https://alto-os.com/mac";

export function AltoForMac({ dark }: { dark: boolean }) {
  return (
    // In English in every language, as the docs are.
    <div className="mac" lang="en" data-deploy-check="mac">
      <header className="mac-head">
        {/* The app's icon, as the Dock has it: Alto's face on white, in both themes. */}
        <svg className="mac-icon" viewBox="0 0 80 80" aria-hidden>
          <circle cx="40" cy="40" r="20" fill="#16171a" />
          <circle cx="35.2" cy="37.5" r="3" fill="#fff" />
          <circle cx="44.8" cy="37.5" r="3" fill="#fff" />
        </svg>
        <h1>{MAC_TITLE}</h1>
        <p>{MAC_TEXT}</p>
      </header>
      <Get />
      <img className="mac-window" src={`/explore/mac/window-${dark ? "dark" : "light"}.webp`} width={2560} height={1600} alt="Alto's window on a Mac, with Home open: a board, two apps and the sidebar" />
      <p className="mac-note">{MAC_NOTE}</p>
    </div>
  );
}

/** The download where it runs, and elsewhere the way to it. */
function Get() {
  const app = useMacApp();
  /** What the person took: the steps are that file's, whatever is out by the time they come back. The image's address leads to the zip while a new build has no image (worker.ts macDownload), so for it the site says at the press which it was. */
  const [started, setStarted] = useState<MacApp>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (altoDesktop()) return <p className="mac-get">You have it: this is Alto for Mac.</p>;
  // Not known yet: its room stays, and nothing moves once it is.
  if (app === undefined) return <div className="mac-get" />;
  if (app === null) return <p className="mac-get">Coming soon.</p>;
  if (!onMac())
    return (
      <div className="mac-get">
        <p>Open this page on your Mac to download it.</p>
        <Button size="lg" variant="outline" onClick={() => void navigator.clipboard.writeText(LINK).then(() => setCopied(true), () => {})}>
          {copied ? "Copied" : "Copy link"}
        </Button>
        <p className="mac-needs">{MAC_NEEDS}</p>
      </div>
    );
  return (
    <div className="mac-get">
      <a className="mac-download" href={app.file} download onClick={() => (app.image ? void askMacApp().then((now) => setStarted(now ?? app)) : setStarted(app))}>
        <Icon name="download-01" size={20} />
        Download
      </a>
      <p className="mac-needs">
        {MAC_NEEDS} · {Math.round(app.size / 1e6)} MB · Checked by Apple
      </p>
      {started && (
        <ol className="mac-steps" role="status">
          {started.image ? (
            <>
              <li>Open Alto.dmg in your Downloads.</li>
              <li>Drag Alto into Applications.</li>
            </>
          ) : (
            <>
              <li>Open Alto.zip in your Downloads.</li>
              <li>Move Alto to Applications.</li>
            </>
          )}
          <li>Open Alto.</li>
        </ol>
      )}
    </div>
  );
}
