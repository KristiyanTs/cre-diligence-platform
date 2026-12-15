import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";

/** Kept in the project, so building needs no connection. Open licence: fonts/figtree-license.txt. */
const figtree = localFont({ src: "./fonts/figtree-latin.woff2", weight: "400 800", variable: "--font-figtree" });

export const metadata: Metadata = {
  title: "Property check",
  description: "See what you can build on a property, what is owed on it, who owns it and what needs work, with the proof for every statement.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={figtree.variable}>
      <body className="bg-paper text-[17px] leading-normal text-ink">{children}</body>
    </html>
  );
}
