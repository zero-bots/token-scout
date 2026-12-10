// The scout: given a Solana mint or a ticker, gather the evidence, number every fact with its
// source, and derive risk flags from rules (not from the model). Every step goes in the trace.
import { getJson, rpc, plan, PUBLIC_ONCHAIN, PUBLIC_COINS } from "./sources.js";
import { riskFlags } from "./flags.js";
import { clusters, lpStatus, sellQuote, metadata } from "./deep.js";
import { b58encode } from "./solana.js";
import { riskScore, devOutcomes, snipersExit, metaHistory, whaleMoves, community, lpTimeline, isSkip, CEX } from "./more.js";
import { sellImpact, simulateSell, devWallet, holdersChart, topTraders, washStats, copycat, socials, hookProgram } from "./extra.js";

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
  holderWallets: (m) => ({ name: "Solana RPC · holder wallets' first transactions", url: `https://solscan.io/token/${m}#holders` }),
  wallet: (w) => ({ name: "Solana RPC · wallet history", url: `https://solscan.io/account/${w}` }),
  block: (s) => ({ name: "Solana RPC · block", url: `https://solscan.io/block/${s}` }),
  lp: (lp) => ({ name: "Solana RPC · LP mint and its holders", url: `https://solscan.io/token/${lp}#holders` }),
  poolAcc: (p) => ({ name: "Solana RPC · pool account", url: `https://solscan.io/account/${p}` }),
  jup: (m) => ({ name: "Jupiter quote API (buy, then sell back)", url: `https://jup.ag/swap/SOL-${m}` }),
  meta: (m) => ({ name: "Solana RPC · token metadata account", url: `https://solscan.io/token/${m}#metadata` }),
};

/** The holder list for clustering: CoinGecko top holders, else the largest accounts, else (small tokens) every token account. */
async function holderList(m, parsedAcc, holdersRes, largestRes, holderCount, o) {
  const supply = parsedAcc ? Number(parsedAcc.data.parsed.info.supply) : 0;
  const hl = holdersRes?.ok ? holdersRes.json?.data?.attributes?.holders || [] : [];
  if (hl.length) return { from: "CoinGecko top holders", list: hl.slice(0, 20).map((h) => ({ owner: h.address, pct: n(h.percentage), label: h.label || null })).filter((h) => MINT_RE.test(h.owner || "")) };
  const big = largestRes?.ok ? largestRes.json?.value || [] : [];
  if (big.length && supply) {
    const ta = await rpc("getMultipleAccounts", [big.map((b) => b.address), { encoding: "jsonParsed" }], o);
    const own = (ta.json?.value || []).map((x) => x?.data?.parsed?.info?.owner);
    return { from: "Solana RPC largest accounts", list: big.map((b, i) => ({ owner: own[i], tokenAccount: b.address, pct: Number(b.amount) / supply * 100 })).filter((h) => h.owner) };
  }
  // shortcut: scanning every token account only works for small tokens; skipped above 5000 holders.
  if (parsedAcc?.owner && supply && holderCount != null && holderCount < 5000) {
    const prog = parsedAcc.owner;
    const g = await rpc("getProgramAccounts", [prog, { encoding: "base64", dataSlice: { offset: 32, length: 40 }, filters: [...(prog.startsWith("Tokenkeg") ? [{ dataSize: 165 }] : []), { memcmp: { offset: 0, bytes: m } }] }], { ...o, timeout: 12000, tries: 1 });
    const rows = (g.ok ? g.json || [] : []).map((a) => { const b = Buffer.from(a.account.data[0], "base64"); return { tokenAccount: a.pubkey, owner: b58encode(b.subarray(0, 32)), amt: Number(b.readBigUInt64LE(32)) }; });
    return { from: "Solana RPC token accounts", list: rows.filter((r) => r.amt > 0).sort((a, b) => b.amt - a.amt).slice(0, 20).map((r) => ({ owner: r.owner, tokenAccount: r.tokenAccount, pct: r.amt / supply * 100 })) };
  }
  return { from: null, list: [] };
}

