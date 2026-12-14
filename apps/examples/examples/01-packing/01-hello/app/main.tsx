import { useState } from "react";
import { createRoot } from "react-dom/client";

function App() {
  const [count, setCount] = useState(0);
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-6">
      <h1 className="text-xl font-semibold">Hello from an appOS app</h1>
      <p className="text-neutral-500 wrap-anywhere dark:text-neutral-400">
        This page runs on its own origin, {location.origin}, in appOS's sandbox.
      </p>
      <div>
        <button className="rounded-lg bg-blue-600 px-3 py-1.5 text-white dark:bg-blue-500" onClick={() => setCount(count + 1)}>
          Clicked {count} {count === 1 ? "time" : "times"}
        </button>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
