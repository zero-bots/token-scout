"use client";
import { useEffect, useState } from "react";
import { verdict, diff } from "../../lib/flags.js";

const KEY = "ts.watch.v1";

// Watchlist page: the tokens you watch (kept in this browser), with their latest verdict and alerts.
export default function Watch() {
  const [list, setList] = useState([]), [busy, setBusy] = useState(false);
  useEffect(() => { try { setList(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch {} }, []);
  const save = (w) => { setList(w); try { localStorage.setItem(KEY, JSON.stringify(w)); } catch {} };
  async function checkAll() {
    setBusy(true);
    let w = [...list];
    for (const item of list) {
      const r = await fetch(`/api/scout?q=${item.mint}`).then((x) => x.json()).catch(() => null);
      if (!r || r.error) continue;
      const ch = diff(item.snapshot, r.snapshot);
      w = w.map((x) => (x.mint === item.mint ? { ...x, snapshot: r.snapshot, checked: r.snapshot.at, verdict: verdict(r.flags), alerts: [...ch.map((c) => ({ ...c, at: r.snapshot.at })), ...(x.alerts || [])].slice(0, 8) } : x));
      save(w);
    }
    setBusy(false);
  }
  return (
    <>
      <header className="top"><a className="brand" href="/"><span className="mark" aria-hidden /> Token Scout <em>by ZeroBots</em></a><nav><a className="ghost btn" href="/radar">Rug radar</a></nav></header>
      <main>
        <section className="hero"><h1>Your <span>watchlist</span></h1><p className="sub">Tokens you pressed Watch on, kept in this browser only. Re-checked every 5 minutes while Token Scout is open; alerts can also go to Telegram.</p></section>
        <section className="card">
          <h3 className="row">{list.length} token{list.length === 1 ? "" : "s"} <span className="act"><button className="ghost" onClick={checkAll} disabled={busy || !list.length}>{busy ? "Checking…" : "Check all now"}</button></span></h3>
          {!list.length && <p className="meta">Nothing yet. Scout a token and press Watch.</p>}
          <ul className="watch">
            {list.map((w) => (
              <li key={w.mint}>
                <a href={`/?q=${w.mint}`}><b>{w.symbol}</b></a>
                {w.verdict && <span className={`pill ${w.verdict.level}`}>{w.verdict.text}</span>}
                <span className="meta">checked {w.checked ? new Date(w.checked).toLocaleString() : "never"}</span>
                {(w.alerts || []).slice(0, 3).map((a, i) => <span key={i} className={`alert ${a.level}`}>{a.text}</span>)}
                <button className="x" aria-label={`Stop watching ${w.symbol}`} onClick={() => save(list.filter((x) => x.mint !== w.mint))}>×</button>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
