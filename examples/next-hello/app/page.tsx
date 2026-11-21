import { Ask } from "./ask";
import { Counter } from "./counter";

// A server component, prerendered at build time.
export default function Page() {
  return (
    <main>
      <h1>Next Hello</h1>
      <p>A plain Next.js app. Built at {new Date().toISOString().slice(0, 10)}.</p>
      <Counter />
      <Ask />
    </main>
  );
}
