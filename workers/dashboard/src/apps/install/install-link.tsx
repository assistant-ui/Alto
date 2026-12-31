import { useEffect, useRef } from "react";
import { useLocation, useSearchParams } from "react-router";
import { installFromUrl } from "./install-hosted";
import { openApp } from "../../files/opening/open-app";
import { useOpenApp } from "../../files/opening/use-open-app";
import { addFromLink } from "./add-question";
import { askToInstallFrom, installSource, isPrivateAddress } from "./install-question";
import { failed, say } from "../../shell/panels/say";

/**
 * /?install=<url> gets an app and opens it (install links), once the person says so: any page can link here. Only on Home: an app's page puts its own address, query and all, in the shell's (/apps/<id>?…), so an
 * app could ask for an install from anywhere else, and lose its own query to this.
 */
export function InstallLink() {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const { goFromHere } = useOpenApp(failed);
  const installUrl = pathname === "/" ? params.get("install") : null;
  const handled = useRef(new Set<string>());
  useEffect(() => {
    if (!installUrl) return;
    setParams({}, { replace: true });
    if (handled.current.has(installUrl)) return;
    handled.current.add(installUrl);
    // Opens it, but not over a person who went elsewhere since their last yes.
    let open: ReturnType<typeof goFromHere> | undefined;
    const yes = () => void (open = goFromHere());
    void (async () => {
      const at = installSource(installUrl);
      const byAddress = async () => {
        if ((await askToInstallFrom(installUrl, "link")) !== "yes") return false;
        yes();
        return true;
      };
      // An address Alto may not read unasked is a question of its own, before the one about the app.
      const asked = !at || isPrivateAddress(at);
      if (asked && !(await byAddress())) return undefined;
      const app = await addFromLink(at!.href, yes);
      if (app !== "unsigned") return app;
      return asked || (await byAddress()) ? installFromUrl(installUrl) : undefined;
    })()
      .then((app) => app && openApp(app.id))
      .then(
        (id) => open?.(id),
        (e: Error) => say(`Couldn't add the app at ${installUrl.slice(0, 200)}: ${e.message}`, true),
      );
  }, [installUrl, setParams]);
  return null;
}
