"use client";
import { useState } from "react";

const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");

/** Risk score dial with the list of what took points off. */
export function Score({ score }) {
  if (!score) return null;
  const c = { low: "var(--lime)", medium: "var(--amber)", high: "var(--coral)" }[score.band];
  const r = 26, len = 2 * Math.PI * r;
  return (
    <details className="score">
      <summary aria-label={`Risk score ${score.score} out of 100`}>
        <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden>
          <circle cx="32" cy="32" r={r} fill="none" stroke="var(--line)" strokeWidth="6" />
          <circle cx="32" cy="32" r={r} fill="none" stroke={c} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(score.score / 100) * len} ${len}`} transform="rotate(-90 32 32)" />
          <text x="32" y="37" textAnchor="middle" fill="var(--ink)" fontSize="17" fontWeight="700" fontFamily="var(--f-mono)">{score.score}</text>
        </svg>
        <span><b>Safety score</b><small>out of 100 · why?</small></span>
      </summary>
      <div className="score-why">
        <p className="meta">Starts at 100. Each serious risk takes 25 points, each thing to watch 10, each note 2.</p>
        {score.parts.length ? <ul>{score.parts.map((p, i) => <li key={i} className={p.level}><b className="mono">{p.points}</b> {p.text}</li>)}</ul> : <p className="meta">Nothing took points off.</p>}
      </div>
    </details>
  );
}

/** Rows of facts by key, each with its id and source. */
export function Facts({ F, keys }) {
  const rows = keys.map((k) => F[k]).filter(Boolean);
  if (!rows.length) return null;
  return (
    <dl className="kv">
      {rows.map((f) => (
        <div key={f.id}><dt>{f.label}</dt><dd><span className="mono">{f.value}</span> <a className="cite" href={`#${f.id}`}>{f.id}</a></dd></div>
      ))}
    </dl>
  );
}

/** Holder wallets as bubbles: size = share of supply; wallets with the same funder sit together around it. */
export function BubbleMap({ wallets }) {
  if (!wallets || wallets.length < 2) return null;
  const W = 640, max = Math.max(...wallets.map((w) => w.pct || 0), 0.01);
  const rad = (p) => 8 + 30 * Math.sqrt((p || 0) / max);
  const byF = new Map();
  for (const w of wallets) if (w.funder) byF.set(w.funder, [...(byF.get(w.funder) || []), w]);
  const groups = [...byF.entries()].filter(([, ws]) => ws.length >= 2);
  const inGroup = new Set(groups.flatMap(([, ws]) => ws.map((w) => w.owner)));
  const singles = wallets.filter((w) => !inGroup.has(w.owner));
  const H = groups.length ? 340 : 190;
  const nodes = [], links = [], hubs = [];
  groups.forEach(([f, ws], gi) => {
    const cx = (W / (groups.length + 1)) * (gi + 1), cy = H * 0.42;
    hubs.push({ f, x: cx, y: cy });
    ws.forEach((w, i) => { const a = (i / ws.length) * Math.PI * 2; const d = 58 + rad(w.pct); nodes.push({ ...w, x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d * 0.75, g: true }); links.push([cx, cy, nodes.at(-1).x, nodes.at(-1).y]); });
  });
  singles.forEach((w, i) => { const cols = Math.max(1, singles.length); nodes.push({ ...w, x: (W / (cols + 1)) * (i + 1), y: groups.length ? H - 46 : H / 2 + (i % 2 ? 44 : -44) }); });
  return (
    <figure className="bubbles">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${wallets.length} top holder wallets; ${groups.length} group(s) funded by one wallet`}>
        {links.map((l, i) => <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} stroke="var(--lime)" strokeOpacity=".45" strokeWidth="1.5" />)}
        {hubs.map((h) => <a key={h.f} href={`https://solscan.io/account/${h.f}`} target="_blank" rel="noreferrer"><rect x={h.x - 7} y={h.y - 7} width="14" height="14" rx="3" fill="var(--lime)"><title>Funder {h.f}</title></rect></a>)}
        {nodes.map((n) => (
          <a key={n.owner} href={`https://solscan.io/account/${n.owner}`} target="_blank" rel="noreferrer">
            <circle cx={n.x} cy={n.y} r={rad(n.pct)} fill={n.cex ? "var(--amber)" : n.g ? "var(--lime)" : "var(--mute)"} fillOpacity={n.g ? 0.55 : 0.3} stroke={n.cex ? "var(--amber)" : n.g ? "var(--lime)" : "var(--mute)"}><title>{`${n.owner}\n${(n.pct || 0).toFixed(2)}% of supply${n.cex ? `\n${n.cex}` : ""}${n.funder ? `\nfunded by ${n.funder}` : ""}`}</title></circle>
            {rad(n.pct) > 18 && <text x={n.x} y={n.y + 4} textAnchor="middle" fontSize="11" fill="var(--ink)" fontFamily="var(--f-mono)">{(n.pct || 0).toFixed(1)}%</text>}
          </a>
        ))}
      </svg>
      <figcaption className="meta">Circle size = share of supply. <span className="dot lime" /> funded by the same wallet (square) · <span className="dot amber" /> exchange · <span className="dot grey" /> no shared funder. Tap a circle to open it on Solscan.</figcaption>
    </figure>
  );
}

/** Ask Scout: a question answered only from this report's facts. */
export function Ask({ mint, Cite }) {
  const [q, setQ] = useState(""), [a, setA] = useState(null), [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault(); if (!q.trim()) return;
    setBusy(true); setA(null);
    const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: mint, question: q }) }).then((x) => x.json()).catch(() => ({ error: "Network error." }));
    setA(r); setBusy(false);
  };
  return (
    <section className="card">
      <h3>Ask Scout <small>answers only from this report</small></h3>
      <form className="ask small" onSubmit={go}>
        <label htmlFor="askq" className="sr">Question about this token</label>
        <input id="askq" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Can the creator still dump on me?" maxLength={300} />
        <button disabled={busy}>{busy ? "…" : "Ask"}</button>
      </form>
      <p className="ex">{["Is the liquidity safe?", "Who holds the most?", "Can I sell it?"].map((s) => <button key={s} className="chip" onClick={() => setQ(s)}>{s}</button>)}</p>
      {a && <div className="memo answer">{a.error ? <p>{a.error}</p> : <Cite text={a.answer} />}</div>}
    </section>
  );
}

/** Markdown copy of the report. */
export function toMarkdown(res, verdictText) {
  const L = [`# ${res.token.name} (${res.token.symbol}) — Token Scout`, "", `Mint: \`${res.mint}\`  `, `Verdict: **${verdictText}**${res.score ? ` · Safety score ${res.score.score}/100` : ""}  `, `Report: https://scout.zerobots.network/?q=${res.mint}`, "", "## Risk flags", ""];
  for (const f of res.flags) L.push(`- **${f.level.toUpperCase()}** ${f.text} (${f.facts.join(", ")})`);
  L.push("", "## Facts and sources", "", "| ID | Fact | Value | Source |", "|---|---|---|---|");
  for (const f of res.facts) L.push(`| ${f.id} | ${f.label} | ${String(f.value).replace(/\|/g, "/")} | [${f.source.name}](${f.source.url}) |`);
  L.push("", "_Research tool, not financial advice. Data: CoinGecko, GeckoTerminal, Solana RPC, Jupiter._");
  return L.join("\n");
}

export { short };
