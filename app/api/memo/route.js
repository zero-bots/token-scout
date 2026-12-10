import Anthropic from "@anthropic-ai/sdk";
import { scout } from "../../../lib/scout.js";
import { writeMemo } from "../../../lib/memo.js";
import { limiter, ipOf } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 45;
// ~$0.001 a memo with Haiku; 500 a day is about $0.50.
const allow = limiter({ perHour: 20, perDay: 60, daily: Number(process.env.MEMO_DAILY_MAX || 500) });
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;

// The memo is rebuilt from a fresh server-side scout (cached 60 s), never from facts the browser sends.
export async function POST(req) {
  const { q, lang } = await req.json().catch(() => ({}));
  const r = await scout(String(q || ""));
  if (r.error) return Response.json(r, { status: 404 });
  const use = client && !allow(ipOf(req)) ? client : null;
  const out = await writeMemo(r, use, typeof lang === "string" ? lang.slice(0, 2) : "en");
  return Response.json({ ...out, limited: !!client && !use });
}
