// Where the data comes from, and one careful fetch for all of it.
// CoinGecko onchain (GeckoTerminal) + CoinGecko coins + a Solana RPC. With a CoinGecko key the
// server calls the Pro/Demo API; without one it uses the keyless public endpoints. Citations shown
// to people always use the keyless public URL, so a key never reaches the page.

const KEY = process.env.COINGECKO_API_KEY || "";
const PLAN = (process.env.COINGECKO_API_PLAN || (KEY ? "pro" : "none")).toLowerCase(); // pro | demo | none

export const PUBLIC_ONCHAIN = "https://api.geckoterminal.com/api/v2";
export const PUBLIC_COINS = "https://api.coingecko.com/api/v3";
export const RPC_URL = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

export function plan() {
  if (PLAN === "pro" && KEY) return { name: "pro", onchain: "https://pro-api.coingecko.com/api/v3/onchain", coins: "https://pro-api.coingecko.com/api/v3", headers: { "x-cg-pro-api-key": KEY } };
  if (PLAN === "demo" && KEY) return { name: "demo", onchain: "https://api.coingecko.com/api/v3/onchain", coins: PUBLIC_COINS, headers: { "x-cg-demo-api-key": KEY } };
  return { name: "public", onchain: PUBLIC_ONCHAIN, coins: PUBLIC_COINS, headers: {} };
}

// shortcut: a per-instance memory cache (60 s); a cold start empties it. Fine for the rate limits here.
const cache = new Map();
const TTL = 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GET JSON with a timeout, retries on 429/5xx/network errors (backoff 0.6s, 1.5s) and a short cache.
 * Returns { ok, status, json, ms, tries } and never throws, so one failing source cannot stop a scout.
 */
export async function getJson(url, { headers = {}, method = "GET", body, ttl = TTL, tries = 3, timeout = 9000, fetchImpl = fetch } = {}) {
  const key = method + " " + url + (body ? " " + JSON.stringify(body) : "");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return { ...hit.res, cached: true };
  const t0 = Date.now();
  let last = { ok: false, status: 0, json: null };
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(i === 1 ? 600 : 1500);
    try {
      const r = await fetchImpl(url, {
        method, headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
      });
      const json = await r.json().catch(() => null);
      last = { ok: r.ok && json != null, status: r.status, json };
      if (last.ok || (r.status < 500 && r.status !== 429)) break;
    } catch (e) {
      last = { ok: false, status: 0, json: null, error: String(e?.name || e) };
    }
  }
  const res = { ...last, ms: Date.now() - t0 };
  if (res.ok) cache.set(key, { at: Date.now(), res });
  return res;
}

export async function rpc(method, params, opts = {}) {
  const r = await getJson(RPC_URL, { ...opts, method: "POST", body: { jsonrpc: "2.0", id: 1, method, params } });
  if (r.ok && r.json?.error) return { ...r, ok: false, error: r.json.error.message };
  return { ...r, json: r.json?.result ?? null };
}
