import { test } from "node:test";
import assert from "node:assert/strict";
import { scout, resolve } from "../lib/scout.js";
import { riskFlags, diff, verdict } from "../lib/flags.js";
import { checkGrounding, templateMemo, writeMemo } from "../lib/memo.js";

const MINT = "So1Scam11111111111111111111111111111111111";
const POOL = "Poo1111111111111111111111111111111111111111";
const day = 86400e3;

// A stub network: CoinGecko onchain + Solana RPC answers for a risky new token.
function stubFetch(over = {}) {
  return async (url, init) => {
    const ok = (json) => ({ ok: true, status: 200, json: async () => json });
    if (init?.method === "POST") {
      const { method } = JSON.parse(init.body);
      if (method === "getAccountInfo") return ok({ result: { value: { data: { program: "spl-token-2022", parsed: { type: "mint", info: { decimals: 6, supply: "1000000000000", mintAuthority: "Auth111", freezeAuthority: null, extensions: [{ extension: "permanentDelegate", state: {} }] } } } } } });
      if (method === "getTokenLargestAccounts") return over.rpc429 ? { ok: false, status: 429, json: async () => ({}) } : ok({ result: { value: [{ uiAmount: 600000 }, { uiAmount: 100000 }] } });
    }
    if (url.includes("/search/pools")) return ok({ data: [
      { attributes: { name: "SCAM / SOL", reserve_in_usd: "9000" }, relationships: { base_token: { data: { id: `solana_${MINT}` } } } },
      { attributes: { name: "SCAM / USDC", reserve_in_usd: "100" }, relationships: { base_token: { data: { id: "solana_Look2222222222222222222222222222222222" } } } },
    ] });
    if (url.endsWith(`/tokens/${MINT}`)) return ok({ data: { attributes: { name: "Scam", symbol: "SCAM", price_usd: "0.0123", market_cap_usd: null, fdv_usd: "12300", total_reserve_in_usd: "9000", volume_usd: { h24: "150000" } } } });
    if (url.endsWith(`/tokens/${MINT}/info`)) return ok({ data: { attributes: { gt_score: 12, holders: { count: 210, distribution_percentage: { top_10: "71.5" } }, is_honeypot: "unknown", developer_holding_percentage: "22" } } });
    if (url.includes(`/tokens/${MINT}/pools`)) return ok({ data: [{ attributes: { address: POOL, name: "SCAM / SOL", reserve_in_usd: "9000", pool_created_at: new Date(Date.now() - day / 2).toISOString(), volume_usd: { h24: "150000" }, transactions: { h24: { buys: 90, sells: 0 } }, price_change_percentage: { h24: "240" } }, relationships: { dex: { data: { id: "raydium" } } } }] });
    if (url.includes(`/pools/${POOL}/trades`)) return ok({ data: Array.from({ length: 25 }, (_, i) => ({ attributes: { kind: "buy", tx_from_address: `w${i % 4}` } })) });
    if (url.includes(`/pools/${POOL}/ohlcv`)) return ok({ data: { attributes: { ohlcv_list: [[3, 0, 0.02, 0, 0.0123, 0], [2, 0, 0, 0, 0.01, 0], [1, 0, 0, 0, 0.005, 0]] } } });
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test("resolve picks the deepest pool for a ticker and reports look-alikes", async () => {
  const r = await resolve("scam", { fetchImpl: stubFetch(), ttl: 0 });
  assert.equal(r.mint, MINT);
  assert.equal(r.lookalikes.length, 1);
});

test("scout numbers every fact with a source and flags the obvious risks", async () => {
  const r = await scout("scam", { fetchImpl: stubFetch({ rpc429: true }), ttl: 0, tries: 1 });
  assert.ok(!r.error, r.error);
  for (const f of r.facts) assert.match(f.id, /^F\d+$/), assert.ok(f.source.url.startsWith("https://"));
  assert.ok(r.facts.every((f) => !/x-cg|api_key|key=/i.test(f.source.url)), "no key in citations");
  const codes = r.flags.map((f) => f.code);
  for (const c of ["mint_authority", "permanent_delegate", "thin_liquidity", "concentrated", "new_pool", "no_sells", "no_sells_recent", "big_move", "volume_vs_liquidity", "dev_holding", "low_score", "lookalikes"]) assert.ok(codes.includes(c), `missing ${c}`);
  assert.ok(!codes.includes("freeze_authority"));
  assert.equal(verdict(r.flags).level, "high");
  // A failed source is skipped, not fatal, and shows in the trace.
  assert.ok(r.trace.some((t) => !t.ok && /Largest/.test(t.step)));
});

test("scout refuses addresses that are not mints", async () => {
  const f = async (url, init) => init?.method === "POST"
    ? { ok: true, status: 200, json: async () => ({ result: { value: { data: { program: "system", parsed: { type: "account" } } } } }) }
    : { ok: true, status: 200, json: async () => ({ data: { attributes: {} } }) };
  const r = await scout(MINT, { fetchImpl: f, ttl: 0 });
  assert.match(r.error, /not a token mint/);
});

test("grounding check rejects invented numbers and missing citations", async () => {
  const r = await scout("scam", { fetchImpl: stubFetch(), ttl: 0 });
  const F = Object.fromEntries(r.facts.map((f) => [f.key, f]));
  assert.ok(checkGrounding(`- Liquidity is ${F.liq.value} [${F.liq.id}]\nBottom line: careful.`, r).ok);
  assert.ok(!checkGrounding(`- Liquidity is $9.5K [${F.liq.id}]`, r).ok, "number not in facts");
  assert.ok(!checkGrounding(`- Liquidity is ${F.liq.value}`, r).ok, "no citation");
  assert.ok(!checkGrounding(`- Liquidity is ${F.liq.value} [F99]`, r).ok, "unknown id");
  assert.ok(checkGrounding(templateMemo(r), r).ok, "template memo is grounded");
  assert.ok(checkGrounding(`- ${F.change30.label}: ${F.change30.value} [${F.change30.id}]`, r).ok, "label wording like 30-day is allowed");
});

test("writeMemo retries once, then falls back to the template", async () => {
  const r = await scout("scam", { fetchImpl: stubFetch(), ttl: 0 });
  const F = Object.fromEntries(r.facts.map((f) => [f.key, f]));
  const replies = [`- Liquidity is $1M [${F.liq.id}]`, `- Liquidity is ${F.liq.value} [${F.liq.id}]\nBottom line: careful.`];
  let calls = 0;
  const good = { messages: { create: async () => ({ content: [{ type: "text", text: replies[calls++] }] }) } };
  const a = await writeMemo(r, good);
  assert.equal(a.attempts, 2); assert.notEqual(a.by, "template");
  const bad = { messages: { create: async () => ({ content: [{ type: "text", text: "- It will 10x by 2027 [F1]" }] }) } };
  const b = await writeMemo(r, bad);
  assert.equal(b.by, "template"); assert.ok(b.rejected.length);
  const none = await writeMemo(r, null);
  assert.equal(none.by, "template");
});

test("watch diff flags drops, new authorities and new serious risks", () => {
  const prev = { price: 1, liq: 100000, top10: 30, mintAuth: null, freezeAuth: null, high: [] };
  const now = { price: 0.7, liq: 40000, top10: 36, mintAuth: "X", freezeAuth: null, high: ["mint_authority"] };
  const d = diff(prev, now).map((x) => x.text).join(" | ");
  for (const s of ["Price down 30.0%", "Liquidity down 60.0%", "rose 6.0 points", "Mint authority appeared", "New serious risk: mint authority"]) assert.ok(d.includes(s), s);
  assert.deepEqual(diff(prev, { ...prev }), []);
});

test("rules leave a clean token alone", () => {
  const F = { price: { id: "F6", raw: 1, value: "$1.00" }, mintAuth: { id: "F1", raw: null }, freezeAuth: { id: "F2", raw: null }, liq: { id: "F3", raw: 5e6, value: "$5M" }, top10: { id: "F4", raw: 20, value: "20%" }, poolAge: { id: "F5", raw: 400 } };
  const f = riskFlags(F);
  assert.deepEqual(f.map((x) => x.code), ["authorities_revoked"]);
  assert.equal(verdict(f).level, "ok");
});

test("a rate-limited market source stops the scout instead of reporting no risks", async () => {
  const f = async (url, init) => init?.method === "POST"
    ? { ok: true, status: 200, json: async () => ({ result: { value: { data: { program: "spl-token", parsed: { type: "mint", info: { decimals: 6, supply: "1", mintAuthority: null, freezeAuthority: null } } } } } }) }
    : { ok: false, status: 429, json: async () => ({}) };
  const r = await scout(MINT, { fetchImpl: f, ttl: 0, tries: 1 });
  assert.match(r.error, /rate-limiting/);
});
