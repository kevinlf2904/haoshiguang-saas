import type { Metadata, Viewport } from "next";

// Merchant pages can be added to a phone's home screen as an app, which iOS
// requires before it allows Web Push notifications.
export const metadata: Metadata = {
  title: "好在有食光｜店家後台",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "好在有食光店家", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#c2410c" };

export default function MerchantLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
