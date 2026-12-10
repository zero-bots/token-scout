// Deeper onchain checks, all from a Solana RPC (plus one Jupiter quote):
//   clusters()  who funded the top holder wallets, how old they are, and whether they got the token
//               in the same block (bundle) or in the token's first blocks (snipers)
//   lpStatus()  is the main pool's LP burned, locked in a known locker, or sitting in a wallet
//   sellQuote() can the token be sold back right now (Jupiter round-trip quote)
//   metadata()  can the owner still change the token's name, symbol and logo
// Every function returns plain data and never throws; what it could not check is said, not guessed.
import { rpc, getJson } from "./sources.js";
import { pubkeyAt, u64At, dataOf, metadataPda, parseMetadata } from "./solana.js";

const SYSTEM = "11111111111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";
const JITO_TIPS = new Set(["96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5", "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe", "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY", "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49", "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh", "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt", "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL", "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Run fn over items, `width` at a time, and stop starting new ones after `deadline` (ms epoch).
async function pool(items, width, deadline, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (i < items.length && Date.now() < deadline) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/** Find who sent the first SOL to `owner` in its oldest transaction. */
function funderOf(tx, owner) {
  const ins = [...(tx?.transaction?.message?.instructions || []), ...(tx?.meta?.innerInstructions || []).flatMap((x) => x.instructions)];
  for (const i of ins) {
    const p = i.parsed, info = p?.info;
    if (i.program !== "system" || !info) continue;
    if ((p.type === "transfer" || p.type === "transferWithSeed") && info.destination === owner && info.source !== owner) return info.source;
    if ((p.type === "createAccount" || p.type === "createAccountWithSeed") && info.newAccount === owner && info.source !== owner) return info.source;
  }
  const payer = tx?.transaction?.message?.accountKeys?.[0];
  const key = typeof payer === "string" ? payer : payer?.pubkey;
  return key && key !== owner ? key : null;
}

/**
 * Look at the top holder wallets. holders: [{ owner, tokenAccount?, pct, label? }] sorted by size.
 * Returns { checked, skipped, wallets, groups, creationSlot, ok, status }.
 */
export async function clusters(mint, holders, o = {}) {
  const deadline = Date.now() + (o.budgetMs ?? 18000);
  const max = o.max ?? 12;
  const R = (m, p) => rpc(m, p, o);
  if (!holders.length) return { ok: false, status: 0, checked: 0, wallets: [], groups: [], note: "No holder list available." };
  // Only plain wallets (owned by the System Program). Pools, vaults and exchange programs are PDAs.
  holders = holders.filter((h) => h.pct == null || h.pct >= 0.01); // dust accounts say nothing about supply
  const owners = [...new Set(holders.map((h) => h.owner))].slice(0, 25);
  const acc = await R("getMultipleAccounts", [owners, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
  if (!acc.ok) return { ok: false, status: acc.status, checked: 0, wallets: [], groups: [], note: "Could not read holder accounts." };
  const isWallet = new Map(owners.map((w, i) => [w, acc.json?.value?.[i]?.owner === SYSTEM]));
  const picks = holders.filter((h) => isWallet.get(h.owner)).slice(0, max);
  const created = await R("getSignaturesForAddress", [mint, { limit: 1000 }]);
  const cs = created.ok ? created.json || [] : [];
  const creationSlot = cs.length && cs.length < 1000 ? cs.at(-1).slot : null; // older tokens: too many txs to reach the first

  const wallets = (await pool(picks, 4, deadline, async (h) => {
    const w = { owner: h.owner, pct: h.pct, label: h.label || null };
    const sigs = await R("getSignaturesForAddress", [h.owner, { limit: 1000 }]);
    if (!sigs.ok) return { ...w, error: true };
    const list = sigs.json || [];
    w.txCount = list.length >= 1000 ? "1000+" : list.length;
    if (list.length && list.length < 1000) {
      const first = list.at(-1);
      w.firstSeen = first.blockTime ? first.blockTime * 1000 : null;
      const tx = await R("getTransaction", [first.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
      if (tx.ok) w.funder = funderOf(tx.json, h.owner);
    }
    let ta = h.tokenAccount;
    if (!ta) {
      const t = await R("getTokenAccountsByOwner", [h.owner, { mint }, { encoding: "jsonParsed" }]);
      ta = t.ok ? t.json?.value?.[0]?.pubkey : null;
    }
    if (ta) {
      const ts = await R("getSignaturesForAddress", [ta, { limit: 1000 }]);
      const tl = ts.ok ? ts.json || [] : [];
      if (tl.length && tl.length < 1000) { w.firstSlot = tl.at(-1).slot; w.firstSig = tl.at(-1).signature; }
    }
    return w;
  })).filter(Boolean);

  // Group: same funder (2+ wallets), same first block (2+ wallets), first blocks of the token.
  const groups = [];
  const by = (key) => { const m = new Map(); for (const w of wallets) if (w[key] != null) m.set(w[key], [...(m.get(w[key]) || []), w]); return m; };
  const sum = (ws) => ws.reduce((a, w) => a + (w.pct || 0), 0);
  const funders = [...by("funder")].filter(([, ws]) => ws.length >= 2);
  for (const [f, ws] of funders) {
    // A funder with 1000+ transactions is a busy wallet, often an exchange: weaker evidence.
    const fs = await R("getSignaturesForAddress", [f, { limit: 1000 }]);
    groups.push({ kind: "funder", key: f, wallets: ws.map((w) => w.owner), pct: sum(ws), busy: fs.ok && (fs.json || []).length >= 1000 });
  }
  for (const [slot, ws] of by("firstSlot")) {
    if (ws.length < 2) continue;
    // A Jito tip in the buying transactions means they were sent as one bundle, not by chance.
    const txs = await Promise.all(ws.slice(0, 4).map((w) => (w.firstSig ? R("getTransaction", [w.firstSig, { encoding: "json", maxSupportedTransactionVersion: 0 }]) : null)));
    const jito = txs.some((t) => (t?.json?.transaction?.message?.accountKeys || []).some((k) => JITO_TIPS.has(typeof k === "string" ? k : k?.pubkey)));
    groups.push({ kind: "bundle", key: slot, wallets: ws.map((w) => w.owner), pct: sum(ws), jito });
  }
  // Two hops: wallets whose funders were themselves funded by the same wallet.
  const direct = new Set(funders.flatMap(([, ws]) => ws.map((w) => w.owner)));
  const lone = wallets.filter((w) => w.funder && !direct.has(w.owner));
  const parents = [...new Set(lone.map((w) => w.funder))].slice(0, 8);
  const grand = new Map();
  await pool(parents, 4, deadline + 6000, async (f) => {
    const s = await R("getSignaturesForAddress", [f, { limit: 1000 }]);
    const l = s.ok ? s.json || [] : [];
    if (!l.length || l.length >= 1000) return;
    const tx = await R("getTransaction", [l.at(-1).signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
    const g = tx.ok ? funderOf(tx.json, f) : null;
    if (g) grand.set(f, g);
  });
  const byGrand = new Map();
  for (const w of lone) { const g = grand.get(w.funder); if (g) byGrand.set(g, [...(byGrand.get(g) || []), w]); }
  for (const [g, ws] of byGrand) if (ws.length >= 2) groups.push({ kind: "funder2", key: g, wallets: ws.map((w) => w.owner), pct: sum(ws) });
  if (creationSlot != null) {
    const early = wallets.filter((w) => w.firstSlot != null && w.firstSlot - creationSlot <= 2);
    if (early.length) groups.push({ kind: "early", key: creationSlot, wallets: early.map((w) => w.owner), pct: sum(early) });
  }
  const weekAgo = Date.now() - 7 * 86400e3;
  const fresh = wallets.filter((w) => w.firstSeen && w.firstSeen > weekAgo);
  if (fresh.length) groups.push({ kind: "fresh", key: null, wallets: fresh.map((w) => w.owner), pct: sum(fresh) });
  return { ok: true, status: 200, checked: wallets.filter((w) => !w.error).length, considered: holders.length, plainWallets: picks.length, wallets, groups: groups.sort((a, b) => b.pct - a.pct), creationSlot, timedOut: wallets.length < picks.length };
}

// Pool programs whose pool account records the LP supply it minted, so burned LP = minted - current supply.
const LP_LAYOUT = {
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": { name: "Raydium AMM v4", lpMint: 464, lpSupply: 720 },
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C": { name: "Raydium CPMM", lpMint: 136, lpSupply: 333 },
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA": { name: "PumpSwap AMM", lpMint: 107, lpSupply: 203 },
};
// Liquidity held as positions (no LP token exists to burn or lock).
const POSITIONS = {
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK": "Raydium CLMM",
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc": "Orca Whirlpool",
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo": "Meteora DLMM",
  "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG": "Meteora DAMM v2",
};
const CURVES = { "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "pump.fun bonding curve", "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN": "Meteora bonding curve (DBC)" };
// Programs that hold LP tokens in time locks.
export const LOCKERS = {
  "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m": "Streamflow",
  "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE": "Raydium LP lock",
  "LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn": "Jupiter Lock",
};

/** Classify the LP of one pool. Returns { kind, dex, burned, locked, wallet, program, unknown, lockers, lpMint, ok, status }. */
export async function lpStatus(poolAddr, o = {}) {
  const R = (m, p) => rpc(m, p, o);
  const a = await R("getAccountInfo", [poolAddr, { encoding: "base64" }]);
  const v = a.json?.value;
  if (!a.ok || !v) return { ok: false, status: a.status, kind: "unread" };
  if (CURVES[v.owner]) return { ok: true, status: 200, kind: "curve", dex: CURVES[v.owner] };
  if (POSITIONS[v.owner]) return { ok: true, status: 200, kind: "positions", dex: POSITIONS[v.owner] };
  const L = LP_LAYOUT[v.owner];
  if (!L) return { ok: true, status: 200, kind: "unsupported", program: v.owner };
  const buf = dataOf(v), lpMint = pubkeyAt(buf, L.lpMint), minted = u64At(buf, L.lpSupply);
  const m = lpMint ? await R("getAccountInfo", [lpMint, { encoding: "jsonParsed" }]) : null;
  const info = m?.json?.value?.data?.parsed;
  if (info?.type !== "mint" || !minted) return { ok: false, status: m?.status || 0, kind: "unread", dex: L.name };
  const supply = BigInt(info.info.supply);
  const pctOf = (x) => Number((x * 1000000n) / minted) / 10000;
  const out = { ok: true, status: 200, kind: "lp", dex: L.name, lpMint, burned: Math.max(0, Math.min(100, 100 - pctOf(supply))), locked: 0, wallet: 0, program: 0, unknown: 0, lockers: [] };
  if (supply === 0n) return out;
  // Who holds what is left: lockers, plain wallets or other programs.
  const big = await R("getTokenLargestAccounts", [lpMint]);
  const tops = big.ok ? big.json?.value || [] : [];
  if (!tops.length) return { ...out, unknown: pctOf(supply), holdersUnread: true };
  const ta = await R("getMultipleAccounts", [tops.map((t) => t.address), { encoding: "jsonParsed" }]);
  const owners = (ta.json?.value || []).map((x) => x?.data?.parsed?.info?.owner || null);
  const oa = await R("getMultipleAccounts", [owners.filter(Boolean), { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
  const prog = new Map(owners.filter(Boolean).map((w, i) => [w, oa.json?.value?.[i]?.owner || null]));
  let seen = 0n;
  tops.forEach((t, i) => {
    const amt = BigInt(t.amount); seen += amt;
    const p = prog.get(owners[i]), pc = pctOf(amt);
    if (LOCKERS[p] || LOCKERS[owners[i]]) { out.locked += pc; out.lockers.push({ name: LOCKERS[p] || LOCKERS[owners[i]], account: t.address, pct: pc }); }
    else if (p === SYSTEM) { out.wallet += pc; (out.wallets ||= []).push({ owner: owners[i], pct: pc }); }
    else if (p) out.program += pc;
    else out.unknown += pc;
  });
  if (supply > seen) out.unknown += pctOf(supply - seen); // small holders beyond the largest 20
  // Streamflow: read the unlock time from the stream whose escrow holds the LP. Only trusted when the
  // stream's escrow field equals the locker account, so a layout change shows nothing instead of a wrong date.
  const sf = out.lockers.filter((l) => l.name === "Streamflow");
  if (sf.length) {
    const g = await R("getProgramAccounts", ["strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m", { encoding: "base64", filters: [{ memcmp: { offset: 177, bytes: lpMint } }] }]);
    for (const a of g.ok ? g.json || [] : []) {
      const d = Buffer.from(a.account.data[0], "base64");
      if (d.length < 241) continue;
      const l = sf.find((x) => x.account === pubkeyAt(d, 209));
      if (l) l.unlockAt = Number(d.readBigUInt64LE(33)) * 1000;
    }
  }
  return out;
}

const JUP = "https://lite-api.jup.ag/swap/v1/quote";
/** Quote a small buy with SOL, then quote selling what that buy returns. Not a simulated transaction. */
export async function sellQuote(mint, o = {}) {
  if (mint === WSOL) return { ok: true, status: 200, skipped: true };
  const lamports = o.lamports ?? 50_000_000; // 0.05 SOL
  const q = (i, out, amt) => getJson(`${JUP}?inputMint=${i}&outputMint=${out}&amount=${amt}&slippageBps=500`, { ...o, ttl: 30_000 });
  const buy = await q(WSOL, mint, lamports);
  if (!buy.ok || !buy.json?.outAmount) return { ok: buy.status !== 0 && buy.status < 500, status: buy.status, noBuyRoute: true, sol: lamports / 1e9 };
  await sleep(150);
  const sell = await q(mint, WSOL, buy.json.outAmount);
  if (!sell.ok || !sell.json?.outAmount) return { ok: true, status: sell.status, noSellRoute: true, sol: lamports / 1e9 };
  const back = Number(sell.json.outAmount);
  return { ok: true, status: 200, sol: lamports / 1e9, back: back / 1e9, loss: (1 - back / lamports) * 100, buyImpact: Number(buy.json.priceImpactPct || 0) * 100, sellImpact: Number(sell.json.priceImpactPct || 0) * 100 };
}

/** Metaplex metadata (or the Token-2022 metadata extension): who can change name/symbol/logo. */
export async function metadata(mint, parsedMint, o = {}) {
  const ext = (parsedMint?.extensions || []).find((e) => e.extension === "tokenMetadata")?.state;
  const r = await rpc("getAccountInfo", [metadataPda(mint), { encoding: "base64" }], o);
  const md = r.ok ? parseMetadata(dataOf(r.json?.value)) : null;
  if (md) return { ok: true, status: 200, source: "metaplex", mutable: md.isMutable, updateAuthority: md.updateAuthority, uri: md.uri };
  if (ext) return { ok: true, status: 200, source: "token2022", mutable: !!ext.updateAuthority, updateAuthority: ext.updateAuthority || null, uri: ext.uri || null };
  return { ok: r.ok, status: r.status, source: null };
}
