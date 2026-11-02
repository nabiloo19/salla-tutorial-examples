// Our own session for the dashboard page: { merchant, user, expiry }, signed with SESSION_SECRET
// (HMAC), so it can't be edited to point at another store.
import crypto from "node:crypto";

// A session is "data.signature". Only a server that knows SESSION_SECRET can make the signature,
// so nobody can change the store id inside it or invent one.
const hmac = (data) => crypto.createHmac("sha256", process.env.SESSION_SECRET).update(data).digest("base64url");

export function signSession(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${hmac(data)}`;
}

export function createSession({ merchant, user }) {
  const minutes = Number(process.env.SESSION_MINUTES || 60);
  const exp = Date.now() + minutes * 60_000;
  return { session: signSession({ merchant, user, exp }), expires_at: new Date(exp).toISOString() };
}

// Returns { merchant, user, exp } for a good session, or null.
export function readSession(session) {
  const [data, signature] = String(session || "").split(".");
  if (!data || !signature) return null;
  const expected = Buffer.from(hmac(data));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  return payload.exp > Date.now() ? payload : null;
}
