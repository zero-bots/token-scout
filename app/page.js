"use client";
import { useEffect, useRef, useState } from "react";
import { verdict, diff } from "../lib/flags.js";
import { Score, Facts, BubbleMap, Ask, toMarkdown } from "./parts.js";

const EXAMPLES = [["BONK", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"], ["JUP", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"], ["WIF", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"]];
const RISKY = ["LIBRA", "Bo9jh3wsmcC2AjakLWzNmKJ3SgtZmXEcSaW7L2FAvUsU"]; // the Feb 2025 LIBRA collapse: still scores red
// Counts seconds while a scout runs, so a 10-20 s first check does not look frozen.
function Elapsed() {
  const [s, setS] = useState(0);
  useEffect(() => { const id = setInterval(() => setS((x) => x + 1), 1000); return () => clearInterval(id); }, []);
  return <b className="mono" aria-hidden>{s} s</b>;
}
const WATCH_KEY = "ts.watch.v1";
const WATCH_EVERY = 5 * 60e3;
const LAST_KEY = "ts.last.v1"; // last snapshot per mint, for "what changed since your last scan"
const TG_KEY = "ts.tg.v1";
const LANGS = [["en", "English"], ["vi", "Tiếng Việt"], ["es", "Español"], ["zh", "中文"], ["id", "Bahasa Indonesia"], ["ko", "한국어"]];
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const usd = (v) => (v == null ? "n/a" : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : v >= 1 ? `$${v.toFixed(2)}` : `$${Number(v).toPrecision(3)}`);

const TABS = [["overview", "Overview"], ["selling", "Selling"], ["holders", "Holders & LP"], ["creator", "Creator & project"], ["market", "Market"], ["sources", "Sources"]];
const CMP = [["Verdict", null], ["Safety score", null], ["price", "Price"], ["mcap", "Market cap"], ["liq", "Liquidity"], ["holders", "Holders"], ["top10", "Top 10 share"], ["lpBurned", "LP burned"], ["impact1", "Sell $1,000"], ["devHolds", "Creator holds"], ["poolAge", "Pool age"]];
const RANK = { high: 0, medium: 1, ok: 2, x: 3 };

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
        <p key={i} className={line.replace(/^- /, "").startsWith("Bottom line") ? "bottom" : ""}>
          {line.replace(/^- /, "").split(/(\[F\d+\])/g).map((part, j) => {
            const m = part.match(/^\[(F\d+)\]$/);
            return m ? <a key={j} className="cite" href={`#${m[1]}`}>{m[1]}</a> : <span key={j}>{part}</span>;
          })}
        </p>
      ))}
    </div>
  );
}

