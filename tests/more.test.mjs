import { test } from "node:test";
import assert from "node:assert/strict";
import { riskScore, isSkip } from "../lib/more.js";
import { riskFlags } from "../lib/flags.js";

test("riskScore: 100 minus 25 per serious, 10 per watch, 2 per note; never below 0", () => {
  const s = riskScore([{ level: "high", code: "a", text: "" }, { level: "medium", code: "b", text: "" }, { level: "info", code: "c", text: "" }, { level: "ok", code: "d", text: "" }]);
  assert.equal(s.score, 63); assert.equal(s.band, "medium"); assert.equal(s.parts.length, 3);
  assert.equal(riskScore(Array(6).fill({ level: "high", code: "x", text: "" })).score, 0);
  assert.equal(riskScore([]).band, "low");
});

test("burn address and exchange wallets are left out of the real top-10", () => {
  assert.ok(isSkip("1nc1nerator11111111111111111111111111111111"));
  assert.ok(isSkip("AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2"));
  assert.ok(!isSkip("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"));
});

test("round-3 flags: dead creator tokens, snipers dumped, exchange deposits, LP removed", () => {
  const f = (key, value, raw) => [key, { id: `F${key}`, key, value, raw }];
  const codes = riskFlags(Object.fromEntries([
    f("devOthers", "3 of 4 dead or without a pool, 1 still trading", { dead: 3, total: 4 }),
    f("snipersExit", "8 of 10 wallets (together they still hold 5.0% of what they bought)", { wallets: 10, exited: 8 }),
    f("whaleMoves", "2 out, 0 in; 1 sent to exchanges (Bybit)", { cex: 1, names: ["Bybit"] }),
    f("lpEvents", "0 added, 1 removed, 0 LP burns", { recent: true }),
  ])).map((x) => `${x.level}:${x.code}`);
  for (const k of ["high:dev_dead_tokens", "medium:snipers_dumped", "medium:whale_to_cex", "high:lp_removed_24h"]) assert.ok(codes.includes(k), k);
});
