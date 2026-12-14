import { ImageResponse } from "next/og";
import { scout, MINT_RE } from "../../../lib/scout.js";
import { verdict } from "../../../lib/flags.js";
import { limiter, ipOf } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Scouts are not cheap; the CDN cache absorbs repeats, this caps one visitor's cache misses.
const allow = limiter({ perHour: 120, perDay: 600, daily: 20000 });
const COLOR = { high: "#FF6B5B", medium: "#FFB547", ok: "#C6F432", info: "#8A94A6" };

// The share picture: token, verdict, the top flags. Built from a fresh server-side scout.
export async function GET(req) {
  const q = new URL(req.url).searchParams.get("q") || "";
  if (!MINT_RE.test(q)) return new Response("bad mint", { status: 400 });
  if (allow(ipOf(req))) return new Response("rate limited", { status: 429 });
  const r = await scout(q);
  if (r.error) return new Response("not found", { status: 404 });
  const v = verdict(r.flags);
  const flags = r.flags.filter((f) => f.level !== "info").slice(0, 4);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0A0C0F", color: "#E8ECF1", padding: 56, fontSize: 30 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          {r.token.image && <img src={r.token.image} width={72} height={72} style={{ borderRadius: 36 }} />}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 52, fontWeight: 700 }}>{`${r.token.name} (${r.token.symbol})`.slice(0, 40)}</div>
            <div style={{ fontSize: 24, color: "#8A94A6" }}>{`${r.mint.slice(0, 6)}…${r.mint.slice(-6)} · Solana`}</div>
          </div>
        </div>
        <div style={{ display: "flex", marginTop: 36, padding: "10px 22px", borderRadius: 999, border: `3px solid ${COLOR[v.level] || COLOR.info}`, color: COLOR[v.level] || COLOR.info, alignSelf: "flex-start", fontSize: 34, fontWeight: 700 }}>{v.text}</div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 30, gap: 14 }}>
          {flags.map((f, i) => (
            <div key={i} style={{ display: "flex", gap: 14 }}>
              <div style={{ width: 16, height: 16, borderRadius: 8, marginTop: 12, background: COLOR[f.level] }} />
              <div style={{ display: "flex", flex: 1 }}>{f.text.length > 90 ? `${f.text.slice(0, 88)}…` : f.text}</div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", marginTop: "auto", justifyContent: "space-between", fontSize: 24, color: "#8A94A6" }}>
          <div>Token Scout by ZeroBots · scout.zerobots.network</div>
          <div>Data: CoinGecko · Solana · Jupiter</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "cache-control": "public, s-maxage=900, stale-while-revalidate=3600" } },
  );
}
