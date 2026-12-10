import Anthropic from "@anthropic-ai/sdk";
import { scout } from "../../../lib/scout.js";
import { factsBlock, checkGrounding, MODEL } from "../../../lib/memo.js";
import { limiter, ipOf } from "../../../lib/limit.js";

export const dynamic = "force-dynamic";
export const maxDuration = 45;
const allow = limiter({ perHour: 15, perDay: 40, daily: Number(process.env.ASK_DAILY_MAX || 400) });
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const SYSTEM = `You are Token Scout. Answer the user's question about one Solana token using only the FACTS and FLAGS given.
- Copy numbers exactly from fact values and put the fact id right after each, like "liquidity is $1.31M [F5]". Never compute or estimate a number.
- If the facts do not answer the question, say so in one sentence and name what was not checked.
- 1 to 4 short sentences. No price predictions, no advice to buy or sell. Answer in the language of the question.`;

// Ask Scout: questions about a token, answered from the same server-side facts as the report.
export async function POST(req) {
  const { q, question } = await req.json().catch(() => ({}));
  const ask = String(question || "").trim().slice(0, 300);
  if (!ask) return Response.json({ error: "Ask a question." }, { status: 400 });
  if (!client) return Response.json({ error: "AI is not set up on this server." }, { status: 503 });
  if (allow(ipOf(req))) return Response.json({ error: "Question limit reached. Try again later." }, { status: 429 });
  const r = await scout(String(q || ""));
  if (r.error) return Response.json(r, { status: 404 });
  const messages = [{ role: "user", content: `${factsBlock(r)}\n\nQUESTION: ${ask}` }];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await client.messages.create({ model: MODEL, max_tokens: 300, thinking: { type: "disabled" }, output_config: { effort: "low" }, system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }], messages }, { timeout: 20000, maxRetries: 1 });
      const answer = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
      const check = checkGrounding(answer, r);
      if (check.ok && answer) return Response.json({ answer, by: MODEL });
      messages.push({ role: "assistant", content: answer || "(empty)" }, { role: "user", content: `Rewrite. Problems: ${check.problems.slice(0, 6).join("; ")}. Only copy numbers from fact values, each with its [F#].` });
    } catch { break; }
  }
  return Response.json({ answer: "I could not answer that from the checked data without guessing. Look at the Sources tab for every fact.", by: "fallback" });
}
