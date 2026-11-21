export const metadata = { title: "Next Hello" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui", margin: 0, padding: 24, maxWidth: 640 }}>{children}</body>
    </html>
  );
}
