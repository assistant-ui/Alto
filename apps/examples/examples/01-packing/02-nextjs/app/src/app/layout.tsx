import type { ReactNode } from "react";
import "./globals.css";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="scheme-light dark:scheme-dark">
      <body className="bg-white text-[15px]/normal text-neutral-950 dark:bg-neutral-950 dark:text-neutral-200">{children}</body>
    </html>
  );
}
