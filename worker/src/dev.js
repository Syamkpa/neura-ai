// Local-development sign-in (no Google). Only reachable when DEV_LOGIN="true" and ENVIRONMENT is not "production".
import { randomToken, sha256Hex, uid, badRequest } from "./util.js";

export async function devSignIn(env, request, body) {
  const email = String(body.email ?? "").trim().toLowerCase();
  if (!email.includes("@")) throw badRequest("Enter an email.");
  let user = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!user) {
    const isAdmin = email === String(env.ADMIN_EMAIL ?? "").toLowerCase();
    const id = uid();
    await env.DB.prepare("INSERT INTO users (id, email, name, role, status) VALUES (?, ?, ?, ?, 'active')").bind(id, email, body.name ?? email.split("@")[0], isAdmin ? "super_admin" : "user").run();
    user = { id, status: "active" };
  }
  if (user.status !== "active") throw badRequest(`Account status is ${user.status}.`);
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token), user.id, new Date(Date.now() + 86400_000).toISOString()),
    env.DB.prepare("INSERT OR IGNORE INTO preferences (user_id) VALUES (?)").bind(user.id),
    env.DB.prepare("INSERT OR IGNORE INTO coach_profiles (user_id) VALUES (?)").bind(user.id),
  ]);
  return { token, dev: true };
}

/** Deterministic placeholder JSON so the full Coach flow can be exercised locally with MOCK_AI. Never used in production. */
export function mockJsonFor(label = "") {
  if (label.startsWith("assessment")) {
    const lv = (n) => ({ level: n, evidence: "Development mock rubric value." });
    return JSON.stringify({
      skills: { grammar: lv(6), vocabulary: lv(6), sentence_formation: lv(6), clarity: lv(7), organization: lv(5), effectiveness: lv(6), fluency: lv(6), confidence: lv(6) },
      corrections: [{ original: "I am working in this company since ten years", improved: "I have been working for this company for ten years", explanation: "Use the present perfect continuous with 'for' + a duration.", skill: "grammar" }],
      strengths: ["(mock) Clear main idea"],
      improvements: ["(mock) Use a clear structure such as PREP"],
    });
  }
  if (label.startsWith("coach.plan")) {
    const lessons = Array.from({ length: 12 }, (_, i) => ({
      week: Math.floor(i / 3) + 1,
      kind: i === 5 || i === 11 ? "revision" : "lesson",
      title: ["Clear self-introductions", "Reducing filler words", "The PREP structure", "Strategic pauses", "STAR stories", "Revision: structure and pauses", "Present perfect in conversation", "Confident openings", "Handling questions", "Persuasive closings", "Assertive I-statements", "Revision: month one"][i],
      description: "(mock lesson)",
      skills: [["clarity"], ["fluency"], ["organization"], ["pace"], ["organization"], ["fluency"], ["grammar"], ["confidence"], ["effectiveness"], ["effectiveness"], ["confidence"], ["grammar"]][i],
      objectives: ["Practise the technique in a short answer"],
      technique: "PREP",
    }));
    return JSON.stringify({ level: "intermediate", summary: "(mock plan)", dailyObjective: "Speak for two minutes using PREP.", weeklyTargets: [{ week: 1, target: "Fewer fillers" }], monthlyGoals: ["Confident meeting updates"], lessons });
  }
  if (label.startsWith("coach.followups")) return JSON.stringify({ tips: ["(mock) Pause instead of saying 'um'."], assignmentTitle: "Two-minute update", assignment: "(mock) Record a two-minute update using PREP.", challenge: "(mock) Describe your morning in 60 seconds." });
  if (label.startsWith("memory")) return JSON.stringify({ memories: [] });
  return "{}";
}
