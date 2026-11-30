import type {Metadata, Viewport} from "next";
import "@fontsource-variable/geist";
import "@fontsource-variable/quicksand";
import "./globals.css";

export const metadata: Metadata = {
  title: "Loop | Borrowing protection",
  description: "Configure, simulate, and verify automated DeFi repayments with Reactive Omni.",
  manifest: "/manifest.webmanifest",
  icons: {icon: "/loop.svg"},
  appleWebApp: {capable: true, title: "Loop"},
};

export const viewport: Viewport = {width: "device-width", initialScale: 1, themeColor: "#f7f7fc"};

export default function Layout({children}: {children: React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
