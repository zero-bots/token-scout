// Read-only wallet view: which tokens a Solana wallet holds (Solana RPC) and what they are worth
// (CoinGecko onchain multi-token prices). Nothing is signed; only the public address is used.
import { getJson, rpc, plan, PUBLIC_ONCHAIN } from "./sources.js";
import { MINT_RE } from "./scout.js";

const PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];

export async function walletTokens(owner, o = {}) {
  if (!MINT_RE.test(owner || "")) return { error: "Not a Solana address." };
  const lists = await Promise.all(PROGRAMS.map((pid) => rpc("getTokenAccountsByOwner", [owner, { programId: pid }, { encoding: "jsonParsed" }], o)));
  if (lists.every((l) => !l.ok)) return { error: "Solana RPC did not answer. Try again." };
  const held = new Map();
  for (const l of lists) for (const a of l.json?.value || []) {
    const i = a.account?.data?.parsed?.info;
    const amt = Number(i?.tokenAmount?.uiAmount || 0);
    if (i?.mint && amt > 0) held.set(i.mint, (held.get(i.mint) || 0) + amt);
  }
  const mints = [...held.keys()].slice(0, 30); // shortcut: first 30 mints only (one multi-token call); page through if wallets get bigger
  if (!mints.length) return { owner, tokens: [] };
  const p = plan();
  const r = await getJson(`${p.onchain}/networks/solana/tokens/multi/${mints.join(",")}`, { headers: p.headers, ...o });
  const info = new Map((r.ok ? r.json.data || [] : []).map((t) => [t.attributes.address, t.attributes]));
  const tokens = mints.map((m) => {
    const a = info.get(m) || {};
    const price = a.price_usd != null ? Number(a.price_usd) : null;
    return { mint: m, symbol: a.symbol || "?", name: a.name || "Unknown", amount: held.get(m), price, value: price != null ? price * held.get(m) : null };
  }).sort((a, b) => (b.value || 0) - (a.value || 0));
  return { owner, tokens, source: { name: "Solana RPC + CoinGecko onchain · Tokens Data", url: `${PUBLIC_ONCHAIN}/networks/solana/tokens/multi/${mints.slice(0, 5).join(",")}` } };
}
