// Round 3 checks. Same rules: plain data back, never throw, say what was not checked.
//   riskScore()    0-100 from the flags, with the list of what took points off
//   devOutcomes()  what happened to the creator's other tokens (CoinGecko onchain)
//   snipersExit()  wallets that bought in the token's first 3 blocks: how many already sold out
//   metaHistory()  how many times the Metaplex metadata account was changed, and when last
//   whaleMoves()   top holder wallets' token moves in the last 24h, flagging deposits to known exchanges
//   community()    website up and on HTTPS, Telegram member count from its public page, GitHub link
import { rpc, getJson, plan } from "./sources.js";
import { metadataPda } from "./solana.js";

const LONG = { ttl: 10 * 60e3 };
const BURN = "1nc1nerator11111111111111111111111111111111";
// Exchange hot wallets as commonly labelled on Solscan. shortcut: a short public list, add more when needed.
export const CEX = {
  "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9": "Binance",
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM": "Binance",
  "5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD": "OKX",
  "AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2": "Bybit",
  "GJRs4FwHtemZ5ZE9x3FNvJ8TMwitKTh21yxdRPqn7npE": "Coinbase",
  "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5": "Kraken",
};
export const isSkip = (a) => a === BURN || !!CEX[a];

/** 100 minus points per flag: high 25, medium 10, info 2; ok flags add nothing. */
export function riskScore(flags) {
  const cost = { high: 25, medium: 10, info: 2 };
  const parts = flags.filter((f) => cost[f.level]).map((f) => ({ code: f.code, level: f.level, points: -cost[f.level], text: f.text }));
  const score = Math.max(0, 100 + parts.reduce((a, p) => a + p.points, 0));
  return { score, band: score >= 80 ? "low" : score >= 50 ? "medium" : "high", parts };
}

/** For each other token the creator made: has a pool, liquidity now, price change since. */
export async function devOutcomes(mints, o = {}) {
  if (!mints?.length) return { ok: true, status: 200, tokens: [] };
  const p = plan();
  const r = await getJson(`${p.onchain}/networks/solana/tokens/multi/${mints.join(",")}?include=top_pools`, { headers: p.headers, ...o, ...LONG });
  const pools = new Map((r.json?.included || []).map((x) => [x.id, x.attributes]));
  const by = new Map((r.json?.data || []).map((t) => [t.attributes.address, t]));
  const tokens = mints.map((m) => {
    const t = by.get(m);
    if (!t) return { mint: m, outcome: "no pool found" };
    const a = t.attributes, pid = t.relationships?.top_pools?.data?.[0]?.id, pa = pid ? pools.get(pid) : null;
    const liq = pa ? Number(pa.reserve_in_usd) : Number(a.total_reserve_in_usd || 0);
    return { mint: m, symbol: a.symbol, liq, fdv: a.fdv_usd != null ? Number(a.fdv_usd) : null, outcome: liq < 1000 ? "dead (under $1K liquidity)" : "still trading" };
  });
  return { ok: r.ok || r.status === 404, status: r.status, tokens };
}