/** Turn a ticker or name into a mint with CoinGecko onchain pool search; also returns look-alikes. */
export async function resolve(q, o = {}) {
  const query = String(q || "").trim();
  if (MINT_RE.test(query)) return { mint: query, lookalikes: [] };
  if (!query || query.length > 40) return { error: "Enter a Solana token mint address or a ticker." };
  const p = plan();
  const [r, list] = await Promise.all([
    getJson(`${p.onchain}/search/pools?query=${encodeURIComponent(query)}&network=solana`, { headers: p.headers, ...o }),
    getJson(`${p.coins}/coins/list?include_platform=true`, { headers: p.headers, ...o, ttl: 6 * 3600e3, timeout: 15000 }),
  ]);
  // The paid search endpoint sometimes times out (408); the public GeckoTerminal search is the same data.
  const rr = r.ok || p.name === "public" ? r : await getJson(`${PUBLIC_ONCHAIN}/search/pools?query=${encodeURIComponent(query)}&network=solana`, o);
  if (!rr.ok) return { error: `Search failed (${rr.status || "network"}). Try the mint address.` };
  const byToken = new Map();
  for (const pool of rr.json.data || []) {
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
  // Fake tickers can out-rank the real token in pool search; a CoinGecko-listed Solana mint with that symbol wins.
  const coins = list.ok ? list.json.filter((c) => c.symbol?.toLowerCase() === sym && c.platforms?.solana) : [];
  let top = coins[0];
  if (coins.length > 1) {
    // Several listed coins share the ticker: take the largest by market cap.
    const mk = await getJson(`${p.coins}/coins/markets?vs_currency=usd&ids=${coins.slice(0, 50).map((c) => c.id).join(",")}`, { headers: p.headers, ...o, ttl: 600e3 });
    const best = mk.ok ? [...mk.json].sort((a, b) => (b.market_cap || 0) - (a.market_cap || 0))[0] : null;
    top = (best && coins.find((c) => c.id === best.id)) || null;
  }
  const pick = (top && { mint: top.platforms.solana }) || matching[0] || ranked[0];
  if (!pick) return { error: `No Solana pools found for "${query}".` };
  return { mint: pick.mint, lookalikes: matching.filter((t) => t.mint !== pick.mint).slice(0, 5) };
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
    const r = await Promise.resolve().then(fn).catch((e) => ({ ok: false, status: 0, error: String(e?.message || e) })); // one failing check never stops a scout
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
  const holderCount = n(ia?.holders?.count);
  const deepP = Promise.all([
    step("Holder wallets: funders, age, first block", "Solana RPC · getSignaturesForAddress, getTransaction", async () => {
      const hl = await holderList(m, mintAcc?.json?.value, holders, largest, holderCount, o);
      const c = await clusters(m, hl.list, o);
      return { ...c, from: hl.from };
    }),
    top ? step("Liquidity pool LP: burned, locked or in a wallet", "Solana RPC · pool account, LP mint", () => lpStatus(top.address, o)) : null,
    step("Can it be sold? (Jupiter buy + sell quote)", "Jupiter quote API", () => sellQuote(m, o)),
    parsed?.type === "mint" ? step("Token metadata: can name and logo change", "Solana RPC · metadata account", () => metadata(m, parsed.info, o)) : null,
    parsed?.type === "mint" ? step("Creator wallet: launch bag, holding now, other launches", "Solana RPC · bonding curve, first transaction", () => devWallet(m, parsed.info.supply, o)) : null,
    step("Holder count, last 7 days", "CoinGecko onchain · Holders Chart", () => holdersChart(m, o)),
    step("Top traders by profit", "CoinGecko onchain · Top Traders", () => topTraders(m, o)),
    step("Copycat check against top 250 coins", "CoinGecko · Coins Markets + Coins List", () => copycat(m, ta?.symbol || ia?.symbol, ta?.name || ia?.name, cgId, o)),
    ia ? step("Website domain age and socials", "RDAP + CoinGecko onchain · Token Info", () => socials(ia, o)) : null,
    parsed?.type === "mint" ? step("First-block buyers: still holding or sold", "Solana RPC · the token's first transactions", () => snipersExit(m, o)) : null,
    parsed?.type === "mint" ? step("Metadata change history", "Solana RPC · metadata account history", () => metaHistory(m, o)) : null,
    ia || cgId ? step("Website, Telegram and GitHub", "Website, t.me public page, CoinGecko · Coin Data", () => community(ia, cgId, o)) : null,
    step("Transfer hook program", "Solana RPC · program account", () => hookProgram((parsed?.info?.extensions || []).find((e) => e.extension === "transferHook")?.state?.programId, o)),
  ]);
  const [trades, ohlcv, coin] = await Promise.all([
    top ? step("Recent trades in the top pool", SRC.trades(top.address).name, () => getJson(`${p.onchain}/networks/solana/pools/${top.address}/trades`, H)) : null,
    top ? step("30-day price history (top pool)", SRC.ohlcv(top.address).name, () => getJson(`${p.onchain}/networks/solana/pools/${top.address}/ohlcv/day?limit=30`, H)) : null,
    cgId ? step("CoinGecko listing and categories", SRC.coin(cgId).name, () => getJson(`${p.coins}/coins/${cgId}?localization=false&tickers=false&community_data=false&developer_data=false`, H)) : null,
  ]);
  const [cl, lp, sell, meta, dev, hchart, traders, copy, soc, snipe, mhist, comm, hook] = await deepP;
  // Needs the holder wallets: sell sizes (incl. the largest holder's bag) and a simulated real sell.
  const decimals = parsed?.info?.decimals, supplyUi = parsed?.info ? Number(parsed.info.supply) / 10 ** decimals : 0;
  const big1 = cl?.wallets?.find((w) => w.pct && !w.error);
  const bag = big1 && supplyUi ? { owner: big1.owner, amount: (big1.pct / 100) * supplyUi } : null;
  const [impact, devOut, whales, sim, lpt] = await Promise.all([
    step("Sell impact at $100 / $1K / $10K and the largest bag", "Jupiter quote API", () => sellImpact(m, n(ta?.price_usd), decimals, bag, o)),
    dev?.otherMints?.length ? step("What happened to the creator's other tokens", "CoinGecko onchain · Tokens Data (multi)", () => devOutcomes(dev.otherMints, o)) : null,
    cl?.wallets?.length ? step("Top holder moves in the last 24h", "Solana RPC · holder wallet history", () => whaleMoves(m, cl.wallets, n(ta?.price_usd), decimals, o)) : null,
    step("Simulated sell from a real holder wallet", "Jupiter swap API + Solana simulateTransaction", () => simulateSell(m, bag?.owner, bag ? bag.amount * 10 ** decimals : 0, o)),
    lp?.kind === "lp" ? step("Liquidity adds and removes (largest pool)", "Solana RPC · LP token history", () => lpTimeline(lp.lpMint, m, o)) : null,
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
  // The token total and the pool list update at different times; never show a total below the pools listed.
  const poolSum = poolList.length ? poolList.reduce((x, y) => x + (y.reserve || 0), 0) : null;
  const liq = n(ta?.total_reserve_in_usd) != null && poolSum != null ? Math.max(n(ta.total_reserve_in_usd), poolSum) : n(ta?.total_reserve_in_usd) ?? poolSum;
  fact("liq", "Total liquidity in pools", liq == null ? null : fmtUsd(liq), liq, ta?.total_reserve_in_usd != null ? SRC.token(m) : SRC.pools(m));
  if (top) {
    fact("topPool", "Largest pool", `${top.name} (${fmtUsd(top.reserve)})`, top.reserve, SRC.pool(top.address));
    const age = ageDays(top.created);
    fact("poolAge", "Largest pool age", age == null ? null : age < 1 / 24 ? "under 1 hour" : age < 1 ? `${Math.round(age * 24)} hour${Math.round(age * 24) === 1 ? "" : "s"}` : `${Math.round(age)} day${Math.round(age) === 1 ? "" : "s"}`, age, SRC.pool(top.address));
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
    const das = (i.extensions || []).find((e) => e.extension === "defaultAccountState")?.state?.accountState;
    if (das) fact("defaultState", "New token accounts start", das, das, SRC.rpcMint(m));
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
  // Holder wallets (clustering).
  if (cl?.ok && cl.checked) {
    fact("walletsChecked", "Top holder wallets checked", `${cl.checked} of ${cl.considered} (pools and programs skipped)`, cl.checked, SRC.holderWallets(m));
    const g = (k) => cl.groups.filter((x) => x.kind === k);
    const fg = g("funder").sort((a, b) => b.pct - a.pct)[0];
    if (fg) fact("cluster", "Largest group of top holders funded by one wallet", `${fg.wallets.length} wallet${fg.wallets.length === 1 ? " holds" : "s hold"} ${fmtPct(fg.pct)}${fg.busy ? " (funder is a busy wallet, maybe an exchange)" : ""}`, fg, SRC.wallet(fg.key));
    const f2 = g("funder2").sort((a, b) => b.pct - a.pct)[0];
    if (f2) fact("cluster2", "Top holders linked two funding steps back", `${f2.wallets.length} wallets hold ${fmtPct(f2.pct)}`, f2, SRC.wallet(f2.key));
    const bg = g("bundle").sort((a, b) => b.pct - a.pct)[0];
    if (bg) fact("bundle", "Top holders who got the token in the same block", `${bg.wallets.length} wallet${bg.wallets.length === 1 ? " holds" : "s hold"} ${fmtPct(bg.pct)}${bg.jito ? " (Jito bundle)" : ""}`, bg, SRC.block(bg.key));
    const eg = g("early")[0];
    if (eg) fact("early", "Top holders who got the token in its first 3 blocks", `${eg.wallets.length} wallet${eg.wallets.length === 1 ? " holds" : "s hold"} ${fmtPct(eg.pct)}`, eg, SRC.block(eg.key));
    const fr = g("fresh")[0];
    if (fr) fact("fresh", "Top holder wallets under 7 days old", `${fr.wallets.length} wallet${fr.wallets.length === 1 ? " holds" : "s hold"} ${fmtPct(fr.pct)}`, fr, SRC.holderWallets(m));
  }
  // LP of the largest pool.
  if (lp?.ok && top) {
    if (lp.kind === "lp") {
      fact("lpBurned", "LP tokens burned (largest pool)", fmtPct(lp.burned), lp.burned, SRC.lp(lp.lpMint));
      if (!lp.holdersUnread) {
        if (lp.locked > 0.05) fact("lpLocked", "LP locked in a locker (largest pool)", `${fmtPct(lp.locked)} (${[...new Set(lp.lockers.map((x) => x.name))].join(", ")})`, lp.locked, SRC.lp(lp.lpMint));
        const ul = lp.lockers.filter((x) => x.unlockAt).sort((a, b) => a.unlockAt - b.unlockAt)[0];
        if (ul) fact("lpUnlock", "Earliest LP unlock (Streamflow)", new Date(ul.unlockAt).toISOString().slice(0, 10), ul.unlockAt, SRC.wallet(ul.account));
        fact("lpWallet", "LP held by wallets: can be withdrawn (largest pool)", fmtPct(lp.wallet), lp.wallet, SRC.lp(lp.lpMint));
      } else fact("lpUnread", "LP not burned, holders not checked (largest pool)", fmtPct(lp.unknown), lp.unknown, SRC.lp(lp.lpMint));
    } else if (lp.kind === "positions") fact("lpKind", "Largest pool type", `${lp.dex}: liquidity positions, no LP token`, lp.kind, SRC.poolAcc(top.address));
    else if (lp.kind === "curve") fact("lpKind", "Largest pool type", `${lp.dex}: no LP, the creator cannot pull it`, lp.kind, SRC.poolAcc(top.address));
  }
  if (sell?.ok && !sell.skipped) {
    const v = sell.noBuyRoute ? "no buy route" : sell.noSellRoute ? "buy route found, no sell route" : `${sell.sol} SOL in, ${sell.back.toFixed(4)} SOL back (${fmtPct(-sell.loss)})`;
    fact("sell", "Buy then sell quote on Jupiter (not a simulated trade)", v, sell, SRC.jup(m));
  }
  if (impact?.ok && impact.rows.length) {
    for (const [k, row] of impact.rows.entries()) fact(`impact${k}`, `Selling ${row.label === "Largest holder's bag" ? `the largest holder's bag (${fmtUsd(row.usd)})` : row.label} now returns`, row.got == null ? "no route" : `${fmtUsd(row.got)} (${fmtPct(-row.loss)})`, row, SRC.jup(m));
  }
  if (sim?.ok && !sim.skipped && !sim.noRoute) fact("sim", "Simulated sell (1% of the largest holder's tokens)", sim.passed ? "succeeds" : sim.failed ? `fails: ${sim.hint || sim.error}` : `inconclusive (${sim.inconclusive})`, sim, SRC.wallet(sim.holder));
  if (dev?.ok && dev.found) {
    fact("devWallet", "Creator wallet", `${dev.creator} (from the ${dev.via})`, dev.creator, SRC.wallet(dev.creator));
    if (dev.holdsPct != null) fact("devHolds", "Creator holds now", fmtPct(dev.holdsPct, 2), dev.holdsPct, SRC.wallet(dev.creator));
    if (dev.initialPct) fact("devSold", "Creator sold of the launch bag", `${fmtPct(dev.soldPct)} (got ${fmtPct(dev.initialPct, 2)} at launch)`, dev.soldPct, SRC.wallet(dev.creator));
    if (dev.scanned) fact("devLaunches", `Tokens created by this wallet in its last ${dev.scanned} transactions`, String(dev.launches), dev.launches, SRC.wallet(dev.creator));
  }
  if (dev?.curveState) fact("curve", "pump.fun bonding curve", dev.curveState.complete ? "graduated to a DEX pool" : `not graduated yet (${dev.curveState.solRaised.toFixed(2)} SOL in the curve)`, dev.curveState, SRC.wallet(dev.creator || m));
  if (devOut?.ok && devOut.tokens.length) {
    const dead = devOut.tokens.filter((t) => t.outcome !== "still trading").length;
    fact("devOthers", "Creator's other tokens", `${dead} of ${devOut.tokens.length} dead or without a pool, ${devOut.tokens.length - dead} still trading`, { dead, total: devOut.tokens.length, tokens: devOut.tokens }, SRC.wallet(dev.creator));
  }
  if (snipe?.ok && snipe.wallets >= 2) fact("snipersExit", "First-block buyers who already sold out", `${snipe.exited} of ${snipe.wallets} wallets (together they still hold ${fmtPct(snipe.keptPct)} of what they bought)`, snipe, { name: "Solana RPC · first transactions of the mint", url: `https://solscan.io/token/${m}` });
  if (mhist?.ok && !mhist.none) fact("metaChanges", "Metadata updates after launch (name, symbol, logo)", mhist.changes ? `${mhist.changes} update(s), last on ${new Date(mhist.last).toISOString().slice(0, 10)}` : "none", mhist.changes, SRC.wallet(mhist.pda));
  if (lpt?.ok && lpt.events.length) {
    const rem = lpt.events.filter((e) => e.kind === "removed");
    fact("lpEvents", `Liquidity events in the last ${lpt.events.length} LP transactions`, `${lpt.events.filter((e) => e.kind === "added").length} added, ${rem.length} removed, ${lpt.events.filter((e) => e.kind === "burned").length} LP burns`, { removed: rem.length, removedPct: rem.reduce((a, e) => a + (e.pctOfNow || 0), 0), recent: rem.some((e) => Date.now() - e.at < 86400e3 && (e.pctOfNow || 0) >= 5) }, SRC.lp(lp.lpMint));
  }
  if (whales?.ok && whales.checked) {
    const outs = whales.moves.filter((x) => x.dir === "out"), cex = outs.filter((x) => x.cex);
    fact("whaleMoves", `Token moves by ${whales.checked} top holder wallets, last 24h`, `${outs.length} out, ${whales.moves.length - outs.length} in${cex.length ? `; ${cex.length} sent to exchanges (${[...new Set(cex.map((x) => x.cex))].join(", ")})` : ""}`, { outs: outs.length, cex: cex.length, cexUsd: cex.reduce((a, x) => a + (x.usd || 0), 0), names: [...new Set(cex.map((x) => x.cex))] }, SRC.holderWallets(m));
  }
  if (cl?.ok && cl.wallets?.length) {
    const real = cl.wallets.filter((w) => !w.error && !isSkip(w.owner)).sort((a, b) => b.pct - a.pct).slice(0, 10);
    if (real.length) fact("top10Real", `Top ${real.length} holder wallets' share (pools, programs, exchanges and burn left out)`, fmtPct(real.reduce((a, w) => a + w.pct, 0)), real.reduce((a, w) => a + w.pct, 0), SRC.holderWallets(m));
  }
  if (comm?.ok) {
    if (comm.site) fact("siteUp", "Website reachable", comm.site.up ? `yes (HTTP ${comm.site.status}${comm.site.https ? ", HTTPS" : ", no HTTPS"})` : "no answer", comm.site, { name: "Direct request to the website", url: comm.site.url });
    if (comm.telegram?.members != null) fact("tgMembers", `Telegram @${comm.telegram.handle} ${comm.telegram.kind || "members"}`, fmtNum(comm.telegram.members), comm.telegram.members, { name: "t.me public page", url: `https://t.me/${comm.telegram.handle}` });
    if (comm.github) fact("github", "GitHub listed", comm.github, comm.github, SRC.coin(cgId));
  }
  if (hchart?.ok && hchart.points.length > 1) {
    const a = hchart.points[0][1], b = hchart.points.at(-1)[1];
    fact("holders7d", "Holder count change, last 7 days", `${fmtNum(a)} → ${fmtNum(b)} (${fmtPct(a ? (b / a - 1) * 100 : 0)})`, { from: a, to: b }, { name: "CoinGecko onchain · Holders Chart", url: `https://www.geckoterminal.com/solana/tokens/${m}` });
  }
  const ws = washStats(tl);
  if (ws) fact("wash", `Share of the last ${ws.trades} trades made by the 3 busiest wallets`, `${fmtPct(ws.top3Share)} (${ws.roundTrippers} wallets both bought and sold)`, ws, SRC.trades(top.address));
  if (copy?.ok && copy.copy) fact("copycat", "Same ticker or name as a top coin", `${copy.copy.name} (${copy.copy.symbol}, rank ${copy.copy.rank})${copy.copy.solanaAddress ? `, whose Solana address is ${copy.copy.solanaAddress}` : ", which has no Solana address on CoinGecko"}`, copy.copy, SRC.coin(copy.copy.id));
  if (soc?.ok && ia) {
    if (soc.registered) fact("domainAge", `Website domain (${soc.domain}) registered`, soc.registered.slice(0, 10), Date.parse(soc.registered), { name: "RDAP domain registration", url: `${soc.rdap.replace(/\/?$/, "/")}domain/${soc.domain}` });
    fact("socials", "Socials listed", [soc.site && "website", soc.twitter && `X @${soc.twitter}`, soc.telegram && "Telegram", soc.discord && "Discord"].filter(Boolean).join(", ") || "none", soc, SRC.info(m));
  }
  if (hook?.ok && !hook.none) fact("hookUpgrade", "Transfer hook program can be upgraded", hook.upgradeable ? `yes, by ${hook.authority}` : "no", hook, SRC.wallet(hook.programId));
  if (meta?.ok && meta.uri) {
    const u = meta.uri, host = /^ipfs:|\/ipfs\/|ipfs\.|pinata|nftstorage|w3s\.link/i.test(u) ? "IPFS" : /^ar:|arweave|irys|ardrive/i.test(u) ? "Arweave" : null;
    fact("metaHost", "Where the name and logo file is stored", host ? `${host} (content-addressed, the file itself cannot be swapped)` : `a normal web address (${u.replace(/^https?:\/\//, "").split("/")[0]}): whoever runs it can change the logo and description`, host || "web", { name: "Token metadata URI", url: u.startsWith("ipfs://") ? `https://ipfs.io/ipfs/${u.slice(7)}` : u.startsWith("ar://") ? `https://arweave.net/${u.slice(5)}` : /^https?:\/\//.test(u) ? u : SRC.meta(m).url });
  }
  if (meta?.ok && meta.source) fact("meta", "Name, symbol and logo can be changed", meta.mutable ? `yes, by ${meta.updateAuthority}` : "no (locked)", meta.mutable, SRC.meta(m));
  if (catName) fact("category", "CoinGecko category", catName, catId, SRC.coin(cgId));
  if (res.lookalikes.length) fact("lookalikes", "Other Solana tokens using this ticker", String(res.lookalikes.length), res.lookalikes, { name: "CoinGecko onchain · Search Pools", url: `${PUBLIC_ONCHAIN}/search/pools?query=${encodeURIComponent(String(q).trim())}&network=solana` });

  const F = Object.fromEntries(facts.map((f) => [f.key, f]));
  const flags = riskFlags(F);
  const score = riskScore(flags);
  const snapshot = {
    at: new Date().toISOString(), price, liq, gtScore: F.gtScore?.raw ?? null, top10: F.top10?.raw ?? null, holders: F.holders?.raw ?? null,
    mintAuth: F.mintAuth ? F.mintAuth.raw : undefined, freezeAuth: F.freezeAuth ? F.freezeAuth.raw : undefined,
    lpWallet: F.lpWallet?.raw ?? null, lpLocked: F.lpLocked?.raw ?? null, lpBurned: F.lpBurned?.raw ?? null, devHolds: F.devHolds?.raw ?? null,
    high: flags.filter((f) => f.level === "high").map((f) => f.code),
  };
  return {
    mint: m, plan: p.name,
    token: { name, symbol: sym, image: ia?.image_url || ta?.image_url || null, coingeckoId: cgId, gtVerified: !!ia?.gt_verified, websites: ia?.websites || [], twitter: ia?.twitter_handle || null },
    facts, flags, trace, snapshot, comparables,
    holders: cl?.ok && cl.checked ? { from: cl.from, checked: cl.checked, timedOut: cl.timedOut, groups: cl.groups.filter((g) => g.kind !== "fresh" || g.wallets.length > 1).map((g) => ({ ...g, wallets: g.wallets.map((w) => ({ owner: w, pct: cl.wallets.find((x) => x.owner === w)?.pct ?? null })) })) } : null,
    lp: lp?.ok ? lp : null,
    score,
    extra: { dist: ia?.holders?.distribution_percentage || null, lpEvents: lpt?.ok ? lpt.events : [], whales: whales?.ok ? whales.moves : [], devTokens: devOut?.ok ? devOut.tokens : [], wallets: cl?.ok ? cl.wallets.filter((w) => !w.error).map((w) => ({ owner: w.owner, pct: w.pct, funder: w.funder || null, cex: CEX[w.owner] || null })) : [], impact: impact?.ok ? impact.rows : [], traders: traders?.ok ? traders.traders : [], holderPoints: hchart?.ok ? hchart.points : [], dev: dev?.ok && dev.found ? dev : null }, pools: poolList.slice(0, 5), lookalikes: res.lookalikes,
    chart: candles.map((c) => [c[0], c[4]]).reverse(),
  };
}
