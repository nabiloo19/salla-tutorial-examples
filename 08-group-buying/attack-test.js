// What an attacker tries. Run it while the server is running: npm run attack
// It sets up two test stores straight in the database, then plays an attacker who only has
// what any browser has. Checks 1 and 7 send made-up tokens to Salla's real servers.
import "dotenv/config";
import { createSession, signSession } from "./session.js";
import * as groups from "./groups.js";

const BASE = `http://localhost:${process.env.PORT || 3000}`;
const A = 1001, B = 1305146709; // B is the sample store id from the Salla docs, so Salla really checks the token
let failed = 0;

for (const store of [A, B]) {
  groups.forgetStore(store);
  groups.saveTokens(store, { access_token: "test", refresh_token: "test", expires_at: Date.now() + 864e6 });
}
const product = (id) => ({ id, name: "Test product", image: "", price: 200 });
const dealA = groups.createDeal(A, product(11), { groupSize: 3, groupPrice: 150, hours: 48 });
const dealB = groups.createDeal(B, product(22), { groupSize: 3, groupPrice: 150, hours: 48 });
const groupB = groups.startGroup(dealB, { id: 7, first_name: "Sara" });

const storeA = createSession({ merchant: A, user: 1 }).session;
const storeB = createSession({ merchant: B, user: 2 }).session;

async function call(method, path, session, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(session ? { Authorization: `Bearer ${session}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failed++;
}

console.log("Merchant side (the embedded page)");

// 1. A made-up dashboard token, with a store id added for good measure. Salla says no.
check("A made-up Salla token gets no session",
  (await call("POST", "/api/session", null, { token: "made-up-token", merchant_id: B })).status === 401);

// 2. No session at all.
check("No session: can't read the dashboard data", (await call("GET", "/api/merchant/overview")).status === 401);

// 3. Take store A's real session and change the store id inside it to store B.
const [data, signature] = storeA.split(".");
const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
const changed = Buffer.from(JSON.stringify({ ...payload, merchant: B })).toString("base64url");
check("Store A's session edited to say store B is rejected",
  (await call("GET", "/api/merchant/overview", `${changed}.${signature}`)).status === 401);

// 4. An old session that has expired.
const expired = signSession({ merchant: A, user: 1, exp: Date.now() - 1000 });
check("An expired session is rejected", (await call("GET", "/api/merchant/overview", expired)).status === 401);

// 5. Each store sees only its own deals, whatever is in the query string.
const seenByA = (await call("GET", `/api/merchant/overview?merchant_id=${B}`, storeA)).body;
check("Store A sees its own deal and not store B's",
  seenByA.deals.some((d) => d.id === dealA.id) && !seenByA.deals.some((d) => d.id === dealB.id));

// 6. Store A tries to stop store B's deal by its id.
check("Store A can't stop store B's deal", (await call("POST", `/api/merchant/deals/${dealB.id}/stop`, storeA)).status === 404);
const seenByB = (await call("GET", "/api/merchant/overview", storeB)).body;
check("Store B's deal is still live", seenByB.deals.some((d) => d.id === dealB.id));

console.log("\nCustomer side (the snippet)");

// 7. A made-up customer token. Salla's store API says no.
check("A made-up customer token can't start a group",
  (await call("POST", `/api/store/${B}/groups`, null, { token: "made-up-token", product_id: 22 })).status === 401);

// 8. Joining with a customer id in the body instead of a real token.
check("A customer_id in the body doesn't join anyone",
  (await call("POST", `/api/store/${B}/groups/${groupB.id}/join`, null, { customer_id: 8, token: "" })).status === 401);
check("Store B's group still has one member", groups.getGroup(groupB.id).members.length === 1);

// 9. Reading store B's group through store A's address, and a store that never installed the app.
check("Store B's group can't be read through store A", (await call("GET", `/api/store/${A}/groups/${groupB.id}`)).status === 404);
check("A store without the app gets nothing", (await call("GET", `/api/store/3003/products/22`)).status === 404);

groups.forgetStore(A);
groups.forgetStore(B);
console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed. Every answer came from Salla, not from the browser.");
process.exitCode = failed ? 1 : 0;
