import cases from "../../public/cases/index.json";

export const metadata = { title: "Case files: tokens Token Scout flagged", description: "Saved Token Scout reports of real Solana tokens, with the flags raised at scan time and a source for every number." };
const when = (s) => `${s.slice(0, 10)} ${s.slice(11, 16)} UTC`;

// Saved, unedited reports. Each one links to its full JSON as captured and to a live re-run.
export default function Cases() {
  return (
    <>
      <header className="top"><a className="brand" href="/"><span className="mark" aria-hidden /> Token Scout <em>by ZeroBots</em></a><nav><a className="ghost btn" href="/radar">Rug radar</a></nav></header>
      <main>
        <section className="hero"><h1>Case files: <span>what it caught</span></h1><p className="sub">Real Solana tokens, saved exactly as Token Scout reported them, with the scan time. Open the saved JSON to see every fact and its source, or re-run the check to see the token today.</p></section>
        {cases.map((c) => (
          <section className="card" key={c.mint}>
            <h3>{c.name} <small>{c.symbol} · scanned {when(c.at)}</small></h3>
            <p><span className={`pill ${c.verdict.level}`}>{c.verdict.text}</span>{c.score != null && <> <b className="mono">{c.score}/100</b> <small className="meta">safety score</small></>}</p>
            <p className="meta">{c.note}</p>
            <ul>{c.flags.map((f, i) => <li key={i}><span className={`pill ${f.level}`}>{f.level === "high" ? "serious" : "watch"}</span> {f.text}</li>)}</ul>
            <div className="scroll"><table>
              <tbody>{c.facts.map((f) => <tr key={f.id}><td className="mono" style={{ whiteSpace: "nowrap" }}>{f.id}</td><td>{f.label}</td><td className="mono" style={{ minWidth: "8em" }}>{f.source ? <a href={f.source} target="_blank" rel="noreferrer">{f.value}</a> : f.value}</td></tr>)}</tbody>
            </table></div>
            <p className="meta"><span className="mono">{c.mint}</span> · <a href={`/cases/${c.mint}.json`}>Saved report (JSON)</a> · <a href={`/?q=${c.mint}`}>Re-run it now</a></p>
          </section>
        ))}
        <p className="attr">On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">GeckoTerminal</a> · Data provided by <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a> · mint checks from Solana RPC · quotes from Jupiter. Not financial advice.</p>
      </main>
    </>
  );
}
