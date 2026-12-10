import { test } from "node:test";
import assert from "node:assert/strict";
import { clusters, lpStatus, sellQuote } from "../lib/deep.js";
import { b58encode, b58decode, metadataPda, onCurve } from "../lib/solana.js";
import { riskFlags } from "../lib/flags.js";

const SYSTEM = "11111111111111111111111111111111";
const W = (i) => b58encode(Uint8Array.from({ length: 32 }, (_, k) => (k === 0 ? 7 : k === 1 ? i : 1)));
const ok = (result) => ({ ok: true, status: 200, json: async () => ({ result }) });
const rpcStub = (handlers) => async (url, init) => {
  const { method, params } = JSON.parse(init.body);
  return handlers[method] ? ok(handlers[method](params)) : { ok: false, status: 404, json: async () => ({}) };
};

test("base58 round-trips and the BONK metadata PDA matches the real account", () => {
  const k = W(3);
  assert.equal(b58encode(b58decode(k)), k);
  assert.equal(metadataPda("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"), "FDZZbyY9XGpL3CNKUZxLk3wFTTQYL3TkDiDzqxrizcPN");
  assert.ok(!onCurve(b58decode("FDZZbyY9XGpL3CNKUZxLk3wFTTQYL3TkDiDzqxrizcPN")), "a PDA is off the curve");
});

test("clusters groups wallets by funder and by first block, and skips pools", async () => {
  const mint = W(99), funder = W(50), pool = W(60);
  const holders = [{ owner: pool, pct: 40 }, { owner: W(1), pct: 8 }, { owner: W(2), pct: 6 }, { owner: W(3), pct: 2 }];
  const sigs = { [W(1)]: 3, [W(2)]: 2, [W(3)]: 1000, [funder]: 5, [mint]: 10 };
  const fetchImpl = rpcStub({
    getMultipleAccounts: ([keys]) => ({ value: keys.map((k) => ({ owner: k === pool ? "Prog111" : SYSTEM })) }),
    getSignaturesForAddress: ([a]) => {
      if (a.startsWith("ta")) return [{ slot: 500, signature: "s" + a, blockTime: 1 }];
      return Array.from({ length: sigs[a] ?? 1 }, (_, i) => ({ slot: 1000 - i, signature: `${a}-${i}`, blockTime: Math.floor(Date.now() / 1000) - i }));
    },
    getTransaction: ([sig]) => ({ transaction: { message: { accountKeys: [funder], instructions: [{ program: "system", parsed: { type: "transfer", info: { source: funder, destination: sig.split("-")[0], lamports: 1 } } }] } }, meta: {} }),
    getTokenAccountsByOwner: ([o]) => ({ value: [{ pubkey: "ta" + o }] }),
  });
  const r = await clusters(mint, holders, { fetchImpl, ttl: 0, tries: 1 });
  assert.equal(r.plainWallets, 3, "the pool (a program account) is skipped");
  const f = r.groups.find((g) => g.kind === "funder");
  assert.deepEqual(f.wallets.sort(), [W(1), W(2)].sort());
  assert.equal(f.pct, 14); assert.equal(f.busy, false);
  const b = r.groups.find((g) => g.kind === "bundle");
  assert.equal(b.wallets.length, 3, "all three first got the token in slot 500");
});

test("lpStatus reads burned LP and finds LP in a wallet (Raydium AMM v4 layout)", async () => {
  const lpMint = W(70), holder = W(71);
  const buf = Buffer.alloc(752); Buffer.from(b58decode(lpMint)).copy(buf, 464); buf.writeBigUInt64LE(1000n, 720);
  const fetchImpl = rpcStub({
    getAccountInfo: ([a]) => (a === lpMint ? { value: { data: { parsed: { type: "mint", info: { supply: "400" } } } } } : { value: { owner: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", data: [buf.toString("base64"), "base64"] } }),
    getTokenLargestAccounts: () => ({ value: [{ address: "lpacc1", amount: "300" }, { address: "lpacc2", amount: "100" }] }),
    getMultipleAccounts: ([keys]) => ({ value: keys.map((k) => (k.startsWith("lpacc") ? { data: { parsed: { info: { owner: k === "lpacc1" ? holder : "LockOwner" } } } } : { owner: k === holder ? SYSTEM : "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m" })) }),
  });
  const r = await lpStatus(W(72), { fetchImpl, ttl: 0, tries: 1 });
  assert.equal(r.kind, "lp"); assert.equal(r.burned, 60); assert.equal(r.wallet, 30); assert.equal(r.locked, 10);
  assert.equal(r.lockers[0].name, "Streamflow");
});

test("lpStatus says so for position pools instead of guessing", async () => {
  const fetchImpl = rpcStub({ getAccountInfo: () => ({ value: { owner: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", data: ["", "base64"] } }) });
  const r = await lpStatus(W(1), { fetchImpl, ttl: 0, tries: 1 });
  assert.equal(r.kind, "positions"); assert.equal(r.dex, "Meteora DLMM");
});

test("sellQuote reports a missing sell route", async () => {
  const fetchImpl = async (url) => (url.includes("inputMint=So111")
    ? { ok: true, status: 200, json: async () => ({ outAmount: "5000" }) }
    : { ok: false, status: 400, json: async () => ({ errorCode: "NO_ROUTES_FOUND" }) });
  const r = await sellQuote(W(5), { fetchImpl, ttl: 0, tries: 1 });
  assert.ok(r.noSellRoute);
});

test("new flags: funded cluster, bundle, unlocked LP, no sell route", () => {
  const F = {
    cluster: { id: "F1", value: "3 wallets hold 25.0%", raw: { wallets: [1, 2, 3], pct: 25, busy: false } },
    bundle: { id: "F2", value: "2 wallets hold 12.0%", raw: { wallets: [1, 2], pct: 12 } },
    lpWallet: { id: "F3", value: "80.0%", raw: 80 }, lpBurned: { id: "F4", value: "20.0%", raw: 20 },
    sell: { id: "F5", value: "buy route found, no sell route", raw: { noSellRoute: true } },
  };
  const codes = riskFlags(F).filter((f) => f.level === "high").map((f) => f.code);
  for (const c of ["funded_cluster", "bundled", "lp_unlocked", "no_sell_route"]) assert.ok(codes.includes(c), c);
  const busy = riskFlags({ cluster: { id: "F1", value: "3 wallets hold 25.0% (funder is a busy wallet, maybe an exchange)", raw: { wallets: [1, 2, 3], pct: 25, busy: true } } });
  assert.equal(busy.find((f) => f.code === "funded_cluster").level, "medium", "an exchange funder is weaker evidence");
});
