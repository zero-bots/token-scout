import { radar } from "../../../lib/radar.js";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

// Cached at the edge for 5 minutes, so every visitor shares one run.
export async function GET() {
  const r = await radar();
  return Response.json(r, { status: r.error ? 502 : 200, headers: r.error ? {} : { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" } });
}
