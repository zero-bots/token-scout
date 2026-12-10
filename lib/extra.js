// More checks, each small and independent, each returning plain data and never throwing:
//   sellImpact()     what selling $100 / $1K / $10K or the top holder's bag gets back now (Jupiter quotes)
//   simulateSell()   build a real Jupiter sell for a real holder and run it in simulateTransaction
//   devWallet()      the creator wallet: what it got at launch, what it holds now, other tokens it made
//   holdersChart()   holder count over the last week (CoinGecko onchain)
//   topTraders()     wallets with the biggest PnL on this token (CoinGecko onchain)
//   washStats()      how concentrated the recent trades are in a few wallets
//   copycat()        does the ticker copy a top coin that lives at another address
//   socials()        website domain age (RDAP), listed X / Telegram
//   hookProgram()    is the Token-2022 transfer hook program upgradeable, and by whom
import { rpc, getJson, plan } from "./sources.js";
import { b58decode, findPda, pubkeyAt, dataOf } from "./solana.js";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WSOL = "So11111111111111111111111111111111111111112";
const JUP = "https://lite-api.jup.ag/swap/v1";
const PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const LONG = { ttl: 10 * 60e3 }; // slow-changing answers are cached 10 minutes to save RPC credits

const quote = (i, out, amt, o) => getJson(`${JUP}/quote?inputMint=${i}&outputMint=${out}&amount=${BigInt(Math.floor(amt))}&slippageBps=1000`, { ...o, ttl: 30_000 });

/** Sell sizes in USD plus the top holder's bag; each row: received USD and the loss vs the quoted price. */
export async function sellImpact(mint, price, decimals, topHolder, o = {}) {
  if (!price || decimals == null || mint === USDC) return { ok: true, status: 200, rows: [] };
  const sizes = [100, 1000, 10000].map((usd) => ({ label: `$${usd.toLocaleString("en-US")}`, usd }));
  if (topHolder?.amount) sizes.push({ label: "Largest holder's bag", usd: topHolder.amount * price, holder: topHolder.owner });
  const rows = [];
  for (const s of sizes) {
    const raw = (s.usd / price) * 10 ** decimals;
    if (!(raw >= 1)) continue;
    const r = await quote(mint, USDC, raw, o);
    const got = r.ok && r.json?.outAmount ? Number(r.json.outAmount) / 1e6 : null;
    rows.push({ ...s, got, loss: got == null ? null : Math.max(0, (1 - got / s.usd) * 100), route: !!got });
  }
  return { ok: rows.length > 0, status: 200, rows };
}

/** A real sell transaction for a real holder, simulated (nothing is signed or sent). */
export async function simulateSell(mint, holder, rawAmount, o = {}) {
  if (!holder || !rawAmount) return { ok: true, status: 200, skipped: "no holder wallet to simulate from" };
  const amt = Math.max(1, Math.floor(Number(rawAmount) / 100)); // 1% of the holder's balance
  const q = await quote(mint, WSOL, amt, o);
  if (!q.ok || !q.json?.outAmount) return { ok: true, status: q.status, holder, noRoute: true };
  const sw = await getJson(`${JUP}/swap`, { ...o, method: "POST", ttl: 0, body: { quoteResponse: q.json, userPublicKey: holder, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true } });
  const tx = sw.json?.swapTransaction;
  if (!tx) return { ok: true, status: sw.status, holder, inconclusive: "Jupiter did not build a transaction" };
  const sim = await rpc("simulateTransaction", [tx, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }], { ...o, ttl: 0 });
  if (!sim.ok) return { ok: false, status: sim.status, holder };
  const err = sim.json?.value?.err;
  const logs = sim.json?.value?.logs || [];
  // Only call it a token problem when the logs point at the token itself (frozen account, transfer hook,
  // token program refusing the transfer). Anything else (fees, slippage, routing) is inconclusive.
  const tokenLog = logs.find((l) => /frozen|TransferHook|transfer hook|NonTransferable/i.test(l)) || null;
  if (!err) return { ok: true, status: 200, holder, passed: true };
  if (tokenLog) return { ok: true, status: 200, holder, failed: true, hint: tokenLog.slice(0, 160) };
  return { ok: true, status: 200, holder, inconclusive: `the swap failed for a reason not tied to the token (${JSON.stringify(err).slice(0, 60)})` };
}

async function oldestSig(addr, o, pages = 3) {
  let before, last = null;
  for (let i = 0; i < pages; i++) {
    const r = await rpc("getSignaturesForAddress", [addr, { limit: 1000, ...(before ? { before } : {}) }], { ...o, ...LONG });
    const l = r.ok ? r.json || [] : [];
    if (!l.length) return last;
    last = l.at(-1);
    if (l.length < 1000) return last;
    before = last.signature;
  }
  return null; // too many transactions to reach the first one
}

