import { scout, MINT_RE } from "../../../lib/scout.js";
import { verdict } from "../../../lib/flags.js";
import { limiter, ipOf } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Scouts are not cheap; the CDN cache absorbs repeats, this caps one visitor's cache misses.
const allow = limiter({ perHour: 120, perDay: 600, daily: 20000 });
const COLOR = { high: "#FF6B5A", medium: "#FFC24B", ok: "#C6FF3D" };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// "Scanned by Token Scout" badge: <a href="https://scout.zerobots.network/?q=MINT"><img src="https://scout.zerobots.network/api/badge?q=MINT"></a>
export async function GET(req) {
  const q = new URL(req.url).searchParams.get("q") || "";
  if (!MINT_RE.test(q)) return new Response("bad mint", { status: 400 });
  if (allow(ipOf(req))) return new Response("rate limited", { status: 429 });
  const r = await scout(q);
  const v = r.error ? { level: "medium", text: "not found" } : verdict(r.flags);
  const right = r.error ? v.text : `${v.text}${r.score ? ` · ${r.score.score}/100` : ""}`;
  const lw = 152, rw = 16 + right.length * 7.2, w = lw + rw;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="24" role="img" aria-label="Token Scout: ${esc(right)}"><title>Token Scout: ${esc(right)}</title><rect width="${w}" height="24" rx="6" fill="#0A0C0F"/><rect x="${lw}" width="${rw}" height="24" rx="6" fill="${COLOR[v.level] || COLOR.medium}"/><rect x="${lw}" width="8" height="24" fill="${COLOR[v.level] || COLOR.medium}"/><g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11"><text x="10" y="16" fill="#F2F4F7">Scanned by Token Scout</text><text x="${lw + 7}" y="16" fill="#0A0C0F" font-weight="bold">${esc(right)}</text></g></svg>`;
  return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, s-maxage=1800, stale-while-revalidate=86400" } });
}
