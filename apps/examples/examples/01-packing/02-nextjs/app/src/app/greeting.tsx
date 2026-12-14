"use client";

import { useState } from "react";

export function Greeting() {
  const [greeting, setGreeting] = useState<string>();
  async function greet(form: FormData) {
    const res = await fetch(`/api/hello?name=${encodeURIComponent(String(form.get("name")))}`);
    setGreeting(res.ok ? ((await res.json()) as { greeting: string }).greeting : `The route answered ${res.status}.`);
  }
  return (
    <>
      <form action={greet} className="flex gap-2">
        <input
          name="name"
          defaultValue="appOS"
          aria-label="Name"
          className="min-w-0 flex-1 rounded-lg border border-neutral-200 px-2.5 py-1.5 dark:border-neutral-800"
        />
        <button className="rounded-lg bg-blue-600 px-3 py-1.5 text-white dark:bg-blue-500">Greet</button>
      </form>
      {greeting && (
        <p className="rounded-xl border border-neutral-200 bg-neutral-100 px-3.5 py-3 dark:border-neutral-800 dark:bg-neutral-900">
          {greeting}
        </p>
      )}
    </>
  );
}