function Spark({ points, marks = [] }) {
  if (!points || points.length < 2) return null;
  const ys = points.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  const d = points.map((p, i) => `${(i / (points.length - 1)) * 300},${70 - ((p[1] - lo) / (hi - lo || 1)) * 64 - 3}`).join(" L");
  const up = ys.at(-1) >= ys[0];
  const t0 = points[0][0], t1 = points.at(-1)[0] + 86400e3;
  const dots = marks.filter((m) => m.at >= t0 && m.at <= t1).map((m) => ({ ...m, x: ((m.at - t0) / (t1 - t0)) * 300 }));
  return (
    <svg className="spark" viewBox="0 0 300 70" preserveAspectRatio="none" role="img" aria-label={`${points.length}-day price, ${up ? "up" : "down"}`}>
      <path d={`M${d}`} fill="none" stroke={up ? "var(--lime)" : "var(--coral)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {dots.map((m, i) => <line key={i} x1={m.x} x2={m.x} y1="0" y2="70" stroke={m.dir === "buy" ? "var(--lime)" : "var(--coral)"} strokeDasharray="3 3" vectorEffect="non-scaling-stroke"><title>{`Creator ${m.dir === "buy" ? "bought" : "sold"}${m.pct != null ? ` ${m.pct.toFixed(2)}% of supply` : ""}, ${new Date(m.at).toLocaleString()}`}</title></line>)}
    </svg>
  );
}

const DIST = { top_10: "Top 10", "11_20": "11–20", "21_30": "21–30", "11_30": "11–30", "21_40": "21–40", "31_50": "31–50", "41_50": "41–50", rest: "Everyone else" };
/** Share of supply by holder rank, from CoinGecko onchain token info. */
function Dist({ d }) {
  const parts = Object.entries(d).map(([k, v]) => [DIST[k] || k.replace("_", "–"), Number(v)]).filter(([, v]) => v > 0);
  if (!parts.length) return null;
  const col = ["var(--coral)", "var(--amber)", "#7aa2ff", "var(--lime)", "var(--mute)"];
  return (
    <div className="dist" role="img" aria-label={parts.map(([k, v]) => `${k}: ${v.toFixed(1)}%`).join(", ")}>
      <h4>Supply by holder rank <small>CoinGecko onchain</small></h4>
      <div className="bar">{parts.map(([k, v], i) => <span key={k} style={{ width: `${v}%`, background: col[i % col.length] }} />)}</div>
      <p className="meta">{parts.map(([k, v], i) => <span key={k}><i className="dot" style={{ background: col[i % col.length] }} /> {k} {v.toFixed(1)}%{i < parts.length - 1 ? " · " : ""}</span>)}</p>
    </div>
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
  const [changes, setChanges] = useState(null);
  const [tab, setTab] = useState("overview");
  const [shareMsg, setShareMsg] = useState("");
  const [cmpOpen, setCmpOpen] = useState(false);
  const [vs, setVs] = useState(null);
  const [lang, setLang] = useState("en");
  const [tg, setTg] = useState(null);
  const watchRef = useRef([]);

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme || "dark");
    try { const w = JSON.parse(localStorage.getItem(WATCH_KEY) || "[]"); setWatch(w); watchRef.current = w; } catch {}
    try { setLang(localStorage.getItem("ts.lang") || "en"); setTg(JSON.parse(localStorage.getItem(TG_KEY) || "null")); } catch {}
    const sp = new URLSearchParams(location.search);
    if (sp.get("tg") && sp.get("sig")) { const t = { chat: sp.get("tg"), sig: sp.get("sig") }; try { localStorage.setItem(TG_KEY, JSON.stringify(t)); } catch {} setTg(t); }
    const q0 = sp.get("q");
    if (q0) run(q0);
  }, []);

  // A citation like [F12] opens the Sources tab and scrolls to that row.
  useEffect(() => {
    const onClick = (e) => {
      const a = e.target.closest?.('a[href^="#F"]');
      if (!a) return;
      e.preventDefault();
      const id = a.getAttribute("href").slice(1);
      setTab("sources");
      setTimeout(() => { const el = document.getElementById(id); if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); history.replaceState(null, "", `#${id}`); el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 1600); } }, 60);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  const saveWatch = (w) => { watchRef.current = w; setWatch(w); try { localStorage.setItem(WATCH_KEY, JSON.stringify(w)); } catch {} };

  // Watch mode: re-check every watched token on a timer while the page is open, and on load.
  useEffect(() => {
    const tick = async () => {
      for (const item of watchRef.current) {
        const r = await getScout(item.mint).catch(() => null);
        if (!r || r.error) continue;
        const changes = diff(item.snapshot, r.snapshot);
        const t = JSON.parse(localStorage.getItem(TG_KEY) || "null");
        if (changes.length && t) fetch("/api/telegram/notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...t, mint: item.mint, prev: item.snapshot }) }).catch(() => {});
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
    setQ(query); setTab("overview"); setVs(null); setCmpOpen(false); setBusy(true); setErr(""); setRes(null); setMemo(null);
    try {
      const r = await getScout(query);
      if (r.error) { setErr(r.error); return; }
      setRes(r); setBusy(false);
      try {
        const last = JSON.parse(localStorage.getItem(LAST_KEY) || "{}");
        setChanges(last[r.mint] ? { at: last[r.mint].at, list: diff(last[r.mint], r.snapshot) } : null);
        last[r.mint] = r.snapshot;
        const keep = Object.entries(last).sort((a, b) => (b[1].at > a[1].at ? 1 : -1)).slice(0, 50);
        localStorage.setItem(LAST_KEY, JSON.stringify(Object.fromEntries(keep)));
      } catch {}
      history.replaceState(null, "", `?q=${encodeURIComponent(r.mint)}`);
      setMemo({ text: r.memo, by: "template", pending: true });
      const m = await fetch("/api/memo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: r.mint, lang: localStorage.getItem("ts.lang") || "en" }) }).then((x) => x.json()).catch(() => null);
      setMemo(m?.memo ? { text: m.memo, by: m.by, rejected: m.rejected, attempts: m.attempts } : { text: r.memo, by: "template" });
    } catch { setErr("Network error. Try again."); } finally { setBusy(false); }
  }

  async function rewriteMemo(l) {
    setMemo((m) => ({ ...m, pending: true }));
    const m = await fetch("/api/memo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: res.mint, lang: l }) }).then((x) => x.json()).catch(() => null);
    setMemo(m?.memo ? { text: m.memo, by: m.by, attempts: m.attempts } : { text: res.memo, by: "template" });
  }

  // Share with the picture: phones get the system share sheet with the PNG; desktops get the PNG copied and
  // downloaded, and the X post opens with the /s/ link, whose preview card is the same picture.
  async function share() {
    const link = `https://scout.zerobots.network/s/${res.mint}`;
    const text = `${res.token.symbol} on Token Scout: ${verdict(res.flags).text}`;
    const img = fetch(`/api/card?q=${res.mint}`).then((r) => r.blob());
    setShareMsg("…");
    try {
      const file = new File([await img], `token-scout-${res.token.symbol}.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ files: [file], text: `${text} ${link}` });
        setShareMsg(""); return;
      }
      window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`, "_blank", "noopener");
      let copied = false;
      try { await navigator.clipboard.write([new ClipboardItem({ "image/png": file })]); copied = true; } catch {}
      const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      setShareMsg(copied ? "Picture copied and downloaded: paste it into the post (Ctrl+V). The link also shows it as a card." : "Picture downloaded: attach it to the post. The link also shows it as a card.");
    } catch (e) { setShareMsg(e?.name === "AbortError" ? "" : "Could not make the picture. The link still shows a preview card."); }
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
    for (const t of (wallet?.tokens || []).slice(0, 20)) {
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
          <a className="ghost btn navlink" href="/radar">Rug radar</a>
          <a className="ghost btn navlink" href="/cases">Case files</a>
          <a className="ghost btn navlink" href="/watch">Watchlist</a>
          <button className="ghost icon" onClick={toggleTheme} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title={theme === "dark" ? "Light theme" : "Dark theme"}>
            {theme === "dark"
              ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
              : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>}
          </button>
          <button className="ghost" onClick={connect} title="Read-only: lists your tokens so you can scout them all. Never asks you to sign.">{wallet ? short(wallet.owner) : "Scan my wallet"}</button>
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
          <p className="ex">Try: {EXAMPLES.map(([s, m]) => <button key={s} className="chip" onClick={() => run(m)}>{s}</button>)}
            <button className="chip risky" onClick={() => run(RISKY[1])} title="A real token that collapsed in Feb 2025">Risky: {RISKY[0]}</button>
            <button className="chip risky" title="The riskiest of the newest Solana pools on the rug radar" onClick={async () => { const d = await fetch("/api/radar").then((r) => r.json()).catch(() => null); if (d?.rows?.[0]) run(d.rows[0].mint); else setErr("The rug radar is busy. Try again in a minute."); }}>Launched minutes ago</button>
            {" "}· <a href="/cases">Case files</a></p>
        </section>

        {err && <p className="err" role="alert">{err}</p>}
        {busy && !res && <div className="card loading" aria-live="polite">Running checks (<Elapsed />): price, pools, holders, trades, the mint on Solana, holder wallets, LP, a sell quote, comparables… <small>A token's first check takes about 10–20 s; a repeat within a minute comes from cache.</small></div>}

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
              {shareMsg && shareMsg !== "…" && <p className="meta share-msg" role="status">{shareMsg}</p>}
              <div className="act">
                <Score score={res.score} />
                <span className={`pill ${v.level}`}>{v.text}</span>
                <button className="ghost" onClick={toggleWatch} aria-pressed={watching}>{watching ? "Watching ✓" : "Watch"}</button>
                <button className="ghost" onClick={share} disabled={shareMsg === "…"}>Share</button>
                <button className="ghost" onClick={() => setCmpOpen((x) => !x)} aria-expanded={cmpOpen}>Compare</button>
                {[["Jupiter", `https://jup.ag/swap/SOL-${res.mint}`], ["Phantom", `https://phantom.app/ul/browse/${encodeURIComponent(`https://jup.ag/swap/SOL-${res.mint}`)}?ref=${encodeURIComponent("https://scout.zerobots.network")}`]].map(([n, href]) => (
                  <a key={n} className="ghost btn" href={href} target="_blank" rel="noreferrer" title={`Open the swap page in ${n}. Token Scout signs nothing.`} onClick={(e) => { const k = res.flags.filter((f) => f.level === "high").length; if (k && !confirm(`Token Scout found ${k} serious risk${k === 1 ? "" : "s"} for ${res.token.symbol}. Open ${n} anyway?`)) e.preventDefault(); }}>{n} ↗</a>
                ))}
              </div>
            </section>

            {changes && (
              <section className="card changes" aria-live="polite">
                <h3>Since your last scan <small>{new Date(changes.at).toLocaleString()}</small></h3>
                {changes.list.length ? <ul className="flags">{changes.list.map((c, i) => <li key={i} className={c.level}><b>{c.level}</b> {c.text}</li>)}</ul> : <p className="meta">Nothing important changed.</p>}
              </section>
            )}

            <section className="stats">
              {stat("price", "Price")}{stat("mcap", "Market cap")}{stat("liq", "Liquidity, all pools")}{stat("vol24", "24h volume")}{stat("holders", "Holders")}{stat("gtScore", "Trust score")}
            </section>

            {cmpOpen && (
              <section className="card">
                <h3>Compare with another token</h3>
                <form className="ask small" onSubmit={async (e) => { e.preventDefault(); const q2 = e.currentTarget.elements.vs.value.trim(); if (!q2) return; setVs({ busy: true }); const r2 = await getScout(q2).catch(() => ({ error: "Network error." })); setVs(r2); }}>
                  <label htmlFor="vs" className="sr">Second token</label>
                  <input id="vs" name="vs" placeholder="Mint or ticker, e.g. WIF" autoComplete="off" spellCheck={false} />
                  <button disabled={vs?.busy}>{vs?.busy ? "…" : "Compare"}</button>
                </form>
                {vs?.error && <p className="err">{vs.error}</p>}
                {vs?.facts && (() => { const G = Object.fromEntries(vs.facts.map((f) => [f.key, f])); const v2 = verdict(vs.flags); return (
                  <div className="scroll"><table>
                    <thead><tr><th></th><th>{res.token.symbol}</th><th><button className="link" onClick={() => run(vs.mint)}>{vs.token.symbol}</button></th></tr></thead>
                    <tbody>{CMP.map(([k, label]) => <tr key={k}><td>{label || k}</td>
                      <td className="mono">{k === "Verdict" ? <span className={`pill ${v.level}`}>{v.text}</span> : k === "Safety score" ? res.score?.score : F[k]?.value ?? "–"}</td>
                      <td className="mono">{k === "Verdict" ? <span className={`pill ${v2.level}`}>{v2.text}</span> : k === "Safety score" ? vs.score?.score : G[k]?.value ?? "–"}</td></tr>)}</tbody>
                  </table></div>); })()}
              </section>
            )}

            <nav className="tabs" role="tablist" aria-label="Report sections">
              {TABS.filter(([k]) => k !== "selling" || res.extra?.impact?.length || F.sim).filter(([k]) => k !== "holders" || res.holders || res.lp || res.extra?.wallets?.length).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}{k === "sources" ? ` (${res.facts.length})` : ""}</button>
              ))}
            </nav>

            {tab === "overview" && (
            <div className="grid">
              <section className="card">
                <h3 className="row">Memo
                  <select aria-label="Memo language" value={lang} onChange={(e) => { setLang(e.target.value); try { localStorage.setItem("ts.lang", e.target.value); } catch {} if (res) rewriteMemo(e.target.value); }}>
                    {LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                  </select>
                </h3>
                {memo && <Memo text={memo.text} />}
                <p className="meta">
                  {memo?.pending ? "Writing with AI… showing the rule-based memo meanwhile." : memo?.by === "template" ? "Rule-based memo (no AI)." : `Written by ${memo?.by}; every number checked against the facts${memo?.attempts > 1 ? " (rewritten once)" : ""}.`}
                </p>
              </section>
              <section className="card">
                <h3>Risk flags</h3>
                <p className="counts">{["high", "medium", "ok", "info"].map((l) => { const n = res.flags.filter((f) => f.level === l).length; return n ? <span key={l} className={`pill ${l}`}>{n} {{ high: "serious", medium: "to watch", ok: "OK", info: "info" }[l]}</span> : null; })}</p>
                <ul className="flags">
                  {res.flags.map((f, i) => (
                    <li key={i} className={f.level}><b>{f.level === "ok" ? "OK" : f.level}</b><span>{f.text} {f.facts.map((id) => <a key={id} className="cite" href={`#${id}`}>{id}</a>)}</span></li>
                  ))}
                  {!res.flags.length && <li className="ok"><b>OK</b> No rule was triggered.</li>}
                </ul>
              </section>
            </div>
            )}
            {tab === "overview" && <Ask mint={res.mint} Cite={Memo} />}

            {tab === "selling" && (
              <div className="grid one">
              {(res.extra?.impact?.length > 0 || F.sim) && (
                <section className="card">
                  <h3>Selling it now <small>Jupiter quotes, Solana simulation</small></h3>
                  {res.extra.impact.length > 0 && (
                    <div className="scroll"><table>
                      <thead><tr><th>Sell</th><th>You get</th><th>Loss</th></tr></thead>
                      <tbody>{res.extra.impact.map((r, i) => <tr key={i}><td>{r.label === "Largest holder's bag" ? <>Largest holder's bag <small>({usd(r.usd)})</small></> : r.label}</td><td className="mono">{r.got == null ? "no route" : usd(r.got)}</td><td className={`mono ${r.loss >= 20 ? "down" : ""}`}>{r.loss == null ? "–" : `${r.loss.toFixed(1)}%`}</td></tr>)}</tbody>
                    </table></div>
                  )}
                  {F.sim && <p className="meta">Simulated sell from a real holder wallet: <b>{F.sim.value}</b> <a className="cite" href={`#${F.sim.id}`}>{F.sim.id}</a></p>}
                </section>
              )}
              </div>
            )}

            {tab === "holders" && (
              <div className="grid one">
                {res.extra?.wallets?.length > 1 && (
                  <section className="card">
                    <h3>Bubble map <small>top holder wallets and who funded them</small></h3>
                    <BubbleMap wallets={res.extra.wallets} />
                    {res.extra.dist && <Dist d={res.extra.dist} />}
                    <Facts F={F} keys={["top10", "top10Real", "walletsChecked", "cluster", "cluster2", "bundle", "early", "snipersExit", "fresh"]} />
                  </section>
                )}
                {F.whaleMoves && (
                  <section className="card">
                    <h3>Top holder moves, last 24h <small>Solana RPC</small></h3>
                    <Facts F={F} keys={["whaleMoves"]} />
                    {res.extra.whales.length > 0 && <div className="scroll"><table className="nw">
                      <thead><tr><th>When</th><th>Wallet</th><th>Move</th><th>Amount</th><th>To</th></tr></thead>
                      <tbody>{res.extra.whales.map((w) => <tr key={w.sig}><td className="mono">{new Date(w.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td><td className="mono"><a href={`https://solscan.io/tx/${w.sig}`} target="_blank" rel="noreferrer">{short(w.wallet)}</a></td><td className={w.dir === "out" ? "down" : "up"}>{w.dir}</td><td className="mono">{w.usd != null ? usd(w.usd) : w.amount.toLocaleString("en-US", { maximumFractionDigits: 0 })}</td><td>{w.cex ? <b>{w.cex}</b> : w.to ? short(w.to) : "–"}</td></tr>)}</tbody>
                    </table></div>}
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
                          <td>{{ funder: "Same funder", funder2: "Same funder, 2 steps back", bundle: g.jito ? "Same block (Jito bundle)" : "Same block", early: "First 3 blocks", fresh: "Wallets under 7 days" }[g.kind]}{g.kind === "funder" && <> · <a href={`https://solscan.io/account/${g.key}`} target="_blank" rel="noreferrer">{g.key.slice(0, 4)}…{g.key.slice(-4)}</a>{g.busy ? " (busy wallet)" : ""}</>}</td>
                          <td className="mono">{g.wallets.map((w) => <a key={w.owner} href={`https://solscan.io/account/${w.owner}`} target="_blank" rel="noreferrer">{w.owner.slice(0, 4)}…{w.owner.slice(-4)} </a>)}</td>
                          <td className="mono">{g.pct.toFixed(1)}%</td>
                        </tr>
                      ))}</tbody>
                    </table></div>
                  ) : <p className="meta">{res.holders.checked} top holder wallets checked: no shared funder, no same-block buys.</p>)}
                  {!res.holders && <p className="meta">Holder wallets were not checked this time (no holder list, or the Solana RPC was busy).</p>}
                  {res.lp?.kind === "lp" && <p className="meta">LP of the largest pool ({res.lp.dex}): {res.lp.burned.toFixed(1)}% burned{res.lp.holdersUnread ? `, ${res.lp.unknown.toFixed(1)}% not checked` : `, ${res.lp.locked.toFixed(1)}% locked, ${res.lp.wallet.toFixed(1)}% in wallets${res.lp.program > 0.05 ? `, ${res.lp.program.toFixed(1)}% in other programs` : ""}`}.</p>}
                  {res.extra?.lpEvents?.length > 0 && <><h4>Liquidity adds and removes</h4><div className="scroll"><table className="nw">
                    <thead><tr><th>When</th><th>What</th><th>LP size</th><th>By</th></tr></thead>
                    <tbody>{res.extra.lpEvents.map((e) => <tr key={e.sig}><td className="mono">{new Date(e.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td><td className={e.kind === "removed" ? "down" : e.kind === "added" ? "up" : ""}>{e.kind}</td><td className="mono">{e.pctOfNow == null ? "–" : `${e.pctOfNow.toFixed(2)}% of LP supply now`}</td><td className="mono"><a href={`https://solscan.io/tx/${e.sig}`} target="_blank" rel="noreferrer">{short(e.by)}</a></td></tr>)}</tbody>
                  </table></div></>}
                  {res.lp && res.lp.kind !== "lp" && res.lp.dex && <p className="meta">Largest pool: {res.lp.dex}{res.lp.kind === "positions" ? " (liquidity positions, no LP token to burn or lock)" : res.lp.kind === "curve" ? " (bonding curve, no LP)" : ""}.</p>}
                </section>
              )}
              </div>
            )}

            {tab === "creator" && (
              <div className="grid">
                <section className="card">
                  <h3>Creator <small>Solana RPC</small></h3>
                  {res.extra?.dev ? <p className="meta">Wallet <a href={`https://solscan.io/account/${res.extra.dev.creator}`} target="_blank" rel="noreferrer">{short(res.extra.dev.creator)}</a> (from the {res.extra.dev.via}).</p> : <p className="meta">Creator wallet not found (too many transactions to reach the first one).</p>}
                  <Facts F={F} keys={["devHolds", "devSold", "devLaunches", "devOthers", "curve", "devPct"]} />
                  {res.extra?.devTokens?.length > 0 && <div className="scroll"><table>
                    <thead><tr><th>Other token</th><th>Liquidity</th><th>Now</th></tr></thead>
                    <tbody>{res.extra.devTokens.map((t) => <tr key={t.mint}><td><button className="link" onClick={() => run(t.mint)}>{t.symbol || short(t.mint)}</button></td><td className="mono">{t.liq != null ? usd(t.liq) : "–"}</td><td className={t.outcome === "still trading" ? "up" : "down"}>{t.outcome}</td></tr>)}</tbody>
                  </table></div>}
                </section>
                <section className="card">
                  <h3>Token and project <small>metadata, website, socials</small></h3>
                  <Facts F={F} keys={["meta", "metaChanges", "mintAuth", "freezeAuth", "program", "ext", "hookUpgrade", "defaultState", "copycat", "metaHost", "siteUp", "domainAge", "socials", "tgMembers", "github"]} />
                </section>
              </div>
            )}

            {tab === "market" && (
              <div className="grid">
                {res.chart?.length > 1 && <section className="card"><h3>{res.chart.length}-day price <small>largest pool</small></h3><Spark points={res.chart} marks={res.extra?.dev?.trades || []} />{res.extra?.dev?.trades?.some((m) => m.at >= res.chart[0][0]) && <p className="meta">Dashed lines: the creator wallet's buys (green) and sells (red), from its last {res.extra.dev.scanned} transactions.</p>}</section>}
              <section className="card">
                <h3>Top pools</h3>
                <div className="scroll"><table>
                  <thead><tr><th>Pool</th><th>Liquidity</th><th>24h vol</th></tr></thead>
                  <tbody>{res.pools.map((p) => <tr key={p.address}><td><a href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noreferrer">{p.name}</a></td><td className="mono">{usd(p.reserve)}</td><td className="mono">{usd(p.vol24)}</td></tr>)}</tbody>
                </table></div>
                <p className="attr">On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">GeckoTerminal</a></p>
              </section>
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
              </div>
            )}
            {tab === "market" && (res.extra?.traders?.length > 0 || res.extra?.holderPoints?.length > 1) && (
              <section className="card">
                <h3>Holders and top traders</h3>
                {res.extra.holderPoints.length > 1 && <><h4>Holders, last 7 days{F.holders7d ? `: ${F.holders7d.value}` : ""}</h4><Spark points={res.extra.holderPoints} /></>}
                {res.extra.traders.length > 0 && (
                  <div className="scroll"><table>
                    <thead><tr><th>Trader</th><th>Realized PnL</th><th>Unrealized</th><th>Bought</th><th>Sold</th></tr></thead>
                    <tbody>{res.extra.traders.map((t) => <tr key={t.address}><td className="mono"><a href={`https://solscan.io/account/${t.address}`} target="_blank" rel="noreferrer">{t.label || short(t.address)}</a></td><td className={`mono ${t.realized >= 0 ? "up" : "down"}`}>{usd(t.realized)}</td><td className="mono">{usd(t.unrealized)}</td><td className="mono">{usd(t.bought)}</td><td className="mono">{usd(t.sold)}</td></tr>)}</tbody>
                  </table></div>
                )}
                <p className="attr">On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">GeckoTerminal</a></p>
              </section>
            )}


            {tab === "sources" && (
            <section className="card">
              <h3 className="row">Facts and sources
                <span className="act">
                  <button className="ghost" onClick={() => { const b = new Blob([toMarkdown(res, v.text)], { type: "text/markdown" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `token-scout-${res.token.symbol}.md`; a.click(); }}>Markdown</button>
                  <button className="ghost" onClick={() => window.print()}>PDF</button>
                </span>
              </h3>
              <div className="scroll">
                <table className="facts">
                  <thead><tr><th>ID</th><th>Fact</th><th>Value</th><th>Source</th></tr></thead>
                  <tbody>
                    {res.facts.map((f) => (
                      <tr key={f.id} id={f.id}><td className="mono nowrap">{f.id}</td><td>{f.label}</td><td className="mono">{f.value}</td><td><a href={f.source.url} target="_blank" rel="noreferrer">{f.source.name}</a></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Attribution />
            </section>
            )}

            <details className="card trace">
              <summary>Agent steps ({res.trace.filter((t) => t.ok).length}/{res.trace.length} succeeded, data plan: {res.plan})</summary>
              <ol>{res.trace.map((t, i) => <li key={i} className={t.ok ? "" : "bad"}><b>{t.ok ? "✓" : "✗"}</b> {t.step} <span>{t.source} · {t.cached ? "cached" : `${t.ms} ms`}{t.ok ? "" : ` · ${t.status || "timeout"}, skipped`}</span></li>)}</ol>
            </details>
          </div>
        )}

        {watch.length > 0 && (
          <section className="card">
            <h3>Watchlist <small>re-checked every 5 minutes while this page is open</small></h3>
            <p className="meta">{tg ? <>Alerts also go to your Telegram. <button className="link" onClick={() => { try { localStorage.removeItem(TG_KEY); } catch {} setTg(null); }}>Turn off</button></> : <>Get these alerts on Telegram: <a href="https://t.me/ZeroBotsScoutBot?start=link" target="_blank" rel="noreferrer">open the bot</a>, press Start, then tap the link it sends back.</>}</p>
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
                <button onClick={scanWallet}>Scout all {Math.min(20, wallet.tokens.length)} tokens</button>
                <div className="scroll"><table>
                  <thead><tr><th>Token</th><th>Amount</th><th>Value</th><th>Scout</th></tr></thead>
                  <tbody>{[...wallet.tokens].sort((a, b) => RANK[scan[a.mint]?.v?.level ?? "x"] - RANK[scan[b.mint]?.v?.level ?? "x"]).map((t) => (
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
        <p><a href="/radar">Rug radar</a> · <a href="/cases">Case files</a> · <a href="/watch">Watchlist</a> · <a href="https://github.com/zero-bots/token-scout" target="_blank" rel="noreferrer">Source (MIT)</a> · <a href="https://zerobots.network" target="_blank" rel="noreferrer">ZeroBots</a> · Powered by <a href="https://www.coingecko.com/en/api/" target="_blank" rel="noreferrer">CoinGecko API</a></p>
      </footer>
    </>
  );
}
