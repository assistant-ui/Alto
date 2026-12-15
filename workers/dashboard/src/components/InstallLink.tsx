import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { installFromUrl } from "../lib/apps";
import { openApp } from "../lib/files";
import { openWhenReady } from "../lib/opening";
import { askToInstallFrom } from "../lib/install-question";

/**
 * /home?install=<url> gets an app and opens it (install links), once the person says so: any page can link here (/?install=… from before
 * Home moved goes there too, worker.ts shellFile). Only on Home: an app's page puts its own address, query and all, in the shell's (/apps/<id>?…, src/lib/app-url.ts), so an
 * app could ask for an install from anywhere else, and lose its own query to this.
 */
export function InstallLink() {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const installUrl = pathname === "/home" ? params.get("install") : null;
  const handled = useRef(new Set<string>());
  useEffect(() => {
    if (!installUrl) return;
    setParams({}, { replace: true });
    if (handled.current.has(installUrl)) return;
    handled.current.add(installUrl);
    void askToInstallFrom(installUrl, "link").then((answer) => {
      if (answer !== "yes") return;
      installFromUrl(installUrl)
      .then((app) => openApp(app.id))
      .then(
        (id) => openWhenReady(id, () => navigate(`/apps/${id}`)),
        (e: Error) => alert(`Could not install ${installUrl}: ${e.message}`),
      );
    });
  }, [installUrl, setParams, navigate]);
  return null;
}
