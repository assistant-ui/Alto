import { createRoot } from "react-dom/client";
import { useMatchMedia } from "./use-match-media";

function App() {
  const isDark = useMatchMedia("(prefers-color-scheme: dark)");
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-6">
      <h1 className="text-xl font-semibold">{isDark ? "🌙 Dark" : "☀️ Light"}</h1>
      <p className="text-neutral-500 dark:text-neutral-400">
        The host picks light or dark, and it reaches the app as plain <code>prefers-color-scheme</code>, with no flash
        on load: Tailwind's <code>dark:</code> classes are that media query.
      </p>
      <p className="rounded-xl border border-neutral-200 bg-neutral-100 px-3.5 py-3 dark:border-neutral-800 dark:bg-neutral-900">
        matchMedia("(prefers-color-scheme: dark)").matches → {String(isDark)}
      </p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
