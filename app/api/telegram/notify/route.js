import { scout } from "../../../../lib/scout.js";
import { diff } from "../../../../lib/flags.js";
import { tg, enabled, signChat, SITE } from "../../../../lib/telegram.js";
import { limiter } from "../../../../lib/limit.js";
import { timingSafeEqual } from "node:crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const allow = limiter({ perHour: 40, perDay: 300, daily: 5000 });

// The page asks for an alert; the server re-scouts and computes the changes itself, so only real changes are sent.
export async function POST(req) {
  if (!enabled()) return Response.json({ sent: false, reason: "bot off" });
  const { chat, sig, mint, prev } = await req.json().catch(() => ({}));
  const good = signChat(String(chat || ""));
  if (!sig || sig.length !== good.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return Response.json({ sent: false }, { status: 403 });
  if (allow(String(chat))) return Response.json({ sent: false, reason: "limit" }, { status: 429 });
  const r = await scout(String(mint || ""));
  if (r.error) return Response.json({ sent: false });
  const changes = diff(prev, r.snapshot);
  if (!changes.length) return Response.json({ sent: false, reason: "no change" });
  const text = [`<b>${r.token.symbol}</b> changed:`, ...changes.map((c) => `${c.level === "high" ? "🔴" : "🟠"} ${c.text}`), `${SITE}/?q=${r.mint}`].join("\n");
  const out = await tg("sendMessage", { chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true });
  return Response.json({ sent: !!out.ok });
}
