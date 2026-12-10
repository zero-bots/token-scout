// The scout: given a Solana mint or a ticker, gather the evidence, number every fact with its
// source, and derive risk flags from rules (not from the model). Every step goes in the trace.
import { getJson, rpc, plan, PUBLIC_ONCHAIN, PUBLIC_COINS } from "./sources.js";
import { riskFlags } from "./flags.js";

export const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const n = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export function fmtUsd(v) {
  if (v == null) return "n/a";
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  if (a >= 1) return `$${v.toFixed(2)}`;
  if (a === 0) return "$0";
  return `$${v.toFixed(Math.min(14, Math.ceil(-Math.log10(a)) + 2))}`; // no exponent notation for tiny prices
}
export const fmtPct = (v, d = 1) => (v == null ? "n/a" : `${v.toFixed(d)}%`);
export const fmtNum = (v) => (v == null ? "n/a" : v.toLocaleString("en-US", { maximumFractionDigits: 0 }));
const ageDays = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 86400e3 : null);

const SRC = {
  token: (m) => ({ name: "CoinGecko onchain (GeckoTerminal) · Token Data", url: `${PUBLIC_ONCHAIN}/networks/solana/tokens/${m}` }),
  info: (m) => ({ name: "CoinGecko onchain (GeckoTerminal) · Token Info", url: `${PUBLIC_ONCHAIN}/networks/solana/tokens/${m}/info` }),
  pools: (m) => ({ name: "CoinGecko onchain (GeckoTerminal) · Top Pools", url: `${PUBLIC_ONCHAIN}/networks/solana/tokens/${m}/pools` }),
  pool: (p) => ({ name: "CoinGecko onchain (GeckoTerminal) · Pool", url: `${PUBLIC_ONCHAIN}/networks/solana/pools/${p}` }),
  trades: (p) => ({ name: "CoinGecko onchain (GeckoTerminal) · Trades", url: `${PUBLIC_ONCHAIN}/networks/solana/pools/${p}/trades` }),
  ohlcv: (p) => ({ name: "CoinGecko onchain (GeckoTerminal) · Pool OHLCV (day)", url: `${PUBLIC_ONCHAIN}/networks/solana/pools/${p}/ohlcv/day?limit=30` }),
  holders: (m) => ({ name: "CoinGecko onchain · Top Token Holders", url: `https://www.geckoterminal.com/solana/tokens/${m}` }),
  coin: (id) => ({ name: "CoinGecko · Coin Data", url: `https://www.coingecko.com/en/coins/${id}` }),
  markets: (cat) => ({ name: "CoinGecko · Coins Markets by category", url: `${PUBLIC_COINS}/coins/markets?vs_currency=usd&category=${cat}&per_page=6` }),
  rpcMint: (m) => ({ name: "Solana RPC · getAccountInfo (mint)", url: `https://explorer.solana.com/address/${m}` }),
  rpcLargest: (m) => ({ name: "Solana RPC · getTokenLargestAccounts", url: `https://explorer.solana.com/address/${m}/largest` }),
};

/** Turn a ticker or name into a mint with CoinGecko onchain pool search; also returns look-alikes. */
export async function resolve(q, o = {}) {
  const query = String(q || "").trim();
  if (MINT_RE.test(query)) return { mint: query, lookalikes: [] };
  if (!query || query.length > 40) return { error: "Enter a Solana token mint address or a ticker." };
  const p = plan();
  const r = await getJson(`${p.onchain}/search/pools?query=${encodeURIComponent(query)}&network=solana`, { headers: p.headers, ...o });
  if (!r.ok) return { error: `Search failed (${r.status || "network"}). Try the mint address.` };
  const byToken = new Map();
  for (const pool of r.json.data || []) {
    const id = pool.relationships?.base_token?.data?.id || "";
    const mint = id.replace(/^solana_/, "");
    const name = String(pool.attributes?.name || "").split(" / ")[0];
    const t = byToken.get(mint) || { mint, symbol: name, reserve: 0, pools: 0 };
    t.reserve += n(pool.attributes?.reserve_in_usd) || 0; t.pools++;
    byToken.set(mint, t);
  }
  const ranked = [...byToken.values()].filter((t) => MINT_RE.test(t.mint)).sort((a, b) => b.reserve - a.reserve);
  const sym = query.toLowerCase();
  const matching = ranked.filter((t) => t.symbol.toLowerCase() === sym);
  const pick = matching[0] || ranked[0];
  if (!pick) return { error: `No Solana pools found for "${query}".` };
  return { mint: pick.mint, lookalikes: matching.slice(1, 6) };
}

