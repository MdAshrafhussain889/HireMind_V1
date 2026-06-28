import type { Metadata } from "next";
import "./globals.css";
import { AuthHydrator } from "@/components/AuthHydrator";

export const metadata: Metadata = {
  title: "HireMind AI",
  description: "Intelligent Adaptive Hiring & Assessment Platform",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-mono">
        <AuthHydrator />
        <div className="min-h-screen px-4 sm:px-6 lg:px-8">{children}</div>
      </body>
    </html>
  );
}
