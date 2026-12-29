import type { ReactNode } from "react";

export const metadata = { title: "Hello" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, display: "grid", placeItems: "center", minHeight: "100vh", fontFamily: "system-ui, sans-serif", colorScheme: "light dark" }}>
        {children}
      </body>
    </html>
  );
}