// shortcut: the category list changes rarely; it is cached for 6 h per instance.
async function categoryId(name, p, o) {
  const r = await getJson(`${p.coins}/coins/categories/list`, { headers: p.headers, ttl: 6 * 3600e3, ...o });
  return r.ok ? (r.json.find((c) => c.name === name)?.category_id || null) : null;
}

/**
 * Run the full scout for one token. Returns { mint, token, facts, flags, trace, snapshot, comparables, pools }.
 * :param q: a mint address or a ticker.
 */
export async function scout(q, o = {}) {
  const trace = [];
  const step = async (name, src, fn) => {
    const t0 = Date.now();
    const r = await fn();
    trace.push({ step: name, source: src, ok: !!r?.ok, status: r?.status ?? 0, ms: Date.now() - t0, cached: !!r?.cached });
    return r;
  };
  const p = plan();
  const res = await resolve(q, o);
  trace.push({ step: "Resolve input", source: MINT_RE.test(String(q).trim()) ? "address given" : "CoinGecko onchain · Search Pools", ok: !res.error, status: res.error ? 404 : 200, ms: 0 });
  if (res.error) return { error: res.error, trace };
  const m = res.mint;
  const H = { headers: p.headers, ...o };

  // Round 1: everything that only needs the mint, in parallel.
  const [tok, info, pools, mintAcc, largest, holders] = await Promise.all([
    step("Token price, FDV, market cap, volume", SRC.token(m).name, () => getJson(`${p.onchain}/networks/solana/tokens/${m}`, H)),
    step("Token info: score, holders, authorities", SRC.info(m).name, () => getJson(`${p.onchain}/networks/solana/tokens/${m}/info`, H)),
    step("Top pools and liquidity", SRC.pools(m).name, () => getJson(`${p.onchain}/networks/solana/tokens/${m}/pools?page=1`, H)),
    step("Mint account on Solana (authorities, supply, extensions)", SRC.rpcMint(m).name, () => rpc("getAccountInfo", [m, { encoding: "jsonParsed" }], o)),
    step("Largest token accounts on Solana", SRC.rpcLargest(m).name, () => rpc("getTokenLargestAccounts", [m], o)),
    p.name === "public" ? Promise.resolve(null)
      : step("Top holders (CoinGecko)", SRC.holders(m).name, () => getJson(`${p.onchain}/networks/solana/tokens/${m}/top_holders`, H)),
  ]);
  const ta = tok?.ok ? tok.json.data?.attributes || {} : null;
  const ia = info?.ok ? info.json.data?.attributes || {} : null;
  // A rate-limited market source must not read as "no risks": stop and say so.
  if (!ta && !ia && [tok, info].some((r) => r?.status === 429)) return { error: "CoinGecko is rate-limiting this demo right now. Try again in a minute.", busy: true, trace };
  if (!ta && !ia && !mintAcc?.json) return { error: "No data for this address. Is it a Solana token mint?", trace };
  const parsed = mintAcc?.json?.value?.data?.parsed;
  if (mintAcc?.ok && mintAcc.json?.value && parsed?.type !== "mint") return { error: "This address is not a token mint (it may be a wallet or a pool).", trace };

  const poolList = (pools?.ok ? pools.json.data || [] : []).map((x) => ({
    address: x.attributes.address, name: x.attributes.name, dex: x.relationships?.dex?.data?.id || "",
    reserve: n(x.attributes.reserve_in_usd), created: x.attributes.pool_created_at,
    vol24: n(x.attributes.volume_usd?.h24), tx24: x.attributes.transactions?.h24 || null,
    change24: n(x.attributes.price_change_percentage?.h24),
    locked: n(x.attributes.locked_liquidity_percentage),
  })).sort((a, b) => (b.reserve || 0) - (a.reserve || 0));
  const top = poolList[0];

  // Round 2: depends on round 1 (top pool, CoinGecko listing).
  const cgId = ta?.coingecko_coin_id || ia?.coingecko_coin_id || null;
  const [trades, ohlcv, coin] = await Promise.all([
    top ? step("Recent trades in the top pool", SRC.trades(top.address).name, () => getJson(`${p.onchain}/networks/solana/pools/${top.address}/trades`, H)) : null,
    top ? step("30-day price history (top pool)", SRC.ohlcv(top.address).name, () => getJson(`${p.onchain}/networks/solana/pools/${top.address}/ohlcv/day?limit=30`, H)) : null,
    cgId ? step("CoinGecko listing and categories", SRC.coin(cgId).name, () => getJson(`${p.coins}/coins/${cgId}?localization=false&tickers=false&community_data=false&developer_data=false`, H)) : null,
  ]);
  let comparables = [], catName = null, catId = null;
  const cats = coin?.ok ? (coin.json.categories || []).filter((c) => c && !/ecosystem|portfolio|alleged/i.test(c)) : [];
  if (cats.length) {
    catName = cats.find((c) => /solana/i.test(c)) || cats[0]; // prefer a Solana peer group
    catId = await categoryId(catName, p, o);
    if (catId) {
      const mk = await step(`Comparables in "${catName}"`, SRC.markets(catId).name, () => getJson(`${p.coins}/coins/markets?vs_currency=usd&category=${catId}&per_page=6&order=market_cap_desc`, H));
      comparables = (mk?.ok ? mk.json : []).filter((c) => c.id !== cgId).slice(0, 5).map((c) => ({
        id: c.id, symbol: String(c.symbol).toUpperCase(), name: c.name, price: c.current_price, mcap: c.market_cap, vol: c.total_volume, change24: c.price_change_percentage_24h,
      }));
    }
  }

  // Facts: each numbered, formatted once, linked to its source. The memo may only use these.
  const facts = [];
  const fact = (key, label, value, raw, src) => { if (value != null && value !== "n/a") facts.push({ id: `F${facts.length + 1}`, key, label, value: String(value), raw, source: src }); };
  const sym = ta?.symbol || ia?.symbol || "?";
  const name = ta?.name || ia?.name || "Unknown token";
  const price = n(ta?.price_usd);
  fact("price", "Price", fmtUsd(price), price, SRC.token(m));
  fact("mcap", "Market cap", ta && n(ta.market_cap_usd) != null ? fmtUsd(n(ta.market_cap_usd)) : null, n(ta?.market_cap_usd), SRC.token(m));
  fact("fdv", "Fully diluted value", ta ? fmtUsd(n(ta.fdv_usd)) : null, n(ta?.fdv_usd), SRC.token(m));
  fact("vol24", "24h volume (all pools)", ta ? fmtUsd(n(ta.volume_usd?.h24)) : null, n(ta?.volume_usd?.h24), SRC.token(m));
  const liq = n(ta?.total_reserve_in_usd) ?? (poolList.length ? poolList.reduce((x, y) => x + (y.reserve || 0), 0) : null);
  fact("liq", "Total liquidity in pools", liq == null ? null : fmtUsd(liq), liq, ta?.total_reserve_in_usd != null ? SRC.token(m) : SRC.pools(m));
  if (top) {
    fact("topPool", "Largest pool", `${top.name} (${fmtUsd(top.reserve)})`, top.reserve, SRC.pool(top.address));
    const age = ageDays(top.created);
    fact("poolAge", "Largest pool age", age == null ? null : age < 1 / 24 ? "under 1 hour" : age < 1 ? `${Math.round(age * 24)} hours` : `${Math.round(age)} days`, age, SRC.pool(top.address));
    if (top.change24 != null) fact("change24", "24h price change (largest pool)", fmtPct(top.change24), top.change24, SRC.pool(top.address));
    if (top.tx24) fact("tx24", "24h buys / sells (largest pool)", `${fmtNum(top.tx24.buys)} / ${fmtNum(top.tx24.sells)}`, top.tx24, SRC.pool(top.address));
    if (top.locked != null) fact("locked", "Locked liquidity (largest pool)", fmtPct(top.locked, 0), top.locked, SRC.pool(top.address));
  }
  fact("pools", "Pools found", poolList.length ? String(poolList.length) : null, poolList.length, SRC.pools(m));
  if (ia) {
    fact("gtScore", "GeckoTerminal trust score", ia.gt_score != null ? `${Number(ia.gt_score).toFixed(0)}/100` : null, n(ia.gt_score), SRC.info(m));
    const hd = ia.holders;
    if (hd?.count != null) fact("holders", "Holders", fmtNum(n(hd.count)), n(hd.count), SRC.info(m));
    const t10 = n(hd?.distribution_percentage?.top_10);
    if (t10 != null) fact("top10", "Top 10 holders' share", fmtPct(t10), t10, SRC.info(m));
    if (ia.is_honeypot && ia.is_honeypot !== "unknown") fact("honeypot", "Honeypot check", String(ia.is_honeypot), ia.is_honeypot, SRC.info(m));
    const dev = n(ia.developer_holding_percentage);
    if (dev != null) fact("dev", "Developer wallet holds", fmtPct(dev), dev, SRC.info(m));
    fact("verified", "Listed on CoinGecko", cgId ? "yes" : "no", !!cgId, cgId ? SRC.coin(cgId) : SRC.info(m));
  }
  if (parsed?.info) {
    const i = parsed.info;
    fact("mintAuth", "Mint authority (onchain)", i.mintAuthority ? `live: ${i.mintAuthority}` : "none (revoked)", i.mintAuthority || null, SRC.rpcMint(m));
    fact("freezeAuth", "Freeze authority (onchain)", i.freezeAuthority ? `live: ${i.freezeAuthority}` : "none (revoked)", i.freezeAuthority || null, SRC.rpcMint(m));
    const prog = mintAcc.json.value.data.program;
    fact("program", "Token program", prog === "spl-token-2022" ? "Token-2022" : "SPL Token", prog, SRC.rpcMint(m));
    const ext = (i.extensions || []).map((e) => e.extension);
    if (ext.length) fact("ext", "Token-2022 extensions", ext.join(", "), i.extensions, SRC.rpcMint(m));
    const fee = (i.extensions || []).find((e) => e.extension === "transferFeeConfig")?.state?.newerTransferFee?.transferFeeBasisPoints;
    if (fee != null) fact("fee", "Transfer fee", fmtPct(fee / 100, 2), fee / 100, SRC.rpcMint(m));
    const supply = Number(i.supply) / 10 ** i.decimals;
    // Largest-accounts share: pools and exchanges also hold big accounts, so this reads high for liquid tokens.
    const big = largest?.ok ? largest.json?.value || [] : [];
    if (big.length && supply > 0) {
      const s10 = big.slice(0, 10).reduce((a, b) => a + Number(b.uiAmount || 0), 0) / supply * 100;
      fact("rpcTop10", "Largest 10 token accounts' share (includes pools)", fmtPct(s10), s10, SRC.rpcLargest(m));
    }
  }
  const hl = holders?.ok ? holders.json?.data?.attributes?.holders || [] : [];
  if (hl.length) {
    const s = hl.slice(0, 10).reduce((a, h) => a + (n(h.percentage) || 0), 0);
    fact("cgTop10", "Top 10 holders' share (CoinGecko holders)", fmtPct(s), s, SRC.holders(m));
  }
  const tl = trades?.ok ? trades.json.data || [] : [];
  if (tl.length) {
    const buys = tl.filter((t) => t.attributes.kind === "buy").length;
    const traders = new Set(tl.map((t) => t.attributes.tx_from_address)).size;
    fact("recentTrades", `Last ${tl.length} trades: buys / sells`, `${buys} / ${tl.length - buys}`, { buys, sells: tl.length - buys }, SRC.trades(top.address));
    fact("recentTraders", `Distinct wallets in last ${tl.length} trades`, String(traders), traders, SRC.trades(top.address));
  }
  const candles = ohlcv?.ok ? ohlcv.json.data?.attributes?.ohlcv_list || [] : [];
  if (candles.length > 1) {
    const close = candles.map((c) => c[4]).reverse();
    const ch = (close.at(-1) / close[0] - 1) * 100;
    fact("change30", `${candles.length}-day price change`, fmtPct(ch), ch, SRC.ohlcv(top.address));
    const hi = Math.max(...candles.map((c) => c[2]));
    fact("fromHigh", `Below ${candles.length}-day high`, fmtPct((1 - close.at(-1) / hi) * 100), (1 - close.at(-1) / hi) * 100, SRC.ohlcv(top.address));
  }
  if (catName) fact("category", "CoinGecko category", catName, catId, SRC.coin(cgId));
  if (res.lookalikes.length) fact("lookalikes", "Other Solana tokens using this ticker", String(res.lookalikes.length), res.lookalikes, { name: "CoinGecko onchain · Search Pools", url: `${PUBLIC_ONCHAIN}/search/pools?query=${encodeURIComponent(String(q).trim())}&network=solana` });

  const F = Object.fromEntries(facts.map((f) => [f.key, f]));
  const flags = riskFlags(F);
  const snapshot = {
    at: new Date().toISOString(), price, liq, gtScore: F.gtScore?.raw ?? null, top10: F.top10?.raw ?? null, holders: F.holders?.raw ?? null,
    mintAuth: F.mintAuth ? F.mintAuth.raw : undefined, freezeAuth: F.freezeAuth ? F.freezeAuth.raw : undefined,
    high: flags.filter((f) => f.level === "high").map((f) => f.code),
  };
  return {
    mint: m, plan: p.name,
    token: { name, symbol: sym, image: ia?.image_url || ta?.image_url || null, coingeckoId: cgId, gtVerified: !!ia?.gt_verified, websites: ia?.websites || [], twitter: ia?.twitter_handle || null },
    facts, flags, trace, snapshot, comparables, pools: poolList.slice(0, 5), lookalikes: res.lookalikes,
    chart: candles.map((c) => [c[0], c[4]]).reverse(),
  };
}
