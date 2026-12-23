import type { Metadata, Viewport } from "next";
import { Anton, Inter, Noto_Sans_Ethiopic } from "next/font/google";
import { Analytics } from "@vercel/analytics/react";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import { BRAND_TAGLINE } from "@/lib/brand";
import { I18nProvider } from "@/lib/i18n/client";
import { LOCALE_TAGS } from "@/lib/i18n/config";
import { getLocale, getMessages, getT } from "@/lib/i18n/server";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  weight: ["400", "500", "600", "700", "900"],
});

const anton = Anton({
  subsets: ["latin"],
  variable: "--font-display",
  weight: "400",
});

const ethiopic = Noto_Sans_Ethiopic({
  subsets: ["ethiopic"],
  variable: "--font-caption",
  weight: ["500", "700"],
});

const siteUrl = getSiteUrlFromEnv();
const ogImage = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: "Reel Walia — Stories That Move You",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export function generateMetadata(): Metadata {
  const defaultDescription = getT()(BRAND_TAGLINE);
  const defaultTitle = `ReelWalia — ${defaultDescription}`;
  return {
  metadataBase: new URL(siteUrl),
  title: defaultTitle,
  description: defaultDescription,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon", type: "image/png", sizes: "32x32" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-icon", type: "image/png", sizes: "180x180" }],
    shortcut: "/favicon.ico",
  },
  openGraph: {
    title: defaultTitle,
    description: defaultDescription,
    url: siteUrl,
    siteName: "ReelWalia",
    type: "website",
    locale: "en_US",
    images: [ogImage],
  },
  twitter: {
    card: "summary_large_image",
    title: defaultTitle,
    description: defaultDescription,
    images: [ogImage],
  },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = getLocale();
  return (
    <html lang={LOCALE_TAGS[locale]} className="bg-black">
      <body
        className={`${inter.variable} ${anton.variable} ${ethiopic.variable} min-h-screen overflow-x-hidden bg-black text-base text-white`}
      >
        <I18nProvider locale={locale} messages={getMessages(locale)}>
          {children}
        </I18nProvider>
        <Analytics />
      </body>
    </html>
  );
}
