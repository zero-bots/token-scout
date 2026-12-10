import { scout } from "../../../lib/scout.js";
import { templateMemo } from "../../../lib/memo.js";
import { limiter, ipOf } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const allow = limiter({ perHour: 120, perDay: 600, daily: Number(process.env.SCOUT_DAILY_MAX || 20000) });

export async function GET(req) {
  const q = new URL(req.url).searchParams.get("q") || "";
  const why = allow(ipOf(req));
  if (why) return Response.json({ error: why === "day" ? "Daily limit reached. Try again tomorrow." : "Too many checks from you this hour. Try again later." }, { status: 429 });
  const r = await scout(q);
  if (r.error) return Response.json(r, { status: r.busy ? 503 : 404 });
  return Response.json({ ...r, memo: templateMemo(r), memoBy: "template" });
}