/** The creator: from the pump.fun bonding curve if there is one, else the first transaction's fee payer. */
export async function devWallet(mint, supplyRaw, o = {}) {
  let creator = null, via = null, createdAt = null, initial = null;
  const curve = findPda([Buffer.from("bonding-curve"), b58decode(mint)], PUMP);
  const c = await rpc("getAccountInfo", [curve, { encoding: "base64" }], { ...o, ...LONG });
  const cb = c.json?.value?.owner === PUMP ? dataOf(c.json.value) : null;
  let curveState = null;
  if (cb && cb.length >= 81) {
    creator = pubkeyAt(cb, 49); via = "pump.fun bonding curve";
    // shortcut: pump.fun changed its curve settings over time, so only the graduated flag and the SOL held are read.
    curveState = { complete: cb[48] === 1, solRaised: Number(cb.readBigUInt64LE(32)) / 1e9 };
  }
  const first = await oldestSig(mint, o);
  if (first) {
    const tx = await rpc("getTransaction", [first.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }], { ...o, ...LONG });
    const keys = tx.json?.transaction?.message?.accountKeys || [];
    const payer = typeof keys[0] === "string" ? keys[0] : keys[0]?.pubkey;
    if (!creator && payer) { creator = payer; via = "first transaction of the mint"; }
    createdAt = first.blockTime ? first.blockTime * 1000 : null;
    const post = (tx.json?.meta?.postTokenBalances || []).find((b) => b.mint === mint && b.owner === creator);
    if (post) initial = Number(post.uiTokenAmount.amount);
  }
  if (!creator) return { ok: true, status: 200, found: false, curveState };
  const held = await rpc("getTokenAccountsByOwner", [creator, { mint }, { encoding: "jsonParsed" }], o);
  const now = (held.json?.value || []).reduce((a, x) => a + Number(x.account?.data?.parsed?.info?.tokenAmount?.amount || 0), 0);
  const sup = Number(supplyRaw) || 0;
  // Other tokens this wallet created, among its recent transactions (logs say "InitializeMint").
  const sigs = await rpc("getSignaturesForAddress", [creator, { limit: 100 }], { ...o, ...LONG });
  const list = (sigs.ok ? sigs.json || [] : []).filter((s) => !s.err).slice(0, 40);
  let launches = 0;
  const trades = [];
  const minted = new Set();
  for (let i = 0; i < list.length; i += 10) {
    const txs = await Promise.all(list.slice(i, i + 10).map((s) => rpc("getTransaction", [s.signature, { encoding: "json", maxSupportedTransactionVersion: 0 }], { ...o, ...LONG })));
    for (const t of txs) {
      const logs = t.json?.meta?.logMessages || [];
      const k = t.json?.transaction?.message?.accountKeys?.[0];
      const bal = (arr) => (arr || []).filter((b) => b.mint === mint && b.owner === creator).reduce((a, b) => a + Number(b.uiTokenAmount.amount), 0);
      const d = t.json?.meta ? bal(t.json.meta.postTokenBalances) - bal(t.json.meta.preTokenBalances) : 0;
      if (d && t.json.blockTime) trades.push({ at: t.json.blockTime * 1000, dir: d > 0 ? "buy" : "sell", pct: sup ? (Math.abs(d) / sup) * 100 : null });
      if (k === creator && logs.some((l) => /Instruction: (InitializeMint|Create)\b/.test(l)) && logs.some((l) => l.includes(PUMP) || /InitializeMint/.test(l))) {
        launches++;
        for (const b of t.json?.meta?.postTokenBalances || []) if (b.mint && b.mint !== mint) { minted.add(b.mint); break; }
      }
    }
  }
  return {
    ok: true, status: 200, found: true, creator, via, createdAt, curveState,
    holdsPct: sup ? (now / sup) * 100 : null, initialPct: initial != null && sup ? (initial / sup) * 100 : null,
    soldPct: initial ? Math.max(0, (1 - now / initial) * 100) : null,
    trades, launches, scanned: list.length, otherMints: [...minted].slice(0, 6),
  };
}

/** Holder count history from CoinGecko onchain (Pro plan). */
export async function holdersChart(mint, o = {}) {
  const p = plan();
  if (p.name === "public") return { ok: true, status: 200, points: [] };
  const r = await getJson(`${p.onchain}/networks/solana/tokens/${mint}/holders_chart?days=7`, { headers: p.headers, ...o, ...LONG });
  const list = r.json?.data?.attributes?.token_holders_list || [];
  const points = list.map((x) => [Date.parse(x[0]) || Number(x[0]) * 1000, Number(x[1])]).filter((x) => x[0] && Number.isFinite(x[1])).sort((a, b) => a[0] - b[0]);
  return { ok: r.ok, status: r.status, points };
}

/** Top traders by PnL from CoinGecko onchain (Pro plan). */
export async function topTraders(mint, o = {}) {
  const p = plan();
  if (p.name === "public") return { ok: true, status: 200, traders: [] };
  const r = await getJson(`${p.onchain}/networks/solana/tokens/${mint}/top_traders?traders=10&sort=realized_pnl_usd_desc`, { headers: p.headers, ...o, ...LONG });
  const t = r.json?.data?.attributes?.traders || [];
  const n = (v) => (v == null || v === "" ? null : Number(v));
  return { ok: r.ok, status: r.status, traders: t.slice(0, 10).map((x) => ({ address: x.address, label: x.name || x.label || null, realized: n(x.realized_pnl_usd), unrealized: n(x.unrealized_pnl_usd), bought: n(x.total_buy_usd ?? x.buy_volume_usd), sold: n(x.total_sell_usd ?? x.sell_volume_usd) })) };
}

