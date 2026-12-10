// Risk rules. Each flag cites the facts it rests on; thresholds are plain numbers anyone can read.
// Levels: high (do not buy before checking), medium (be careful), info (context).

export const RULES = {
  thinLiquidityHigh: 50_000, thinLiquidityMed: 250_000,
  top10High: 50, top10Med: 30,
  youngPoolHigh: 3, youngPoolMed: 30,
  bigMove: 30, washRatio: 10, devHigh: 10, lowScore: 30,
  clusterHigh: 10, clusterMed: 3, earlyHigh: 20, earlyMed: 5, freshMed: 20,
  impactHigh: 50, impactMed: 20, devSoldHigh: 90, devHoldMed: 5, serialLaunches: 3, washMed: 60, holderDrop: 10, youngDomain: 30,
  lpWalletHigh: 50, lpWalletMed: 10, sellLossHigh: 30, sellLossMed: 10,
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
  const cl = F.cluster?.raw;
  if (cl && !cl.busy && cl.pct >= RULES.clusterHigh) add("high", "funded_cluster", `${cl.wallets.length} top holder wallets were funded by the same wallet and hold ${F.cluster.value.split(/ holds? /)[1]}: likely one person splitting supply.`, "cluster");
  else if (cl && cl.pct >= RULES.clusterMed) add("medium", "funded_cluster", `${cl.wallets.length} top holder wallets share a funder and hold ${F.cluster.value.split(/ holds? /)[1]}${cl.busy ? " (the funder is a busy wallet, possibly an exchange)" : ""}.`, "cluster");
  const bu = F.bundle?.raw;
  const f2 = F.cluster2?.raw;
  if (f2 && f2.pct >= RULES.clusterMed) add(f2.pct >= RULES.clusterHigh ? "high" : "medium", "funded_cluster2", `${f2.wallets.length} top holders were funded by wallets that share one funder two steps back; together they hold ${F.cluster2.value.split(/ holds? /)[1]}.`, "cluster2");
  if (bu && bu.pct >= RULES.clusterHigh) add("high", "bundled", `${bu.wallets.length} top holders got the token in the same block and hold ${F.bundle.value.split(/ holds? /)[1]}: a bundled buy${bu.jito ? " sent through Jito" : ""}.`, "bundle");
  else if (bu && bu.pct >= RULES.clusterMed) add("medium", "bundled", `${bu.wallets.length} top holders got the token in the same block (${F.bundle.value.split(/ holds? /)[1]}).`, "bundle");
  const ea = F.early?.raw;
  if (ea && ea.pct >= RULES.earlyHigh) add("high", "snipers", `Wallets that got the token in its first 3 blocks still hold ${F.early.value.split(/ holds? /)[1]}.`, "early");
  else if (ea && ea.pct >= RULES.earlyMed) add("medium", "snipers", `Wallets from the token's first 3 blocks hold ${F.early.value.split(/ holds? /)[1]}.`, "early");
  if (F.fresh?.raw && F.fresh.raw.pct >= RULES.freshMed) add("medium", "fresh_wallets", `Wallets under 7 days old hold ${F.fresh.value.split(/ holds? /)[1]} of supply.`, "fresh");
  const lw = F.lpWallet?.raw;
  if (lw != null && lw >= RULES.lpWalletHigh) add("high", "lp_unlocked", `${F.lpWallet.value} of the largest pool's LP sits in wallets: that liquidity can be pulled at any time.`, "lpWallet", "lpBurned");
  else if (lw != null && lw >= RULES.lpWalletMed) add("medium", "lp_unlocked", `${F.lpWallet.value} of the largest pool's LP sits in wallets and can be withdrawn.`, "lpWallet", "lpBurned");
  if (F.lpUnread && F.lpUnread.raw >= RULES.lpWalletHigh) add("medium", "lp_not_burned", `${F.lpUnread.value} of the largest pool's LP is not burned; who holds it was not checked.`, "lpUnread", "lpBurned");
  if (F.lpBurned && F.lpBurned.raw >= 99) add("ok", "lp_burned", `LP of the largest pool is burned (${F.lpBurned.value}).`, "lpBurned");
  if (F.lpKind?.raw === "positions") add("info", "lp_positions", "The largest pool holds liquidity as positions (no LP token to burn or lock): position owners can remove it.", "lpKind");
  const se = F.sell?.raw;
  if (se?.noSellRoute) add("high", "no_sell_route", "Jupiter quotes a buy but finds no route to sell back: selling may be blocked, or the pool is nearly empty.", "sell");
  else if (se?.loss != null && se.loss >= RULES.sellLossHigh) add("high", "sell_loss", `A small buy and sell back loses ${F.sell.value.match(/\((.+)\)/)[1].replace(/^-/, "")}: high tax or very thin pool.`, "sell");
  else if (se?.loss != null && se.loss >= RULES.sellLossMed) add("medium", "sell_loss", `A small buy and sell back loses ${F.sell.value.match(/\((.+)\)/)[1].replace(/^-/, "")}.`, "sell");
  const imp = F.impact1?.raw; // the $1,000 row
  if (imp && imp.got == null) add("high", "no_sell_route_1k", "Jupiter finds no route to sell $1,000 of this token.", "impact1");
  else if (imp?.loss >= RULES.impactHigh) add("high", "sell_impact", `Selling $1,000 now returns ${F.impact1.value}: the pool cannot absorb even a small sale.`, "impact1");
  else if (imp?.loss >= RULES.impactMed) add("medium", "sell_impact", `Selling $1,000 now returns ${F.impact1.value}.`, "impact1");
  if (F.sim?.raw?.failed) add("high", "sell_sim_fails", `A real sell from a holder wallet fails in simulation: ${F.sim.value.replace(/^fails: /, "")}.`, "sim");
  else if (F.sim?.raw?.passed) add("ok", "sell_sim_passes", "A real sell from a holder wallet succeeds in simulation.", "sim");
  if (F.devSold?.raw >= RULES.devSoldHigh) add("high", "dev_sold", `The creator already sold ${F.devSold.value.split(" (")[0]} of their launch bag.`, "devSold", "devWallet");
  else if (F.devHolds?.raw >= RULES.devHoldMed) add("medium", "dev_holds", `The creator still holds ${F.devHolds.value} and could sell it.`, "devHolds", "devWallet");
  if (F.devLaunches?.raw >= RULES.serialLaunches) add("high", "serial_creator", `The creator wallet launched ${F.devLaunches.value} tokens in its recent transactions: a serial launcher.`, "devLaunches", "devWallet");
  if (F.wash?.raw?.top3Share >= RULES.washMed && F.wash.raw.roundTrippers >= 2 && (F.liq?.raw ?? 0) < RULES.thinLiquidityMed) // big pools: busy wallets are arbitrage bots
    add("medium", "wash_trading", `3 wallets made ${F.wash.value.split(" (")[0]} of recent trades, several buying and selling: volume may be faked.`, "wash");
  const h7 = F.holders7d?.raw;
  if (h7 && h7.from && (1 - h7.to / h7.from) * 100 >= RULES.holderDrop) add("medium", "holders_falling", `Holder count fell over 7 days: ${F.holders7d.value}.`, "holders7d");
  if (F.lpUnlock?.raw && F.lpUnlock.raw - Date.now() < 30 * 86400e3) add(F.lpUnlock.raw < Date.now() ? "high" : "medium", "lp_unlock_soon", `Locked LP ${F.lpUnlock.raw < Date.now() ? "unlocked" : "unlocks"} on ${F.lpUnlock.value}.`, "lpUnlock");
  const dO = F.devOthers?.raw;
  if (dO && dO.total >= 2 && dO.dead / dO.total >= 0.5) add("high", "dev_dead_tokens", `The creator's other tokens: ${F.devOthers.value}.`, "devOthers", "devWallet");
  const sx = F.snipersExit?.raw;
  if (sx?.wallets >= 3 && sx.exited / sx.wallets >= 0.7) add("medium", "snipers_dumped", `First-block buyers already sold out: ${F.snipersExit.value.split(" (")[0]}.`, "snipersExit");
  if (F.whaleMoves?.raw?.cex) add("medium", "whale_to_cex", `Top holders sent tokens to exchanges in the last 24h (${F.whaleMoves.raw.names.join(", ")}): possible selling.`, "whaleMoves");
  if (F.metaChanges?.raw >= 1) add("info", "meta_changed", `The token's metadata was changed after launch: ${F.metaChanges.value}.`, "metaChanges");
  if (F.siteUp && !F.siteUp.raw.up) add("medium", "site_down", "The listed website does not answer.", "siteUp");
  if (F.curve && !F.curve.raw.complete) add("info", "on_curve", `Still on the pump.fun bonding curve: ${F.curve.value}.`, "curve");
  if (F.lpEvents?.raw?.recent) add("high", "lp_removed_24h", "Liquidity was removed from the largest pool in the last 24 hours.", "lpEvents");
  if (F.copycat) add("high", "copycat", `Uses the ticker or name of ${F.copycat.raw.name}, a top coin at a different address. Check the mint.`, "copycat");
  if (F.domainAge?.raw && (Date.now() - F.domainAge.raw) / 86400e3 < RULES.youngDomain) add("medium", "young_domain", `The website domain was registered on ${F.domainAge.value}, under ${RULES.youngDomain} days ago.`, "domainAge");
  if (F.socials?.value === "none") add("info", "no_socials", "No website or socials listed.", "socials");
  if (F.hookUpgrade?.raw?.upgradeable) add("high", "hook_upgradeable", "The transfer hook program can be upgraded: its owner can change what happens on every transfer, including blocking sells.", "hookUpgrade");
  if (F.defaultState?.raw === "frozen") add("high", "default_frozen", "New token accounts start frozen: buyers may not be able to move their tokens.", "defaultState");
  if (F.meta?.raw === true) add("info", "mutable_metadata", "The token's name, symbol and logo can still be changed by its update authority.", "meta");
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
  if (prev.lpWallet != null && now.lpWallet != null && now.lpWallet - prev.lpWallet >= 10) out.push({ level: "high", text: `LP in wallets rose ${(now.lpWallet - prev.lpWallet).toFixed(1)} points: liquidity can now be pulled` });
  if (prev.lpLocked != null && (now.lpLocked ?? 0) <= prev.lpLocked - 10) out.push({ level: "high", text: `LP left the locker: locked share fell ${(prev.lpLocked - (now.lpLocked ?? 0)).toFixed(1)} points` });
  if (prev.devHolds != null && now.devHolds != null && prev.devHolds - now.devHolds >= 1) out.push({ level: "medium", text: `Creator sold ${(prev.devHolds - now.devHolds).toFixed(2)}% of supply since last check` });
  for (const c of now.high || []) if (!(prev.high || []).includes(c)) out.push({ level: "high", text: `New serious risk: ${c.replace(/_/g, " ")}` });
  return out;
}
