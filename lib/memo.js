// The memo. Tools did the numbers; the model only writes, and may only quote facts it was given.
// A checker rejects any memo with a number that is not in the facts, and the template memo is the
// fallback, so the page never shows an invented figure.
import { verdict } from "./flags.js";

export const MODEL = "claude-haiku-5-5";

export const SYSTEM = `You are Token Scout, a due-diligence writer for Solana tokens.
Write a short memo for a retail buyer from the FACTS and FLAGS given. Rules:
- Use only the facts given. Copy every number exactly as written in a fact's value, and put the fact id in square brackets right after it, like "liquidity is $1.31M [F5]".
- Never compute, round, convert or estimate a number. No numbers that are not in a fact value.
- 4 to 6 short bullet lines starting with "- ", then one final line starting with "Bottom line:".
- Lead with the most serious flags. Plain English, no hype, no price predictions, no advice to buy or sell.`;

export function factsBlock(r) {
  const facts = r.facts.map((f) => `${f.id} | ${f.label} | ${f.value}`).join("\n");
  const flags = r.flags.length ? r.flags.map((f) => `[${f.level}] ${f.text} (facts: ${f.facts.join(", ")})`).join("\n") : "none";
  return `TOKEN: ${r.token.name} (${r.token.symbol}), mint ${r.mint}\nFACTS:\n${facts}\nFLAGS:\n${flags}`;
}

const NUM_RE = /\$?\d[\d,]*(?:\.\d+)?\s?[KMB%]?/g;
const norm = (s) => s.replace(/[,\s]/g, "");

/** Every number in the memo must appear in a fact value or flag text; every number-bearing line must cite a fact. */
export function checkGrounding(memo, r) {
  // Labels count too: "30-day" or "24h" in a label is wording, not a computed number.
  const corpus = norm([...r.facts.flatMap((f) => [f.value, f.label]), ...r.flags.map((f) => f.text)].join(" | "));
  const ids = new Set(r.facts.map((f) => f.id));
  const problems = [];
  for (const line of memo.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const plain = line.replace(/\[F\d+\]/g, "");
    const nums = (plain.match(NUM_RE) || []).map((x) => x.trim()).filter((x) => !/^\d$/.test(x));
    for (const x of nums) if (!corpus.includes(norm(x))) problems.push(`"${x}" is not in the facts`);
    const cites = [...line.matchAll(/\[(F\d+)\]/g)].map((m) => m[1]);
    for (const c of cites) if (!ids.has(c)) problems.push(`unknown citation ${c}`);
    if (nums.length && !cites.length) problems.push(`no citation on: ${line.slice(0, 60)}`);
  }
  return { ok: problems.length === 0, problems };
}

/** Deterministic memo from the rules; used when no model key is set or the model's draft fails the check. */
export function templateMemo(r) {
  const F = Object.fromEntries(r.facts.map((f) => [f.key, f]));
  const c = (k) => (F[k] ? ` [${F[k].id}]` : "");
  const lines = [];
  for (const f of r.flags.filter((x) => x.level === "high" || x.level === "medium").slice(0, 3)) lines.push(`- ${f.text}${f.facts.length ? ` [${f.facts[0]}]` : ""}`);
  if (F.price) lines.push(`- Trades at ${F.price.value}${c("price")}` + (F.liq ? ` with ${F.liq.value} liquidity${c("liq")}` : "") + (F.vol24 ? ` and ${F.vol24.value} 24h volume${c("vol24")}` : "") + ".");
  if (F.top10 && !r.flags.some((f) => f.code === "concentrated")) lines.push(`- Top 10 holders own ${F.top10.value}${c("top10")} across ${F.holders ? F.holders.value : "an unknown number of"} holders${c("holders")}.`);
  if (F.mintAuth) lines.push(`- Mint authority: ${F.mintAuth.value}${c("mintAuth")}; freeze authority: ${F.freezeAuth?.value || "unknown"}${c("freezeAuth")}.`);
  if (F.change30) lines.push(`- ${F.change30.label}: ${F.change30.value}${c("change30")}.`);
  const v = verdict(r.flags);
  lines.push(`Bottom line: ${v.level === "high" ? "serious risks found; check them before buying." : v.level === "medium" ? "no blocking risk found, but watch the points above." : "no red flags in the data checked; this is not a guarantee."}`);
  return lines.slice(0, 7).join("\n");
}

/**
 * Write the memo with Claude, check it, retry once with the problems, else fall back to the template.
 * :param client: an Anthropic client, or null for template only.
 */
export const LANG_NAMES = { en: "English", vi: "Vietnamese", es: "Spanish", zh: "Simplified Chinese", id: "Indonesian", ko: "Korean" };

export async function writeMemo(r, client, lang = "en") {
  if (!client) return { memo: templateMemo(r), by: "template", check: { ok: true, problems: [] } };
  const L = LANG_NAMES[lang] && lang !== "en" ? `\nWrite the memo in ${LANG_NAMES[lang]}, but keep every number, symbol and "Bottom line:" label exactly as given in English form (e.g. "$1.31M", "44.9%").` : "";
  const messages = [{ role: "user", content: factsBlock(r) + L }];
  let lastProblems = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await client.messages.create({
        model: MODEL, max_tokens: 500, thinking: { type: "disabled" }, output_config: { effort: "low" },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }], messages,
      }, { timeout: 20000, maxRetries: 1 });
      const memo = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
      const check = checkGrounding(memo, r);
      if (check.ok && memo) return { memo, by: MODEL, check, attempts: attempt + 1 };
      lastProblems = check.problems;
      messages.push({ role: "assistant", content: memo || "(empty)" }, { role: "user", content: `Rewrite. These problems were found: ${check.problems.slice(0, 8).join("; ")}. Only copy numbers exactly from fact values, each with its [F#].` });
    } catch (e) {
      lastProblems = [`model error: ${e?.status || e?.name || "unknown"}`];
      break;
    }
  }
  return { memo: templateMemo(r), by: "template", check: { ok: true, problems: [] }, rejected: lastProblems };
}
