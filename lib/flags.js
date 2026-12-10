// Risk rules. Each flag cites the facts it rests on; thresholds are plain numbers anyone can read.
// Levels: high (do not buy before checking), medium (be careful), info (context).

export const RULES = {
  thinLiquidityHigh: 50_000, thinLiquidityMed: 250_000,
  top10High: 50, top10Med: 30,
  youngPoolHigh: 3, youngPoolMed: 30,
  bigMove: 30, washRatio: 10, devHigh: 10, lowScore: 30,
};

export function riskFlags(F) {
  const out = [];
  const add = (level, code, text, ...keys) => out.push({ level, code, text, facts: keys.map((k) => F[k]?.id).filter(Boolean) });
  if (F.mintAuth?.raw) add("high", "mint_authority", "Mint authority is still live: the owner can create more tokens and dilute holders.", "mintAuth");
  if (F.freezeAuth?.raw) add("high", "freeze_authority", "Freeze authority is still live: the owner can freeze any holder's tokens.", "freezeAuth");
  const ext = Array.isArray(F.ext?.raw) ? F.ext.raw.map((e) => e.extension) : [];
  if (ext.includes("permanentDelegate")) add("high", "permanent_delegate", "Token-2022 permanent delegate: one address can move or burn anyone's tokens.", "ext");
  if (ext.includes("nonTransferable")) add("high", "non_transferable", "Token is non-transferable: it cannot be sold.", "ext");
  if (ext.includes("transferHook")) add("medium", "transfer_hook", "Transfer hook: a program runs on every transfer and could block sells.", "ext");
  if (F.fee?.raw > 0) add(F.fee.raw >= 5 ? "high" : "medium", "transfer_fee", `Every transfer pays a ${F.fee.value} fee.`, "fee");
  if (F.honeypot?.raw === "yes") add("high", "honeypot", "Flagged as a honeypot: buying may work but selling may not.", "honeypot");
  const liq = F.liq?.raw;
  if (liq != null && liq < RULES.thinLiquidityHigh) add("high", "thin_liquidity", `Very thin liquidity (${F.liq.value}): a small sale moves the price a lot.`, "liq");
  else if (liq != null && liq < RULES.thinLiquidityMed) add("medium", "thin_liquidity", `Thin liquidity (${F.liq.value}).`, "liq");
  const t10 = F.top10?.raw ?? F.cgTop10?.raw;
  const t10Key = F.top10 ? "top10" : "cgTop10";
  if (t10 != null && t10 > RULES.top10High) add("high", "concentrated", `Top 10 holders own ${F[t10Key].value} of supply (some may be team, treasury, pool or exchange wallets).`, t10Key);
  else if (t10 != null && t10 > RULES.top10Med) add("medium", "concentrated", `Top 10 holders own ${F[t10Key].value} of supply.`, t10Key);
  const age = F.poolAge?.raw;
  if (age != null && age < RULES.youngPoolHigh) add("high", "new_pool", `The main pool is very new: ${F.poolAge.value} old.`, "poolAge");
  else if (age != null && age < RULES.youngPoolMed) add("medium", "new_pool", `The main pool is ${F.poolAge.value} old.`, "poolAge");
  const tx = F.tx24?.raw;
  if (tx && tx.buys > 20 && tx.sells === 0) add("high", "no_sells", "Many buys but no sells in 24h: selling may be blocked.", "tx24");
  const rt = F.recentTrades?.raw;
  if (rt && rt.buys + rt.sells >= 20 && rt.sells === 0) add("high", "no_sells_recent", "No sells among the recent trades.", "recentTrades");
  if (F.change24?.raw != null && Math.abs(F.change24.raw) > RULES.bigMove) add("medium", "big_move", `Price moved ${F.change24.value} in 24h.`, "change24");
  if (liq && F.vol24?.raw != null && F.vol24.raw / liq > RULES.washRatio) add("medium", "volume_vs_liquidity", `24h volume is over ${RULES.washRatio}x liquidity: possible wash trading.`, "vol24", "liq");
  if (F.dev?.raw != null && F.dev.raw > RULES.devHigh) add("medium", "dev_holding", `The developer wallet holds ${F.dev.value}.`, "dev");
  if (F.gtScore?.raw != null && F.gtScore.raw < RULES.lowScore) add("medium", "low_score", `Low GeckoTerminal trust score (${F.gtScore.value}).`, "gtScore");
  if (F.lookalikes) add("info", "lookalikes", `${F.lookalikes.value} other Solana token(s) use the same ticker. Check the mint address.`, "lookalikes");
  if (F.verified?.raw === false) add("info", "unlisted", "Not listed on CoinGecko.", "verified");
  if (!F.price || !F.liq) add("medium", "no_market_data", "CoinGecko has no price or liquidity for this token yet, so it cannot be judged on market data.", "price", "liq", "pools");
  if (F.mintAuth && !F.mintAuth.raw && F.freezeAuth && !F.freezeAuth.raw) add("ok", "authorities_revoked", "Mint and freeze authorities are revoked.", "mintAuth", "freezeAuth");
  return out;
}

export function verdict(flags) {
  const h = flags.filter((f) => f.level === "high").length, m = flags.filter((f) => f.level === "medium").length;
  if (h) return { level: "high", text: `${h} serious risk${h > 1 ? "s" : ""}` };
  if (m) return { level: "medium", text: `${m} thing${m > 1 ? "s" : ""} to watch` };
  return { level: "ok", text: "No red flags found" };
}

/** Compare two snapshots of the same token (watch mode). Returns the changes worth an alert. */
export function diff(prev, now) {
  const out = [];
  if (!prev || !now) return out;
  const pct = (a, b) => (a && b != null ? (b / a - 1) * 100 : null);
  const p = pct(prev.price, now.price);
  if (p != null && Math.abs(p) >= 10) out.push({ level: Math.abs(p) >= 25 ? "high" : "medium", text: `Price ${p > 0 ? "up" : "down"} ${Math.abs(p).toFixed(1)}% since last check` });
  const l = pct(prev.liq, now.liq);
  if (l != null && l <= -20) out.push({ level: l <= -50 ? "high" : "medium", text: `Liquidity down ${Math.abs(l).toFixed(1)}% since last check` });
  if (prev.top10 != null && now.top10 != null && now.top10 - prev.top10 >= 5) out.push({ level: "medium", text: `Top 10 holders' share rose ${(now.top10 - prev.top10).toFixed(1)} points` });
  if (!prev.mintAuth && now.mintAuth) out.push({ level: "high", text: "Mint authority appeared" });
  if (!prev.freezeAuth && now.freezeAuth) out.push({ level: "high", text: "Freeze authority appeared" });
  for (const c of now.high || []) if (!(prev.high || []).includes(c)) out.push({ level: "high", text: `New serious risk: ${c.replace(/_/g, " ")}` });
  return out;
}
