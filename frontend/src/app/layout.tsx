import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GenTree — Family Tree",
  description:
    "Build, explore and share your family tree with animated relationships, kinship paths and collaborative editing.",
  icons: {
    icon: "/brand/logo-mark.png",
    apple: "/brand/logo-mark.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
