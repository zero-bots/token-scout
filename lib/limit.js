// Per-visitor and daily caps so a public demo cannot run up the bill.
// shortcut: counters live in this server instance's memory, so a cold start resets them.
// The model's daily cap (MEMO_DAILY_MAX) plus the Anthropic Console spend limit are the hard stops.
export function limiter({ perHour, perDay, daily }) {
  const hits = new Map(), day = { d: "", n: 0 };
  return function allow(ip, now = Date.now()) {
    const d = new Date(now).toISOString().slice(0, 10);
    if (day.d !== d) { day.d = d; day.n = 0; hits.clear(); }
    if (day.n >= daily) return "day";
    const h = (hits.get(ip) || []).filter((t) => now - t < 86400e3);
    if (h.length >= perDay || h.filter((t) => now - t < 3600e3).length >= perHour) { hits.set(ip, h); return "ip"; }
    h.push(now); hits.set(ip, h); day.n++;
    return "";
  };
}
export const ipOf = (req) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
