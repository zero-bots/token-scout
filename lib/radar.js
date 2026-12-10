// Rug radar: the newest Solana pools, each given a quick check (one batch RPC call for all mints, one
// Jupiter sell quote each). Full checks run only when someone opens a token.
import { getJson, rpc, plan } from "./sources.js";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export async function radar(o = {}) {
  const p = plan();
  const r = await getJson(`${p.onchain}/networks/solana/new_pools?page=1&include=base_token`, { headers: p.headers, ...o, ttl: 5 * 60e3 });
  if (!r.ok) return { error: `New pools did not load (${r.status || "network"}).` };
  const toks = new Map((r.json.included || []).map((t) => [t.id, t.attributes]));
  const rows = [];
  for (const pool of r.json.data || []) {
    const a = pool.attributes, tid = pool.relationships?.base_token?.data?.id, t = toks.get(tid) || {};
    const mint = t.address || tid?.split("_")[1];
    if (!mint || mint === USDC || mint.startsWith("So1111") || rows.some((x) => x.mint === mint)) continue;
    rows.push({ mint, symbol: t.symbol || "?", name: t.name || "", image: t.image_url || null, pool: pool.attributes.address, dex: pool.relationships?.dex?.data?.id || null, liq: Number(a.reserve_in_usd || 0), age: (Date.now() - Date.parse(a.pool_created_at)) / 3600e3, buys: a.transactions?.h1?.buys ?? 0, sells: a.transactions?.h1?.sells ?? 0, price: Number(a.base_token_price_usd || 0) });
    if (rows.length >= 12) break;
  }
  const acc = await rpc("getMultipleAccounts", [rows.map((x) => x.mint), { encoding: "jsonParsed" }], { ...o, ttl: 5 * 60e3 });
  const vals = acc.json?.value || [];
  await Promise.all(rows.map(async (x, i) => {
    const info = vals[i]?.data?.parsed?.info;
    x.mintAuth = info ? !!info.mintAuthority : null; x.freezeAuth = info ? !!info.freezeAuthority : null;
    x.decimals = info?.decimals ?? null;
    if (x.price && x.decimals != null) {
      const q = await getJson(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${x.mint}&outputMint=${USDC}&amount=${BigInt(Math.floor((100 / x.price) * 10 ** x.decimals))}&slippageBps=1000`, { ...o, ttl: 5 * 60e3, tries: 1 });
      x.sell100 = q.ok && q.json?.outAmount ? Number(q.json.outAmount) / 1e6 : null;
    }
    const red = [];
    if (x.mintAuth) red.push("mint authority live");
    if (x.freezeAuth) red.push("freeze authority live");
    if (x.liq < 5000) red.push("liquidity under $5K");
    if (x.sell100 == null) red.push("no sell route for $100");
    else if (x.sell100 < 80) red.push(`selling $100 returns $${x.sell100.toFixed(0)}`);
    if (x.sells === 0 && x.buys > 5) red.push("buys but no sells in 1h");
    x.red = red;
    x.level = red.some((s) => /authority|no sell|no sells/.test(s)) ? "high" : red.length ? "medium" : "ok";
  }));
  const rank = { high: 0, medium: 1, ok: 2 };
  return { at: new Date().toISOString(), rows: rows.sort((a, b) => rank[a.level] - rank[b.level] || a.liq - b.liq) };
}
