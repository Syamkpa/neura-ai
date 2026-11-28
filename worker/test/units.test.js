import { describe, it, expect, vi } from "vitest";
import { computeMetrics, readAloudAccuracy, fillerStats, normalizeWords } from "../src/metrics.js";
import { combineScores, aggregateMetrics, paceScore } from "../src/scoring.js";
import { MarkerFilter } from "../src/sse.js";
import { rankMemories } from "../src/memory.js";
import { pick, dayKey, addDays, sqlTime } from "../src/util.js";
import { verifyGoogleIdToken } from "../src/auth.js";
import { SKILLS } from "../src/coach-data.js";
import { companionSlot, needsLiveSearch, extractJson } from "../src/ai.js";
import { speakable } from "../src/voice.js";

describe("speech metrics", () => {
  it("counts fillers, repetitions and hedges deterministically", () => {
    const m = computeMetrics({ transcript: "Um, I I think, you know, the plan is good. And", mode: "text" });
    expect(m.fillers).toEqual({ um: 1, "you know": 1 });
    expect(m.repetitionCount).toBe(1);
    expect(m.hedgeCount).toBe(1);
    expect(m.incompleteSentenceCount).toBe(1);
    expect(computeMetrics({ transcript: "Um, I I think, you know, the plan is good. And", mode: "text" })).toEqual(m);
  });
  it("computes pace and long pauses from word timings", () => {
    const words = Array.from({ length: 30 }, (_, i) => ({ text: "word", start: i * 0.45, end: i * 0.45 + 0.3, logprob: -0.05 }));
    for (let i = 15; i < 30; i++) {
      // one long pause between word 14 and word 15
      words[i].start += 2;
      words[i].end += 2;
    }
    const m = computeMetrics({ transcript: Array(30).fill("word").join(" "), mode: "voice", words });
    expect(m.longPauseCount).toBe(1);
    expect(m.wordsPerMinute).toBeGreaterThan(100);
    expect(m.meanWordConfidence).toBeGreaterThan(0.9);
  });
  it("scores read-aloud accuracy by word alignment", () => {
    expect(readAloudAccuracy("the cat sat on the mat", "the cat sat on the mat")).toBe(1);
    expect(readAloudAccuracy("the cat sat on the mat", "the cat sat on mat")).toBeCloseTo(5 / 6, 3);
  });
  it("normalises Malayalam text without dropping letters", () => {
    expect(normalizeWords("ഞാൻ ഇന്ന് സന്തോഷവാനാണ്").length).toBe(3);
    expect(fillerStats(["um", "uh", "basically"]).total).toBe(3);
  });
});

describe("scoring engine", () => {
  const rubric = Object.fromEntries(["grammar", "vocabulary", "sentence_formation", "clarity", "organization", "effectiveness", "fluency", "confidence"].map((k) => [k, { level: 7, evidence: "" }]));

  it("weights sum to 100%", () => {
    expect(SKILLS.reduce((s, k) => s + k.weight, 0)).toBeCloseTo(1, 10);
  });
  it("marks voice-only skills as not assessed for text answers and re-normalises the overall", () => {
    const ex = [{ task_key: "intro", metrics: computeMetrics({ transcript: "I lead a team of five engineers and I enjoy designing data centre solutions for hospitals and banks in Bahrain every day. Last month we finished a large storage migration on time.", mode: "text" }) }];
    const r = combineScores(aggregateMetrics(ex), rubric, 0);
    for (const k of ["fluency", "pronunciation", "pace"]) expect(r.skills[k].assessed).toBe(false);
    expect(r.assessedWeight).toBeCloseTo(0.65, 5);
    expect(r.overall).not.toBeNull();
  });
  it("never invents scores without enough evidence", () => {
    const ex = [{ task_key: "intro", metrics: computeMetrics({ transcript: "Hello there.", mode: "text" }) }];
    const r = combineScores(aggregateMetrics(ex), null, 0);
    expect(r.overall).toBeNull();
    expect(Object.values(r.skills).every((s) => !s.assessed)).toBe(true);
  });
  it("is deterministic and penalises grammar errors", () => {
    const ex = [{ task_key: "x", metrics: computeMetrics({ transcript: "word ".repeat(100), mode: "text" }) }];
    const a = combineScores(aggregateMetrics(ex), rubric, 0);
    const b = combineScores(aggregateMetrics(ex), rubric, 0);
    const c = combineScores(aggregateMetrics(ex), rubric, 5);
    expect(a).toEqual(b);
    expect(c.skills.grammar.score).toBeLessThan(a.skills.grammar.score);
  });
  it("rewards a comfortable speaking pace", () => {
    expect(paceScore(130)).toBe(100);
    expect(paceScore(80)).toBeLessThan(paceScore(110));
    expect(paceScore(null)).toBeNull();
  });
});

