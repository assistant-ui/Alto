// Home as somebody sees it on their first visit, for the build (scripts/build/first-home.ts): it draws this once for each look
// and puts it into the page a browser without a sign-in gets, so Home is there before any of the scripts. The shell's
// own components and lists draw it, and the shell draws over it with the same (shell/home/first-picture.ts).
// Nothing here is in the shell's scripts.
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { Layout } from "./layout";
import { Dashboard } from "./pages/dashboard";
import { loadAccount } from "./account/session";
import { Welcome } from "./shell/home/welcome";
import { showFirst } from "./first-home-page";
import { WELCOME_KEY, showWelcome } from "./welcome-page";
import { LEAVING_MS } from "./account/sign-in/sign-in";

/** The page's markup, in the look the stand-ins of the browser's own say (scripts/build/first-home.ts). */
export async function draw(): Promise<string> {
  // Nobody is signed in: the answer the build gives in place of the Worker's.
  await loadAccount(true);
  return renderToString(
    <MemoryRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

/** The page's own script, which shows it. */
export const script = `(${showFirst})(${JSON.stringify(WELCOME_KEY)});`;
/** The dialog over Home until it is answered, the same in every look, and the script that says who sees it. */
export const welcome = renderToString(<Welcome />);
export const welcomeScript = `(${showWelcome})(${JSON.stringify(WELCOME_KEY)}, ${LEAVING_MS});`;
