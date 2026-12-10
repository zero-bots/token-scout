import { scout, MINT_RE } from "../../../lib/scout.js";
import { tg, enabled, botName, signChat, webhookSecret, summary, SITE } from "../../../lib/telegram.js";
import { limiter } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const seen = new Map();
const allow = limiter({ perHour: 30, perDay: 120, daily: 3000 });

// GET: is the bot on, and its username. GET ?setup=1 points the bot's webhook at this route (idempotent).
export async function GET(req) {
  if (!enabled()) return Response.json({ enabled: false });
  const username = await botName();
  if (new URL(req.url).searchParams.get("setup") === "1") {
    const r = await tg("setWebhook", { url: `${SITE}/api/telegram`, secret_token: webhookSecret(), allowed_updates: ["message"], drop_pending_updates: true });
    await tg("setMyCommands", { commands: [{ command: "scout", description: "Scout a Solana token: /scout <mint or ticker>" }, { command: "start", description: "Turn on watchlist alerts" }] });
    return Response.json({ enabled: true, username, webhook: !!r.ok });
  }
  return Response.json({ enabled: true, username });
}

export async function POST(req) {
  if (!enabled() || req.headers.get("x-telegram-bot-api-secret-token") !== webhookSecret()) return new Response("forbidden", { status: 403 });
  const u = await req.json().catch(() => null);
  const msg = u?.message, chat = msg?.chat?.id, text = String(msg?.text || "").trim();
  if (!chat || !text) return Response.json({ ok: true });
  const reply = (t) => tg("sendMessage", { chat_id: chat, text: t, parse_mode: "HTML", disable_web_page_preview: true });
  if (text.startsWith("/start")) {
    const link = `${SITE}/?tg=${chat}&sig=${signChat(String(chat))}`;
    await reply(`Token Scout alerts.\n\n1. Tap this link to connect this chat to your watchlist: ${link}\n2. Press Watch on any token. When something important changes (liquidity pulled, LP unlocked, creator selling, new serious risk) you get a message here while the page is open.\n\nOr send /scout &lt;mint or ticker&gt; any time.`);
    return Response.json({ ok: true });
  }
  // Group mode: a mint address pasted in a group gets a short report as a reply (once per mint per 10 min).
  const group = msg.chat.type === "group" || msg.chat.type === "supergroup";
  if (group && !text.startsWith("/")) {
    const found = text.match(/(?:^|[^1-9A-HJ-NP-Za-km-z])([1-9A-HJ-NP-Za-km-z]{32,44})(?![1-9A-HJ-NP-Za-km-z])/);
    const mint = found?.[1];
    if (!mint || !MINT_RE.test(mint)) return Response.json({ ok: true });
    const key = `${chat}:${mint}`;
    if (seen.has(key) && Date.now() - seen.get(key) < 10 * 60e3) return Response.json({ ok: true });
    seen.set(key, Date.now());
    if (allow(String(chat))) return Response.json({ ok: true });
    const r = await scout(mint);
    if (!r.error) await tg("sendMessage", { chat_id: chat, text: summary(r), parse_mode: "HTML", disable_web_page_preview: true, reply_parameters: { message_id: msg.message_id } });
    return Response.json({ ok: true });
  }
  const q = text.replace(/^\/scout(@\w+)?\s*/, "").trim();
  if (!q || (!MINT_RE.test(q) && q.length > 20)) { await reply("Send /scout followed by a Solana mint address or a ticker, e.g. /scout BONK"); return Response.json({ ok: true }); }
  if (allow(String(chat))) { await reply("Too many checks from this chat. Try again later."); return Response.json({ ok: true }); }
  const r = await scout(q);
  await reply(r.error ? `Could not scout that: ${r.error}` : summary(r));
  return Response.json({ ok: true });
}