/** The token's first transactions: who bought in the first 3 blocks and whether they still hold. */
export async function snipersExit(mint, o = {}) {
  let before, page = [];
  for (let i = 0; i < 3; i++) {
    const r = await rpc("getSignaturesForAddress", [mint, { limit: 1000, ...(before ? { before } : {}) }], { ...o, ...LONG });
    const l = r.ok ? r.json || [] : [];
    page = l.length ? l : page;
    if (l.length < 1000) break;
    if (i === 2) return { ok: true, status: 200, tooOld: true };
    before = l.at(-1).signature;
  }
  if (!page.length) return { ok: false, status: 0 };
  const created = page.at(-1).slot;
  const early = page.filter((s) => !s.err && s.slot <= created + 2).slice(-30);
  const txs = await Promise.all(early.map((s) => rpc("getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }], { ...o, ...LONG })));
  const bought = new Map();
  for (const t of txs) {
    const m = t.json?.meta;
    if (!m) continue;
    const pre = new Map((m.preTokenBalances || []).filter((b) => b.mint === mint).map((b) => [b.accountIndex, Number(b.uiTokenAmount.amount)]));
    for (const b of (m.postTokenBalances || []).filter((x) => x.mint === mint && x.owner)) {
      const gain = Number(b.uiTokenAmount.amount) - (pre.get(b.accountIndex) || 0);
      if (gain > 0) bought.set(b.owner, (bought.get(b.owner) || 0) + gain);
    }
  }
  // Pools and the curve also "receive" tokens at launch; keep wallets only.
  const owners = [...bought.keys()].slice(0, 25);
  if (!owners.length) return { ok: true, status: 200, wallets: 0 };
  const acc = await rpc("getMultipleAccounts", [owners, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }], o);
  const sys = owners.filter((w, i) => acc.json?.value?.[i]?.owner === "11111111111111111111111111111111" || acc.json?.value?.[i] == null);
  const now = await Promise.all(sys.map((w) => rpc("getTokenAccountsByOwner", [w, { mint }, { encoding: "jsonParsed" }], o)));
  let exited = 0, boughtSum = 0, holdSum = 0;
  sys.forEach((w, i) => {
    const h = (now[i].json?.value || []).reduce((a, x) => a + Number(x.account?.data?.parsed?.info?.tokenAmount?.amount || 0), 0);
    const b = bought.get(w);
    boughtSum += b; holdSum += Math.min(h, b);
    if (h < b * 0.1) exited++;
  });
  return { ok: true, status: 200, wallets: sys.length, exited, keptPct: boughtSum ? (holdSum / boughtSum) * 100 : null, slot: created };
}

/** Updates to the Metaplex metadata account (name, symbol, logo). Other programs read this account in
 * every swap, so each transaction is opened and only real update instructions are counted. */
export async function metaHistory(mint, o = {}) {
  const pda = metadataPda(mint);
  const r = await rpc("getSignaturesForAddress", [pda, { limit: 60 }], { ...o, ...LONG });
  const l = (r.ok ? r.json || [] : []).filter((s) => !s.err);
  if (!l.length) return { ok: r.ok, status: r.status, none: true };
  if (l.length >= 60) return { ok: true, status: 200, none: true, busy: true }; // shortcut: busy tokens skipped, would need an indexer
  const txs = await Promise.all(l.map((x) => rpc("getTransaction", [x.signature, { encoding: "json", maxSupportedTransactionVersion: 0 }], { ...o, ...LONG })));
  const upd = l.filter((x, i) => (txs[i].json?.meta?.logMessages || []).some((m) => /Instruction: Update|IX: Update/i.test(m)));
  return { ok: true, status: 200, pda, changes: upd.length, last: upd.length ? upd[0].blockTime * 1000 : null };
}

/** Token moves of the top holder wallets in the last 24h; transfers that land in a known exchange wallet are deposits. */
export async function whaleMoves(mint, wallets, price, decimals, o = {}) {
  const since = Date.now() / 1000 - 86400;
  const picks = (wallets || []).filter((w) => !w.error && !isSkip(w.owner)).slice(0, 8);
  const moves = [];
  await Promise.all(picks.map(async (w) => {
    const s = await rpc("getSignaturesForAddress", [w.owner, { limit: 15 }], { ...o, ttl: 120_000 });
    const recent = (s.ok ? s.json || [] : []).filter((x) => !x.err && x.blockTime >= since).slice(0, 6);
    for (const sig of recent) {
      const t = await rpc("getTransaction", [sig.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }], { ...o, ...LONG });
      const m = t.json?.meta;
      if (!m) continue;
      const bal = (arr) => new Map((arr || []).filter((b) => b.mint === mint).map((b) => [b.owner, Number(b.uiTokenAmount.amount)]));
      const pre = bal(m.preTokenBalances), post = bal(m.postTokenBalances);
      const d = (post.get(w.owner) || 0) - (pre.get(w.owner) || 0);
      if (!d) continue;
      const to = d < 0 ? [...post.keys()].find((k) => k !== w.owner && (post.get(k) || 0) > (pre.get(k) || 0)) : null;
      const amt = Math.abs(d) / 10 ** decimals;
      moves.push({ wallet: w.owner, at: sig.blockTime * 1000, dir: d > 0 ? "in" : "out", amount: amt, usd: price ? amt * price : null, to, cex: to ? CEX[to] || null : null, sig: sig.signature });
    }
  }));
  return { ok: true, status: 200, checked: picks.length, moves: moves.sort((a, b) => b.at - a.at).slice(0, 12) };
}

/** Website reachable over HTTPS, Telegram members from t.me, GitHub link from CoinGecko. */
export async function community(info, cgId, o = {}) {
  const out = { ok: true, status: 200 };
  const site = (info?.websites || [])[0];
  if (site) {
    try {
      const r = await fetch(site.replace(/^http:/, "https:"), { method: "GET", redirect: "follow", signal: AbortSignal.timeout(6000), headers: { "user-agent": "TokenScout/1.0 (+https://scout.zerobots.network)" } });
      out.site = { url: site, up: r.status < 500, status: r.status, https: r.url.startsWith("https:") };
    } catch { out.site = { url: site, up: false, status: 0, https: null }; }
  }
  const tg = info?.telegram_handle;
  if (tg) {
    try {
      const html = await (await fetch(`https://t.me/${encodeURIComponent(tg)}`, { signal: AbortSignal.timeout(6000) })).text();
      const m = html.match(/([\d][\d\s,.]*)\s*(members|subscribers)/i);
      out.telegram = { handle: tg, members: m ? Number(m[1].replace(/[\s,.]/g, "")) : null, kind: m?.[2]?.toLowerCase() || null };
    } catch { out.telegram = { handle: tg, members: null }; }
  }
  if (cgId) {
    const p = plan();
    const r = await getJson(`${p.coins}/coins/${cgId}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`, { headers: p.headers, ...o, ttl: 6 * 3600e3 });
    const gh = (r.json?.links?.repos_url?.github || []).filter(Boolean)[0];
    if (gh) out.github = gh;
  }
  return out;
}

/** Recent liquidity adds and removes in the largest pool, read from the LP token's own history:
 * LP minted = liquidity added; LP gone while the signer receives the token = removed; otherwise burned. */
export async function lpTimeline(lpMint, mint, o = {}) {
  if (!lpMint) return { ok: true, status: 200, events: [] };
  const [s, sup] = await Promise.all([
    rpc("getSignaturesForAddress", [lpMint, { limit: 25 }], { ...o, ttl: 120_000 }),
    rpc("getTokenSupply", [lpMint], { ...o, ttl: 120_000 }),
  ]);
  const supply = Number(sup.json?.value?.amount || 0);
  const list = (s.ok ? s.json || [] : []).filter((x) => !x.err);
  const txs = await Promise.all(list.map((x) => rpc("getTransaction", [x.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }], { ...o, ...LONG })));
  const events = [];
  list.forEach((x, i) => {
    const m = txs[i].json?.meta, keys = txs[i].json?.transaction?.message?.accountKeys || [];
    if (!m) return;
    const sum = (arr, mm) => (arr || []).filter((b) => b.mint === mm).reduce((a, b) => a + Number(b.uiTokenAmount.amount), 0);
    const d = sum(m.postTokenBalances, lpMint) - sum(m.preTokenBalances, lpMint);
    if (!d) return;
    const payer = typeof keys[0] === "string" ? keys[0] : keys[0]?.pubkey;
    const own = (arr) => (arr || []).filter((b) => b.mint === mint && b.owner === payer).reduce((a, b) => a + Number(b.uiTokenAmount.amount), 0);
    const gotToken = own(m.postTokenBalances) > own(m.preTokenBalances);
    events.push({ at: x.blockTime * 1000, kind: d > 0 ? "added" : gotToken ? "removed" : "burned", pctOfNow: supply ? (Math.abs(d) / supply) * 100 : null, by: payer, sig: x.signature });
  });
  return { ok: s.ok, status: s.status, events: events.slice(0, 12) };
}
