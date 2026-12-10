// A small MCP server (stateless Streamable HTTP, JSON responses) so other agents can call Token Scout.
// Add it in a client as: { "url": "https://scout.zerobots.network/api/mcp" }
import { scout } from "../../../lib/scout.js";
import { verdict } from "../../../lib/flags.js";
import { limiter, ipOf } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const allow = limiter({ perHour: 60, perDay: 300, daily: 5000 });
const TOOLS = [{
  name: "scout_token",
  description: "Due diligence on a Solana token: market and onchain data from CoinGecko, the mint on Solana, holder wallets, LP status, creator wallet, sell quotes. Returns a verdict, risk flags and numbered facts, each with its source URL.",
  inputSchema: { type: "object", properties: { token: { type: "string", description: "Solana mint address or a ticker like BONK" } }, required: ["token"] },
}];
const ok = (id, result) => Response.json({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => Response.json({ jsonrpc: "2.0", id, error: { code, message } });

export async function POST(req) {
  const m = await req.json().catch(() => null);
  if (!m || Array.isArray(m)) return fail(null, -32600, "Send one JSON-RPC request");
  if (m.id === undefined) return new Response(null, { status: 202 }); // notification
  if (m.method === "initialize") return ok(m.id, { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "token-scout", version: "1.0.0" } });
  if (m.method === "ping") return ok(m.id, {});
  if (m.method === "tools/list") return ok(m.id, { tools: TOOLS });
  if (m.method === "tools/call") {
    if (m.params?.name !== "scout_token") return fail(m.id, -32602, "Unknown tool");
    if (allow(ipOf(req))) return ok(m.id, { isError: true, content: [{ type: "text", text: "Rate limit reached. Try later." }] });
    const r = await scout(String(m.params?.arguments?.token || ""));
    if (r.error) return ok(m.id, { isError: true, content: [{ type: "text", text: r.error }] });
    const out = { token: r.token, mint: r.mint, verdict: verdict(r.flags), flags: r.flags, facts: r.facts.map(({ id, label, value, source }) => ({ id, label, value, source })), report: `https://scout.zerobots.network/?q=${r.mint}` };
    return ok(m.id, { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
  }
  return fail(m.id, -32601, "Method not found");
}
export const GET = () => new Response("Token Scout MCP server. POST JSON-RPC here.", { status: 405, headers: { allow: "POST" } });
