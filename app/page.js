"use client";
import { useEffect, useRef, useState } from "react";
import { verdict, diff } from "../lib/flags.js";

const EXAMPLES = [["BONK", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"], ["JUP", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"], ["WIF", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"]];
const WATCH_KEY = "ts.watch.v1";
const WATCH_EVERY = 5 * 60e3;
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const usd = (v) => (v == null ? "n/a" : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : v >= 1 ? `$${v.toFixed(2)}` : `$${Number(v).toPrecision(3)}`);

async function getScout(q) {
  const r = await fetch(`/api/scout?q=${encodeURIComponent(q)}`);
  return r.json();
}

function Attribution() {
  return (
    <p className="attr">
      On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">GeckoTerminal</a> · Data provided by <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a> · Mint checks from Solana RPC
    </p>
  );
}

// Memo text with [F#] turned into links to the fact rows.
function Memo({ text }) {
  return (
    <div className="memo">
      {text.split("\n").filter(Boolean).map((line, i) => (
        <p key={i} className={line.startsWith("Bottom line") ? "bottom" : ""}>
          {line.replace(/^- /, "").split(/(\[F\d+\])/g).map((part, j) => {
            const m = part.match(/^\[(F\d+)\]$/);
            return m ? <a key={j} className="cite" href={`#${m[1]}`}>{m[1]}</a> : <span key={j}>{part}</span>;
          })}
        </p>
      ))}
    </div>
  );
}

function Spark({ points }) {
  if (!points || points.length < 2) return null;
  const ys = points.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  const d = points.map((p, i) => `${(i / (points.length - 1)) * 300},${70 - ((p[1] - lo) / (hi - lo || 1)) * 64 - 3}`).join(" L");
  const up = ys.at(-1) >= ys[0];
  return (
    <svg className="spark" viewBox="0 0 300 70" preserveAspectRatio="none" role="img" aria-label={`${points.length}-day price, ${up ? "up" : "down"}`}>
      <path d={`M${d}`} fill="none" stroke={up ? "var(--lime)" : "var(--coral)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function Page() {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState("");
  const [memo, setMemo] = useState(null);
  const [watch, setWatch] = useState([]);
  const [wallet, setWallet] = useState(null);
  const [scan, setScan] = useState({});
  const [theme, setTheme] = useState("dark");
  const watchRef = useRef([]);

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme || "dark");
    try { const w = JSON.parse(localStorage.getItem(WATCH_KEY) || "[]"); setWatch(w); watchRef.current = w; } catch {}
    const q0 = new URLSearchParams(location.search).get("q");
    if (q0) run(q0);
  }, []);

  const saveWatch = (w) => { watchRef.current = w; setWatch(w); try { localStorage.setItem(WATCH_KEY, JSON.stringify(w)); } catch {} };

  // Watch mode: re-check every watched token on a timer while the page is open, and on load.
  useEffect(() => {
    const tick = async () => {
      for (const item of watchRef.current) {
        const r = await getScout(item.mint).catch(() => null);
        if (!r || r.error) continue;
        const changes = diff(item.snapshot, r.snapshot);
        const next = watchRef.current.map((w) => (w.mint === item.mint ? { ...w, snapshot: r.snapshot, checked: r.snapshot.at, alerts: [...changes.map((c) => ({ ...c, at: r.snapshot.at })), ...(w.alerts || [])].slice(0, 8), verdict: verdict(r.flags) } : w));
        saveWatch(next);
      }
    };
    const t0 = setTimeout(tick, 1500);
    const id = setInterval(tick, WATCH_EVERY);
    return () => { clearTimeout(t0); clearInterval(id); };
  }, []);

  async function run(input) {
    const query = String(input || q).trim();
    if (!query) return;
    setQ(query); setBusy(true); setErr(""); setRes(null); setMemo(null);
    try {
      const r = await getScout(query);
      if (r.error) { setErr(r.error); return; }
      setRes(r);
      history.replaceState(null, "", `?q=${encodeURIComponent(r.mint)}`);
      setMemo({ text: r.memo, by: "template", pending: true });
      const m = await fetch("/api/memo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: r.mint }) }).then((x) => x.json()).catch(() => null);
      setMemo(m?.memo ? { text: m.memo, by: m.by, rejected: m.rejected, attempts: m.attempts } : { text: r.memo, by: "template" });
    } catch { setErr("Network error. Try again."); } finally { setBusy(false); }
  }

  async function connect() {
    const p = window.phantom?.solana || window.solana;
    if (!p?.isPhantom) { window.open("https://phantom.com/", "_blank", "noopener"); return; }
    try {
      const { publicKey } = await p.connect(); // read-only: we only read the public address, nothing is signed
      const owner = publicKey.toString();
      setWallet({ owner, loading: true, tokens: [] });
      const w = await fetch(`/api/wallet?owner=${owner}`).then((x) => x.json());
      setWallet({ owner, ...w, loading: false });
    } catch { setWallet(null); }
  }

  async function scanWallet() {
    for (const t of (wallet?.tokens || []).slice(0, 8)) {
      setScan((s) => ({ ...s, [t.mint]: { busy: true } }));
      const r = await getScout(t.mint).catch(() => null);
      setScan((s) => ({ ...s, [t.mint]: r && !r.error ? { v: verdict(r.flags), top: r.flags.find((f) => f.level === "high" || f.level === "medium")?.text } : { err: r?.error || "failed" } }));
    }
  }

  const toggleTheme = () => { const t = theme === "dark" ? "light" : "dark"; setTheme(t); document.documentElement.dataset.theme = t; try { localStorage.setItem("ts.theme", t); } catch {} };
  const watching = res && watch.some((w) => w.mint === res.mint);
  const toggleWatch = () => {
    if (!res) return;
    if (watching) saveWatch(watch.filter((w) => w.mint !== res.mint));
    else saveWatch([{ mint: res.mint, symbol: res.token.symbol, snapshot: res.snapshot, checked: res.snapshot.at, alerts: [], verdict: verdict(res.flags) }, ...watch].slice(0, 12));
  };
  const v = res ? verdict(res.flags) : null;
  const F = res ? Object.fromEntries(res.facts.map((f) => [f.key, f])) : {};
  const stat = (k, label) => F[k] && (
    <a className="stat" href={`#${F[k].id}`}><span>{label}</span><b>{F[k].value}</b><i>{F[k].id}</i></a>
  );

  return (
    <>
      <header className="top">
        <a className="brand" href="/"><span className="mark" aria-hidden /> Token Scout <em>by ZeroBots</em></a>
        <nav>
          <button className="ghost" onClick={toggleTheme} aria-label="Switch theme">{theme === "dark" ? "Light" : "Dark"}</button>
          <button className="ghost" onClick={connect}>{wallet ? short(wallet.owner) : "Connect Phantom"}</button>
        </nav>
      </header>

      <main>
        <section className="hero">
          <h1>Is this Solana token <span>safe to touch?</span></h1>
          <p className="sub">Paste a token. An agent pulls CoinGecko market and onchain data, reads the mint on Solana, flags the risks and writes a memo where every number links to its source.</p>
          <form className="ask" onSubmit={(e) => { e.preventDefault(); run(); }}>
            <label htmlFor="q" className="sr">Token mint address or ticker</label>
            <input id="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mint address or ticker, e.g. BONK" autoComplete="off" spellCheck={false} />
            <button disabled={busy}>{busy ? "Scouting…" : "Scout"}</button>
          </form>
          <p className="ex">Try: {EXAMPLES.map(([s, m]) => <button key={s} className="chip" onClick={() => run(m)}>{s}</button>)}</p>
        </section>

        {err && <p className="err" role="alert">{err}</p>}
        {busy && !res && <div className="card loading" aria-live="polite">Running checks: price, pools, holders, trades, the mint on Solana, holder wallets, LP, a sell quote, comparables…</div>}

        {res && (
          <div className="result">
            <section className="card head">
              <div className="id">
                {res.token.image && <img src={res.token.image} alt="" width="44" height="44" />}
                <div>
                  <h2>{res.token.name} <small>{res.token.symbol}</small></h2>
                  <code title={res.mint}>{short(res.mint)}</code>
                  {" · "}<a href={`https://www.geckoterminal.com/solana/tokens/${res.mint}`} target="_blank" rel="noreferrer">GeckoTerminal</a>
                  {res.token.coingeckoId && <>{" · "}<a href={`https://www.coingecko.com/en/coins/${res.token.coingeckoId}`} target="_blank" rel="noreferrer">CoinGecko</a></>}
                  {" · "}<a href={`https://explorer.solana.com/address/${res.mint}`} target="_blank" rel="noreferrer">Explorer</a>
                </div>
              </div>
              <div className="act">
                <span className={`pill ${v.level}`}>{v.text}</span>
                <button className="ghost" onClick={toggleWatch} aria-pressed={watching}>{watching ? "Watching ✓" : "Watch"}</button>
              </div>
            </section>

            <section className="stats">
              {stat("price", "Price")}{stat("mcap", "Market cap")}{stat("liq", "Liquidity")}{stat("vol24", "24h volume")}{stat("holders", "Holders")}{stat("gtScore", "Trust score")}
            </section>

            <div className="grid">
              <section className="card">
                <h3>Memo</h3>
                {memo && <Memo text={memo.text} />}
                <p className="meta">
                  {memo?.pending ? "Writing with AI… showing the rule-based memo meanwhile." : memo?.by === "template" ? "Rule-based memo (no AI)." : `Written by ${memo?.by}; every number checked against the facts${memo?.attempts > 1 ? " (rewritten once)" : ""}.`}
                </p>
              </section>
              <section className="card">
                <h3>Risk flags</h3>
                <ul className="flags">
                  {res.flags.map((f, i) => (
                    <li key={i} className={f.level}><b>{f.level === "ok" ? "OK" : f.level}</b> {f.text} {f.facts.map((id) => <a key={id} className="cite" href={`#${id}`}>{id}</a>)}</li>
                  ))}
                  {!res.flags.length && <li className="ok"><b>OK</b> No rule was triggered.</li>}
                </ul>
                {res.chart?.length > 1 && <><h4>{res.chart.length}-day price (largest pool)</h4><Spark points={res.chart} /></>}
              </section>
            </div>

            <section className="card">
              <h3>Facts and sources</h3>
              <div className="scroll">
                <table className="facts">
                  <thead><tr><th>ID</th><th>Fact</th><th>Value</th><th>Source</th></tr></thead>
                  <tbody>
                    {res.facts.map((f) => (
                      <tr key={f.id} id={f.id}><td className="mono">{f.id}</td><td>{f.label}</td><td className="mono">{f.value}</td><td><a href={f.source.url} target="_blank" rel="noreferrer">{f.source.name}</a></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Attribution />
            </section>

            <div className="grid">
              {res.comparables.length > 0 && (
                <section className="card">
                  <h3>Peers in {F.category?.value || "its category"}</h3>
                  <div className="scroll"><table>
                    <thead><tr><th>Coin</th><th>Price</th><th>Market cap</th><th>24h</th></tr></thead>
                    <tbody>{res.comparables.map((c) => <tr key={c.id}><td>{c.symbol}</td><td className="mono">{usd(c.price)}</td><td className="mono">{usd(c.mcap)}</td><td className={`mono ${c.change24 >= 0 ? "up" : "down"}`}>{c.change24 == null ? "n/a" : `${c.change24.toFixed(1)}%`}</td></tr>)}</tbody>
                  </table></div>
                  <p className="attr">Data provided by <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a></p>
                </section>
              )}
              {(res.holders || res.lp) && (
                <section className="card">
                  <h3>Holder wallets and liquidity <small>onchain, Solana RPC</small></h3>
                  {res.holders && (res.holders.groups.length ? (
                    <div className="scroll"><table>
                      <thead><tr><th>Group</th><th>Wallets</th><th>Share</th></tr></thead>
                      <tbody>{res.holders.groups.map((g, i) => (
                        <tr key={i}>
                          <td>{{ funder: "Same funder", bundle: "Same block", early: "First 3 blocks", fresh: "Wallets under 7 days" }[g.kind]}{g.kind === "funder" && <> · <a href={`https://solscan.io/account/${g.key}`} target="_blank" rel="noreferrer">{g.key.slice(0, 4)}…{g.key.slice(-4)}</a>{g.busy ? " (busy wallet)" : ""}</>}</td>
                          <td className="mono">{g.wallets.map((w) => <a key={w.owner} href={`https://solscan.io/account/${w.owner}`} target="_blank" rel="noreferrer">{w.owner.slice(0, 4)}…{w.owner.slice(-4)} </a>)}</td>
                          <td className="mono">{g.pct.toFixed(1)}%</td>
                        </tr>
                      ))}</tbody>
                    </table></div>
                  ) : <p className="meta">{res.holders.checked} top holder wallets checked: no shared funder, no same-block buys.</p>)}
                  {!res.holders && <p className="meta">Holder wallets were not checked this time (no holder list, or the Solana RPC was busy).</p>}
                  {res.lp?.kind === "lp" && <p className="meta">LP of the largest pool ({res.lp.dex}): {res.lp.burned.toFixed(1)}% burned{res.lp.holdersUnread ? `, ${res.lp.unknown.toFixed(1)}% not checked` : `, ${res.lp.locked.toFixed(1)}% locked, ${res.lp.wallet.toFixed(1)}% in wallets${res.lp.program > 0.05 ? `, ${res.lp.program.toFixed(1)}% in other programs` : ""}`}.</p>}
                  {res.lp && res.lp.kind !== "lp" && res.lp.dex && <p className="meta">Largest pool: {res.lp.dex}{res.lp.kind === "positions" ? " (liquidity positions, no LP token to burn or lock)" : res.lp.kind === "curve" ? " (bonding curve, no LP)" : ""}.</p>}
                </section>
              )}
              <section className="card">
                <h3>Top pools</h3>
                <div className="scroll"><table>
                  <thead><tr><th>Pool</th><th>Liquidity</th><th>24h vol</th></tr></thead>
                  <tbody>{res.pools.map((p) => <tr key={p.address}><td><a href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noreferrer">{p.name}</a></td><td className="mono">{usd(p.reserve)}</td><td className="mono">{usd(p.vol24)}</td></tr>)}</tbody>
                </table></div>
                <p className="attr">On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">GeckoTerminal</a></p>
              </section>
            </div>

            <details className="card trace">
              <summary>Agent steps ({res.trace.filter((t) => t.ok).length}/{res.trace.length} succeeded, data plan: {res.plan})</summary>
              <ol>{res.trace.map((t, i) => <li key={i} className={t.ok ? "" : "bad"}><b>{t.ok ? "✓" : "✗"}</b> {t.step} <span>{t.source} · {t.cached ? "cached" : `${t.ms} ms`}{t.ok ? "" : ` · ${t.status || "timeout"}, skipped`}</span></li>)}</ol>
            </details>
          </div>
        )}

        {watch.length > 0 && (
          <section className="card">
            <h3>Watchlist <small>re-checked every 5 minutes while this page is open</small></h3>
            <ul className="watch">
              {watch.map((w) => (
                <li key={w.mint}>
                  <button className="link" onClick={() => run(w.mint)}>{w.symbol}</button>
                  <span className={`pill ${w.verdict?.level || "ok"}`}>{w.verdict?.text}</span>
                  <span className="meta">checked {new Date(w.checked).toLocaleTimeString()}</span>
                  {(w.alerts || []).slice(0, 3).map((a, i) => <span key={i} className={`alert ${a.level}`}>{a.text}</span>)}
                  <button className="x" aria-label={`Stop watching ${w.symbol}`} onClick={() => saveWatch(watch.filter((x) => x.mint !== w.mint))}>×</button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {wallet && (
          <section className="card">
            <h3>Your wallet <small>{short(wallet.owner)} · read-only, nothing is signed</small></h3>
            {wallet.loading ? <p className="meta">Reading token accounts on Solana…</p> : wallet.error ? <p className="err">{wallet.error}</p> : (
              <>
                <button onClick={scanWallet}>Scout my top {Math.min(8, wallet.tokens.length)} tokens</button>
                <div className="scroll"><table>
                  <thead><tr><th>Token</th><th>Amount</th><th>Value</th><th>Scout</th></tr></thead>
                  <tbody>{wallet.tokens.map((t) => (
                    <tr key={t.mint}>
                      <td><button className="link" onClick={() => run(t.mint)}>{t.symbol}</button></td>
                      <td className="mono">{t.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                      <td className="mono">{usd(t.value)}</td>
                      <td>{scan[t.mint]?.busy ? "…" : scan[t.mint]?.v ? <><span className={`pill ${scan[t.mint].v.level}`}>{scan[t.mint].v.text}</span> <small>{scan[t.mint].top}</small></> : scan[t.mint]?.err || ""}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <Attribution />
              </>
            )}
          </section>
        )}
      </main>

      <footer>
        <p>Token Scout is a research tool, not financial advice. Flags come from fixed rules over public data and can miss things.</p>
        <p><a href="https://github.com/zero-bots/token-scout" target="_blank" rel="noreferrer">Source (MIT)</a> · <a href="https://zerobots.network" target="_blank" rel="noreferrer">ZeroBots</a> · Powered by <a href="https://www.coingecko.com/en/api/" target="_blank" rel="noreferrer">CoinGecko API</a></p>
      </footer>
    </>
  );
}
