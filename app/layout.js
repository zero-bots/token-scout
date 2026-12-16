import { Inter, Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--f-body" });
const grotesk = Space_Grotesk({ subsets: ["latin"], variable: "--f-head" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--f-mono" });

export const metadata = {
  title: "Token Scout by ZeroBots: Solana token due diligence with sources",
  description: "Paste a Solana token. An agent checks CoinGecko market and onchain data plus the token's mint on Solana, flags the risks and writes a memo where every number links to its source.",
  icons: { icon: "/logo.svg", apple: "/logo-512.png" },
  metadataBase: new URL("https://scout.zerobots.network"),
  openGraph: { type: "website", siteName: "Token Scout by ZeroBots", title: "Token Scout: is this Solana token safe to touch?", description: "A due-diligence agent for Solana tokens: CoinGecko market and onchain data, the mint on Solana, risk flags, and a memo where every number links to its source.", url: "/", images: [{ url: "/og.png", width: 1280, height: 640, alt: "Token Scout: is this Solana token safe to touch?" }] },
  twitter: { card: "summary_large_image", title: "Token Scout: is this Solana token safe to touch?", description: "Solana token due diligence with a source for every number.", images: ["/og.png"] },
};
export const viewport = { width: "device-width", initialScale: 1, themeColor: "#0A0C0F" };

// Theme is set before paint so the page does not flash.
const THEME = `try{var t=localStorage.getItem("ts.theme");if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${inter.variable} ${grotesk.variable} ${mono.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body>{children}</body>
    </html>
  );
}
