import { Greeting } from "./greeting";

// Prerendered at build time: a file in the bundle.
export default function Page() {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-6">
      <h1 className="text-xl font-semibold">A Next.js app</h1>
      <p className="text-neutral-500 dark:text-neutral-400">
        An unchanged Next.js app, built into an appOS app. This page was prerendered; the button calls a route handler.
      </p>
      <Greeting />
    </main>
  );
}