/** From a list of recent trades: share of trades made by the 3 busiest wallets, and how many wallets both bought and sold. */
export function washStats(trades) {
  if (!trades?.length) return null;
  const by = new Map();
  for (const t of trades) {
    const a = t.attributes, w = a.tx_from_address, s = by.get(w) || { buys: 0, sells: 0, usd: 0 };
    s[a.kind === "buy" ? "buys" : "sells"]++; s.usd += Number(a.volume_in_usd || 0); by.set(w, s);
  }
  const rows = [...by.values()].sort((x, y) => y.buys + y.sells - (x.buys + x.sells));
  const top3 = rows.slice(0, 3).reduce((a, s) => a + s.buys + s.sells, 0);
  const total = trades.length, totalUsd = rows.reduce((a, s) => a + s.usd, 0);
  const both = rows.filter((s) => s.buys && s.sells);
  return { trades: total, wallets: by.size, top3Share: (top3 / total) * 100, roundTrippers: both.length, roundTripUsdShare: totalUsd ? (both.reduce((a, s) => a + s.usd, 0) / totalUsd) * 100 : 0 };
}

/** Is the ticker or name the same as a top-250 coin whose Solana address is different? */
export async function copycat(mint, symbol, name, ownId, o = {}) {
  const p = plan();
  const [top, list] = await Promise.all([
    getJson(`${p.coins}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1`, { headers: p.headers, ...o, ttl: 6 * 3600e3 }),
    getJson(`${p.coins}/coins/list?include_platform=true`, { headers: p.headers, ...o, ttl: 6 * 3600e3, timeout: 15000 }),
  ]);
  if (!top.ok || !list.ok) return { ok: false, status: top.ok ? list.status : top.status };
  const plat = new Map((list.ok ? list.json : []).map((c) => [c.id, c.platforms || {}]));
  const sym = String(symbol || "").toLowerCase(), nm = String(name || "").toLowerCase();
  const hit = top.json.find((c) => c.symbol.toLowerCase() === sym || c.name.toLowerCase() === nm);
  if (!hit || hit.id === ownId) return { ok: true, status: 200, copy: null };
  const sol = plat.get(hit.id)?.solana || null;
  if (sol === mint) return { ok: true, status: 200, copy: null, isOriginal: hit.id };
  return { ok: true, status: 200, copy: { id: hit.id, symbol: hit.symbol.toUpperCase(), name: hit.name, rank: hit.market_cap_rank, solanaAddress: sol } };
}

/** Website domain age from RDAP (free, no key), plus the listed socials. */
export async function socials(info, o = {}) {
  const site = (info?.websites || [])[0] || null;
  const out = { ok: true, status: 200, site, twitter: info?.twitter_handle || null, telegram: info?.telegram_handle || null, discord: info?.discord_url || null };
  if (!site) return out;
  let host; try { host = new URL(site).hostname.replace(/^www\./, ""); } catch { return out; }
  const parts = host.split("."), domain = parts.slice(-2).join("."); // shortcut: ignores two-part TLDs like .co.uk
  // rdap.org blocks scripts, so find the registry's own RDAP server in the IANA list.
  const boot = await getJson("https://data.iana.org/rdap/dns.json", { ...o, ttl: 24 * 3600e3, tries: 1, timeout: 6000 });
  const tld = parts.at(-1);
  const base = (boot.json?.services || []).find((x) => x[0].includes(tld))?.[1]?.[0];
  if (!base) return out;
  const r = await getJson(`${base.replace(/\/?$/, "/")}domain/${domain}`, { ...o, headers: { accept: "application/rdap+json" }, ttl: 24 * 3600e3, tries: 1, timeout: 6000 });
  const reg = (r.json?.events || []).find((e) => e.eventAction === "registration")?.eventDate;
  return { ...out, domain, registered: reg || null, rdap: base };
}

/** Token-2022 transfer hook: who can upgrade the hook program. */
export async function hookProgram(programId, o = {}) {
  if (!programId) return { ok: true, status: 200, none: true };
  const a = await rpc("getAccountInfo", [programId, { encoding: "jsonParsed" }], { ...o, ...LONG });
  const pd = a.json?.value?.data?.parsed?.info?.programData;
  if (!pd) return { ok: a.ok, status: a.status, programId, upgradeable: false };
  const d = await rpc("getAccountInfo", [pd, { encoding: "jsonParsed" }], { ...o, ...LONG });
  const auth = d.json?.value?.data?.parsed?.info?.authority || null;
  return { ok: d.ok, status: d.status, programId, upgradeable: !!auth, authority: auth };
}
