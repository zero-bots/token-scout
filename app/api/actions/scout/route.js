// Solana Action (Blink): paste https://scout.zerobots.network/api/actions/scout on X with a Blink-aware
// wallet extension to scout a token inline. Read-only: the button only opens the report, nothing is signed.
import { scout, MINT_RE } from "../../../../lib/scout.js";
import { verdict } from "../../../../lib/flags.js";
import { limiter, ipOf } from "../../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Scouts are not cheap; the CDN cache absorbs repeats, this caps one visitor's cache misses.
const allow = limiter({ perHour: 120, perDay: 600, daily: 20000 });
const SITE = "https://scout.zerobots.network";
const H = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,PUT,OPTIONS", "access-control-allow-headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids", "access-control-expose-headers": "X-Action-Version, X-Blockchain-Ids", "x-action-version": "2.4", "x-blockchain-ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" };
const json = (b, s = 200) => Response.json(b, { status: s, headers: H });

export async function GET(req) {
  const mint = new URL(req.url).searchParams.get("mint");
  if (mint && MINT_RE.test(mint)) {
    if (allow(ipOf(req))) return json({ message: "Too many requests. Try again later." }, 429);
    const r = await scout(mint);
    if (!r.error) {
      const v = verdict(r.flags);
      const top = r.flags.filter((f) => f.level === "high" || f.level === "medium").slice(0, 3).map((f) => `• ${f.text}`).join("\n");
      return json({ type: "action", icon: `${SITE}/api/card?q=${mint}`, title: `${r.token.name} (${r.token.symbol}): ${v.text}`, description: `${r.score ? `Safety score ${r.score.score}/100.\n` : ""}${top || "No serious flags in the data checked."}`, label: "Open full report", links: { actions: [{ type: "external-link", label: "Open full report", href: `/api/actions/scout?mint=${mint}&go=1` }] } });
    }
  }
  return json({ type: "action", icon: `${SITE}/mark.png`, title: "Token Scout: is this Solana token safe to touch?", description: "Paste a token mint. Token Scout checks liquidity, LP, holders, the creator and whether it can be sold, with a source for every number.", label: "Scout", links: { actions: [{ type: "external-link", label: "Scout", href: "/api/actions/scout?mint={mint}&go=1", parameters: [{ name: "mint", label: "Token mint address", required: true }] }] } });
}

// The button: send the reader to the full report.
export async function POST(req) {
  const mint = new URL(req.url).searchParams.get("mint") || "";
  if (!MINT_RE.test(mint)) return json({ message: "Enter a valid Solana mint address." }, 400);
  return json({ type: "external-link", externalLink: `${SITE}/?q=${mint}` });
}
export const OPTIONS = () => new Response(null, { headers: H });
