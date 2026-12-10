import { Inter, Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--f-body" });
const grotesk = Space_Grotesk({ subsets: ["latin"], variable: "--f-head" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--f-mono" });

export const metadata = {
  title: "Token Scout by ZeroBots: Solana token due diligence with sources",
  description: "Paste a Solana token. An agent checks CoinGecko market and onchain data plus the token's mint on Solana, flags the risks and writes a memo where every number links to its source.",
  icons: { icon: "/mark.svg" },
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
