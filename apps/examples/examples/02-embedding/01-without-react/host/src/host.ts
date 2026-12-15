import { embedApp, type LiveOptions } from "@assistant-ui/appos-host";

// embedApp runs an app in an iframe you own: no React needed. It returns a handle to change live options and to tear
// the app down. mount() fills an element (main.ts passes the page's root); call the cleanup it returns to remove it.
export function mount(el: HTMLElement): () => void {
  const bar = document.createElement("div");
  bar.className = "toolbar";
  const status = document.createElement("span");
  status.textContent = "Checking the bundle…";
  const toggle = document.createElement("button");
  toggle.textContent = "Dark";
  bar.append(status, toggle);

  const iframe = document.createElement("iframe");
  iframe.title = "Without React";
  iframe.style.cssText = "flex: 1; border: 0; width: 100%";
  el.append(bar, iframe);

  let options: LiveOptions = {
    colorScheme: "light",
    onVerified(app) {
      status.textContent = `${app.name}: ${app.signed ? "signed" : "unsigned"}, starting…`;
    },
    onLoad(app) {
      status.textContent = `${app.name} is running on its own origin.`;
    },
    onError(error) {
      status.textContent = `${error.code}: ${error.message}`;
    },
  };
  const embed = embedApp(iframe, { ...options, src: "/apps/without-react.wbn" });

  toggle.onclick = () => {
    const dark = options.colorScheme !== "dark";
    // update() replaces every live option, so pass them all, changed.
    options = { ...options, colorScheme: dark ? "dark" : "light" };
    embed.update(options);
    toggle.textContent = dark ? "Light" : "Dark";
  };

  return () => {
    embed.destroy();
    bar.remove();
    iframe.remove();
  };
}
