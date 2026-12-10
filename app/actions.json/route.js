// Tells Blink clients which paths are Solana Actions.
const H = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,OPTIONS", "access-control-allow-headers": "Content-Type" };
export const GET = () => Response.json({ rules: [{ pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] }, { headers: H });
export const OPTIONS = () => new Response(null, { headers: H });
