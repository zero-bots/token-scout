// Small Solana helpers with no extra dependency: base58, reading pubkeys/u64 from account data,
// program-derived addresses (for the Metaplex metadata account) and the metadata layout.
import { createHash } from "node:crypto";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58encode(bytes) {
  let x = 0n; for (const b of bytes) x = x * 256n + BigInt(b);
  let s = ""; while (x > 0n) { s = B58[Number(x % 58n)] + s; x /= 58n; }
  for (const b of bytes) { if (b) break; s = "1" + s; }
  return s;
}
export function b58decode(str) {
  let x = 0n; for (const c of str) { const i = B58.indexOf(c); if (i < 0) throw new Error("bad base58"); x = x * 58n + BigInt(i); }
  const out = []; while (x > 0n) { out.unshift(Number(x % 256n)); x /= 256n; }
  for (const c of str) { if (c !== "1") break; out.unshift(0); }
  return Uint8Array.from(out);
}
export const pubkeyAt = (buf, off) => (buf.length >= off + 32 ? b58encode(buf.subarray(off, off + 32)) : null);
export const u64At = (buf, off) => (buf.length >= off + 8 ? buf.readBigUInt64LE(off) : null);
export const dataOf = (acc) => (acc?.data?.[0] ? Buffer.from(acc.data[0], "base64") : Buffer.alloc(0));

// ed25519: a PDA must NOT be a valid curve point. Decompress y and test whether x² has a root.
const P = 2n ** 255n - 19n, D = (-121665n * inv(121666n)) % P;
function pow(b, e) { let r = 1n; b %= P; if (b < 0n) b += P; while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r; }
function inv(a) { return pow(a, P - 2n); }
export function onCurve(bytes) {
  const b = Uint8Array.from(bytes); b[31] &= 0x7f;
  let y = 0n; for (let i = 31; i >= 0; i--) y = y * 256n + BigInt(b[i]);
  if (y >= P) return false;
  const y2 = y * y % P, u = (y2 - 1n + P) % P, v = (D * y2 + 1n) % P;
  const x2 = u * inv(v) % P;
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}
export function findPda(seeds, programId) {
  const prog = b58decode(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash("sha256");
    for (const s of seeds) h.update(s);
    h.update(Uint8Array.of(bump)); h.update(prog); h.update(Buffer.from("ProgramDerivedAddress"));
    const out = h.digest();
    if (!onCurve(out)) return b58encode(out);
  }
  return null;
}

export const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
export const metadataPda = (mint) => findPda([Buffer.from("metadata"), b58decode(METAPLEX), b58decode(mint)], METAPLEX);

/** Parse the start of a Metaplex metadata account: update authority, name, symbol, is_mutable. */
export function parseMetadata(buf) {
  if (buf.length < 70 || buf[0] !== 4) return null; // key 4 = MetadataV1
  const updateAuthority = pubkeyAt(buf, 1);
  let o = 65;
  const str = () => { const n = buf.readUInt32LE(o); o += 4; const s = buf.subarray(o, o + n).toString("utf8").replace(/\0+$/, ""); o += n; return s; };
  const name = str(), symbol = str(), uri = str();
  o += 2; // seller fee
  if (buf[o++]) { const n = buf.readUInt32LE(o); o += 4 + n * 34; } // creators: 32 + verified + share
  o += 1; // primary sale happened
  return { updateAuthority, name, symbol, uri, isMutable: buf[o] === 1 };
}
