import { test } from "node:test";
import assert from "node:assert/strict";
import { washStats } from "../lib/extra.js";
import { riskFlags, diff } from "../lib/flags.js";

const fact = (key, value, raw) => ({ id: `F${key}`, key, label: key, value, raw });
const codes = (facts) => riskFlags(Object.fromEntries(facts.map((f) => [f.key, f]))).map((f) => `${f.level}:${f.code}`);

test("washStats: share of trades by the 3 busiest wallets and round-trippers", () => {
  const t = (w, kind, usd) => ({ attributes: { tx_from_address: w, kind, volume_in_usd: usd } });
  const s = washStats([t("a", "buy", 10), t("a", "sell", 10), t("a", "buy", 10), t("b", "buy", 5), t("b", "sell", 5), t("c", "buy", 1), t("d", "sell", 1), t("e", "buy", 1)]);
  assert.equal(s.trades, 8); assert.equal(s.wallets, 5);
  assert.equal(s.top3Share, (6 / 8) * 100);
  assert.equal(s.roundTrippers, 2);
  assert.equal(washStats([]), null);
});

test("flags: sell impact, sim failure, creator, copycat, frozen default, hook upgrade", () => {
  const c = codes([
    fact("impact1", "$300.00 (-70.0%)", { got: 300, loss: 70, usd: 1000 }),
    fact("sim", "fails: Account is frozen", { failed: true }),
    fact("devSold", "95.0% (got 10.00% at launch)", 95),
    fact("devLaunches", "5", 5),
    fact("copycat", "Bonk (BONK, rank 160)", { name: "Bonk" }),
    fact("defaultState", "frozen", "frozen"),
    fact("hookUpgrade", "yes, by X", { upgradeable: true }),
  ]);
  for (const k of ["high:sell_impact", "high:sell_sim_fails", "high:dev_sold", "high:serial_creator", "high:copycat", "high:default_frozen", "high:hook_upgradeable"]) assert.ok(c.includes(k), k);
  assert.ok(codes([fact("impact1", "no route", { got: null, loss: null })]).includes("high:no_sell_route_1k"));
  assert.ok(codes([fact("sim", "succeeds", { passed: true })]).includes("ok:sell_sim_passes"));
});

test("flags: an inconclusive simulation raises nothing", () => {
  assert.deepEqual(codes([fact("sim", "inconclusive (fees)", { inconclusive: "fees" })]).filter((x) => x.includes("sim")), []);
});

test("diff: LP pulled, LP unlocked, creator selling", () => {
  const out = diff({ lpWallet: 1, lpLocked: 80, devHolds: 5 }, { lpWallet: 40, lpLocked: 40, devHolds: 1 }).map((x) => x.text);
  assert.ok(out.some((t) => t.startsWith("LP in wallets rose")));
  assert.ok(out.some((t) => t.startsWith("LP left the locker")));
  assert.ok(out.some((t) => t.startsWith("Creator sold")));
});
