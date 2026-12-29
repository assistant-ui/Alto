import { createRoot } from "react-dom/client";

function App() {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-6">
      <h1 className="text-xl font-semibold">Sunrise</h1>
      <p className="text-neutral-500 dark:text-neutral-400">The site read this app's name and icon from its bundle before it ran a line of it.</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
