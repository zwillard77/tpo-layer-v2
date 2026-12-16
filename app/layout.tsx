import type { Metadata } from "next";
import "@fontsource/public-sans/400.css";
import "@fontsource/public-sans/500.css";
import "@fontsource/public-sans/600.css";
import "@fontsource/public-sans/700.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./globals.css";
import { WebVitals } from "./WebVitals";

export const metadata: Metadata = {
  title: "TPO Layer · Pipeline",
  description: "Partner portal pipeline for wholesale and non-delegated loans (sandbox, synthetic data).",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <WebVitals />
        {children}
      </body>
    </html>
  );
}
