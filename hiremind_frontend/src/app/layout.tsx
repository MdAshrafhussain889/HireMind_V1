import type { Metadata } from "next";
import { DM_Mono, Syne } from "next/font/google";
import "./globals.css";
import { AuthHydrator } from "@/components/AuthHydrator";

const syne = Syne({
  subsets: ["latin"],
  variable: "--font-syne",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["300", "400", "500"],
  variable: "--font-dm-mono",
});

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
      <body className={`${syne.variable} ${dmMono.variable} font-mono`}>
        <AuthHydrator />
        <div className="min-h-screen px-4 sm:px-6 lg:px-8">{children}</div>
      </body>
    </html>
  );
}
