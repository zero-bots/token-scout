// Telegram alert bot helpers. The token stays in the server env (TELEGRAM_BOT_TOKEN); chat links are
// signed with an HMAC of it, so the notify route only messages chats that started the bot themselves.
import { createHmac } from "node:crypto";
import { verdict } from "./flags.js";

const TOKEN = () => process.env.TELEGRAM_BOT_TOKEN || "";
export const enabled = () => !!TOKEN();
const mac = (s) => createHmac("sha256", TOKEN()).update(s).digest("hex");
export const signChat = (chat) => mac(`chat:${chat}`).slice(0, 24);
export const webhookSecret = () => mac("webhook").slice(0, 48);
export const SITE = "https://scout.zerobots.network";

export async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN()}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(8000) }).catch(() => null);
  return r ? r.json().catch(() => ({ ok: false })) : { ok: false };
}

let me = null;
export async function botName() {
  if (!enabled()) return null;
  if (!me) { const r = await tg("getMe"); if (r.ok) me = r.result.username; }
  return me;
}

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
/** A short scout summary for a chat message (HTML parse mode). */
export function summary(r) {
  const v = verdict(r.flags);
  const top = r.flags.filter((f) => f.level === "high" || f.level === "medium").slice(0, 4);
  return [`<b>${esc(r.token.name)} (${esc(r.token.symbol)})</b>: ${esc(v.text)}`, ...top.map((f) => `${f.level === "high" ? "🔴" : "🟠"} ${esc(f.text)}`), `${SITE}/?q=${r.mint}`].join("\n");
}
