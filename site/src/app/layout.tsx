import type { Metadata } from "next";
import { headers } from "next/headers";
import { Bebas_Neue, Space_Grotesk } from "next/font/google";
import { Toaster } from "sonner";
import { CookieConsentBanner } from "@/components/ui/cookie-consent-banner";
import { DEFAULT_SITE_LANGUAGE, getDocumentLanguage, parseSiteLanguage, SITE_LANGUAGE_HEADER } from "@/lib/site-language";
import { SiteLanguageProvider } from "@/lib/use-site-language";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

const bebasNeue = Bebas_Neue({
  variable: "--font-bebas-neue",
  weight: "400",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "LyftTrack",
  description:
    "Official LyftTrack website experience with app showcase, bilingual blog and interactive training previews.",
  keywords: ["fitness", "workout tracker", "gym app", "LyftTrack", "blog", "training"],
  applicationName: "LyftTrack",
  icons: {
    icon: "/logo.jpg",
    shortcut: "/logo.jpg",
    apple: "/logo.jpg",
  },
  openGraph: {
    title: "LyftTrack",
    description:
      "Official LyftTrack website experience with app showcase, bilingual blog and interactive training previews.",
    siteName: "LyftTrack",
  },
  twitter: {
    card: "summary",
    title: "LyftTrack",
    description:
      "Official LyftTrack website experience with app showcase, bilingual blog and interactive training previews.",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const initialLanguage = parseSiteLanguage((await headers()).get(SITE_LANGUAGE_HEADER)) ?? DEFAULT_SITE_LANGUAGE;
  return (
    <html lang={getDocumentLanguage(initialLanguage)}>
      <body className={`${spaceGrotesk.variable} ${bebasNeue.variable} antialiased`}>
        <SiteLanguageProvider initialLanguage={initialLanguage}>
          {children}
          <CookieConsentBanner />
        </SiteLanguageProvider>
        <Toaster position="bottom-center" richColors={false} />
      </body>
    </html>
  );
}
