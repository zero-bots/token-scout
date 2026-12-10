import { walletTokens } from "../../../lib/wallet.js";
import { limiter, ipOf } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
const allow = limiter({ perHour: 60, perDay: 300, daily: 10000 });

export async function GET(req) {
  if (allow(ipOf(req))) return Response.json({ error: "Too many requests. Try again later." }, { status: 429 });
  const r = await walletTokens(new URL(req.url).searchParams.get("owner") || "");
  return Response.json(r, { status: r.error ? 400 : 200 });
}
