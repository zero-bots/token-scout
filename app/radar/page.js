"use client";
import { useEffect, useState } from "react";

const usd = (v) => (v == null ? "n/a" : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);

export default function Radar() {
  const [d, setD] = useState(null);
  useEffect(() => { fetch("/api/radar").then((r) => r.json()).then(setD).catch(() => setD({ error: "Network error." })); }, []);
  return (
    <>
      <header className="top"><a className="brand" href="/"><span className="mark" aria-hidden /> Token Scout <em>by ZeroBots</em></a><nav><a className="ghost btn" href="/watch">Watchlist</a></nav></header>
      <main>
        <section className="hero"><h1>Rug radar: <span>new Solana pools</span></h1><p className="sub">The newest pools on Solana, each given a quick check: mint and freeze authority, liquidity, buys vs sells, and whether $100 can be sold back. Riskiest first. Open one for the full report.</p></section>
        {!d && <div className="card loading">Checking the newest pools…</div>}
        {d?.error && <p className="err">{d.error}</p>}
        {d?.rows && (
          <section className="card">
            <h3>{d.rows.length} newest pools <small>checked {new Date(d.at).toLocaleTimeString()} · refreshes every 5 minutes</small></h3>
            <div className="scroll"><table>
              <thead><tr><th>Token</th><th>Age</th><th>Liquidity</th><th>1h buys / sells</th><th>Sell $100</th><th>Quick check</th></tr></thead>
              <tbody>{d.rows.map((x) => (
                <tr key={x.mint}>
                  <td><a href={`/?q=${x.mint}`}>{x.symbol}</a></td>
                  <td className="mono">{x.age < 1 ? `${Math.max(1, Math.round(x.age * 60))} min` : `${x.age.toFixed(1)} h`}</td>
                  <td className="mono">{usd(x.liq)}</td>
                  <td className="mono">{x.buys} / {x.sells}</td>
                  <td className="mono">{x.sell100 == null ? "no route" : `$${x.sell100.toFixed(2)}`}</td>
                  <td><span className={`pill ${x.level}`}>{x.level === "high" ? "risky" : x.level === "medium" ? "watch" : "OK so far"}</span> <small className="meta">{x.red.join(", ")}</small></td>
                </tr>
              ))}</tbody>
            </table></div>
            <p className="attr">On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">GeckoTerminal</a> · mint checks from Solana RPC · quotes from Jupiter</p>
          </section>
        )}
      </main>
    </>
  );
}
