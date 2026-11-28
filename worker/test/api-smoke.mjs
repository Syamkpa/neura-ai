// End-to-end API smoke test against a local Worker started with:  npx wrangler dev   (.dev.vars: DEV_LOGIN=true, MOCK_AI=true)
// Run:  node test/api-smoke.mjs
const BASE = process.env.API ?? "http://localhost:8787";
const ORIGIN = process.env.ORIGIN ?? "http://localhost:8080";
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};
async function call(path, { token, body, method, origin = ORIGIN } = {}) {
  const res = await fetch(BASE + path, {
    method: method ?? (body !== undefined ? "POST" : "GET"),
    headers: { origin, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (text.startsWith("event:")) {
    let reply = "";
    let done = null;
    let error = null;
    for (const block of text.split("\n\n")) {
      const [ev, data] = block.split("\n");
      if (!data) continue;
      const d = JSON.parse(data.slice(6));
      if (ev === "event: delta") reply += d.text;
      if (ev === "event: done") done = d;
      if (ev === "event: error") error = d;
    }
    return { status: res.status, reply, done, error };
  }
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
const login = async (email) => (await call("/api/auth/dev", { body: { email, name: email.split("@")[0] } })).data.token;

const admin = await login("sk@example.com"); // matches ADMIN_EMAIL in .dev.vars
const alice = await login(`alice${Date.now()}@example.com`);
const bob = await login(`bob${Date.now()}@example.com`);

// Security
ok((await call("/api/me")).status === 401, "requests without a session are rejected");
ok((await call("/api/me", { token: alice, origin: "https://evil.example" })).status === 403, "browsers from other origins are blocked (CORS)");
ok((await call("/api/admin/users", { token: alice })).status === 403, "regular users can't open administration");

// Companion + isolation
const chat = await call("/api/companion/chat", { token: alice, body: { message: "Hello Neura", mode: "text" } });
ok(chat.reply.length > 0 && chat.done?.conversationId, "companion streams a reply and creates a conversation");
const convId = chat.done.conversationId;
ok((await call(`/api/companion/conversations/${convId}`, { token: alice })).status === 200, "owner can read their conversation");
ok((await call(`/api/companion/conversations/${convId}`, { token: bob })).status === 404, "another user cannot read it (data isolation)");

// Memory separation
await call("/api/memory/companion", { token: alice, body: { content: "Alice likes astronomy" } });
const coachMem = await call("/api/memory/coach", { token: alice });
ok(!coachMem.data.some((m) => m.content.includes("astronomy")), "companion memories never appear in coach memory");

// Coach initial assessment → plan → lesson → report
const s = (await call("/api/coach/sessions", { token: alice, body: { kind: "initial" } })).data;
await call(`/api/coach/sessions/${s.id}/turn`, { token: alice, body: { message: "" } });
for (const a of ["Speak confidently in meetings", "I'm an engineer", "A few presentations", "Malayalam"]) await call(`/api/coach/sessions/${s.id}/turn`, { token: alice, body: { message: a } });
const long = "Hello, my name is Alice and I have been working as a network engineer for six years. I design secure networks for hospitals and I am proud of a migration project we finished last year on time.";
let last;
for (let i = 0; i < 4; i++) last = await call(`/api/coach/sessions/${s.id}/turn`, { token: alice, body: { message: long, mode: "text" } });
ok(last.done?.completed && last.done.report?.overallScore != null, "initial assessment produces a baseline score");
ok(["fluency", "pronunciation", "pace"].every((k) => last.done.report.notAssessed.includes(k)), "voice-only skills are 'not assessed' for typed answers");
const st = (await call("/api/coach/state", { token: alice })).data;
ok(st.lessons.length >= 4 && !st.needsInitialAssessment, "a personalised learning plan was created");
ok((await call(`/api/coach/reports/${s.id}`, { token: bob })).status === 404, "another user cannot read the report");

// Suspension takes effect immediately
const users = (await call("/api/admin/users", { token: admin })).data;
const aliceRow = users.find((u) => u.email.startsWith("alice"));
ok((await call(`/api/admin/users/${aliceRow.id}`, { token: admin, method: "PATCH", body: { status: "suspended" } })).status === 200, "admin suspends a user");
ok((await call("/api/me", { token: alice })).status === 401, "suspended user's existing session stops working immediately");

// Limits
await call(`/api/admin/users/${users.find((u) => u.email.startsWith("bob")).id}`, { token: admin, method: "PATCH", body: { limitMessages: 0 } });
const blocked = await call("/api/companion/chat", { token: bob, body: { message: "hi" } });
ok(blocked.status === 402 || blocked.error?.code === "usage_limit", "daily message limit is enforced server-side");

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