describe("coach control markers", () => {
  it("strips markers even when split across chunks", () => {
    const f = new MarkerFilter();
    let out = f.push("Now say it again. [");
    out += f.push("[EXERC");
    out += f.push("ISE]] ");
    out += f.flush();
    expect(out).toBe("Now say it again.  ");
    expect(f.markers).toEqual(["EXERCISE"]);
  });
});

describe("helpers", () => {
  it("ranks relevant memories and keeps recent ones", () => {
    const items = [{ content: "Prefers explanations in Malayalam" }, { content: "Works in pre-sales at an IT company" }, { content: "Has a daughter studying physics" }, { content: "Likes tea" }];
    const r = rankMemories("help me with a physics question", items, 4);
    expect(r[0]).toContain("physics");
  });
  it("validates request fields", () => {
    expect(() => pick({}, { email: ["string", { required: true }] })).toThrow();
    expect(pick({ n: "5" }, { n: ["number", { min: 1 }] }).n).toBe(5);
  });
  it("computes local days in Bahrain time", () => {
    expect(dayKey({ TZ_OFFSET_MINUTES: "180" }, new Date("2026-11-28T22:30:00Z"))).toBe("2026-11-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(sqlTime("2026-11-28 10:00:00")).toBe(Date.parse("2026-11-28T10:00:00Z"));
  });
  it("routes complex questions to the deeper slot and detects live-search needs", () => {
    expect(companionSlot("hi")).toBe("companion");
    expect(companionSlot("Can you explain step by step why inflation rises when interest rates fall?")).toBe("companionDeep");
    expect(needsLiveSearch("What's the latest news in Bahrain today?")).toBe(true);
    expect(needsLiveSearch("Why is the sky blue?")).toBe(false);
  });
  it("extracts JSON from fenced model output", () => {
    expect(extractJson('Sure:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
  it("cleans text before speaking", () => {
    expect(speakable("**Hello** [1] see https://x.y/z now")).toBe("Hello see now");
  });
});

describe("Google ID token verification", () => {
  async function makeToken(payload, kid = "k1") {
    const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid, alg: "RS256", use: "sig" };
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const head = enc({ alg: "RS256", kid, typ: "JWT" });
    const body = enc(payload);
    const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${head}.${body}`))).toString("base64url");
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] })));
    return { token: `${head}.${body}.${sig}`, fetchImpl };
  }
  const base = () => ({ iss: "https://accounts.google.com", aud: "client-1", exp: Math.floor(Date.now() / 1000) + 600, email: "SK@Gmail.com", email_verified: true, name: "SK" });

  it("accepts a valid token and lower-cases the email", async () => {
    const { token, fetchImpl } = await makeToken(base(), "a1");
    const r = await verifyGoogleIdToken(token, "client-1", { fetchImpl });
    expect(r.email).toBe("sk@gmail.com");
  });
  it("rejects the wrong audience, expired tokens and tampering", async () => {
    let t = await makeToken(base(), "a2");
    await expect(verifyGoogleIdToken(t.token, "other-client", { fetchImpl: t.fetchImpl })).rejects.toThrow();
    t = await makeToken({ ...base(), exp: Math.floor(Date.now() / 1000) - 3600 }, "a3");
    await expect(verifyGoogleIdToken(t.token, "client-1", { fetchImpl: t.fetchImpl })).rejects.toThrow();
    t = await makeToken(base(), "a4");
    const [hh, , ss] = t.token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...base(), email: "attacker@x.com" })).toString("base64url");
    await expect(verifyGoogleIdToken(`${hh}.${forged}.${ss}`, "client-1", { fetchImpl: t.fetchImpl })).rejects.toThrow();
  });
});
