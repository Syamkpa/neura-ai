// Neura AI Communication Coach: initial assessment, personalised plan, staged lessons, role-plays,
// scoring, reports, assignments, streaks and achievements.
import { routeStream, routeJson } from "./ai.js";
import { activePrompt, stageInfo, STAGE_FLOWS, VOICE_STYLE, LANGUAGE_NAMES } from "./prompts.js";
import { standardBenchmarkTasks, INTAKE_QUESTIONS, STANDARD_BENCHMARK, SCENARIOS, SKILLS } from "./coach-data.js";
import { computeMetrics } from "./metrics.js";
import { assessExercises } from "./scoring.js";
import { relevantMemories, memoryBlock, extractMemories } from "./memory.js";
import { enforceLimits } from "./usage.js";
import { getPrefs } from "./prefs.js";
import { MarkerFilter } from "./sse.js";
import { logError } from "./auth.js";
import { uid, notFound, badRequest, parseJson, clip, dayKey, addDays, sqlTime, HttpError } from "./util.js";

const SKILL_LABEL = Object.fromEntries(SKILLS.map((s) => [s.key, s.label]));

/* ───────────── profile & state ───────────── */

export async function getProfile(env, userId) {
  await env.DB.prepare("INSERT OR IGNORE INTO coach_profiles (user_id) VALUES (?)").bind(userId).run();
  const p = await env.DB.prepare("SELECT * FROM coach_profiles WHERE user_id = ?").bind(userId).first();
  return { ...p, intake: parseJson(p.intake, {}), goals: parseJson(p.goals, []), plan: parseJson(p.plan, {}) };
}

function parseAssessment(a) {
  if (!a) return null;
  return { ...a, skills: parseJson(a.skills, {}), corrections: parseJson(a.corrections, []), strengths: parseJson(a.strengths, []), improvements: parseJson(a.improvements, []) };
}

async function lessonsFor(env, userId, planVersion) {
  const { results } = await env.DB.prepare("SELECT * FROM lessons WHERE user_id = ? AND plan_version = ? ORDER BY order_index").bind(userId, planVersion).all();
  return results.map((l) => ({ ...l, skills: parseJson(l.skills, []), objectives: parseJson(l.objectives, []) }));
}

export async function coachState(env, user) {
  const profile = await getProfile(env, user.id);
  const lessons = await lessonsFor(env, user.id, profile.plan_version);
  const active = await env.DB.prepare("SELECT * FROM coach_sessions WHERE user_id = ? AND status IN ('active','paused') ORDER BY last_activity_at DESC LIMIT 1").bind(user.id).first();
  const lastDone = await env.DB.prepare("SELECT s.id, s.title, s.kind, s.ended_at, r.report FROM coach_sessions s LEFT JOIN reports r ON r.session_id = s.id WHERE s.user_id = ? AND s.status = 'completed' ORDER BY s.ended_at DESC LIMIT 1").bind(user.id).first();
  const latest = parseAssessment(await env.DB.prepare("SELECT * FROM assessments WHERE user_id = ? AND overall IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(user.id).first());
  const baseline = profile.baseline_assessment_id ? parseAssessment(await env.DB.prepare("SELECT * FROM assessments WHERE id = ? AND user_id = ?").bind(profile.baseline_assessment_id, user.id).first()) : null;
  const assignment = await env.DB.prepare("SELECT * FROM assignments WHERE user_id = ? ORDER BY day DESC LIMIT 1").bind(user.id).first();
  const today = dayKey(env);
  const streakAlive = profile.last_practice_day && (profile.last_practice_day === today || profile.last_practice_day === addDays(today, -1));
  return {
    profile: {
      level: profile.level,
      goals: profile.goals,
      explanationLanguage: profile.explanation_language,
      plan: profile.plan,
      streak: streakAlive ? profile.streak : 0,
      longestStreak: profile.longest_streak,
      totalSessions: profile.total_sessions,
      totalMinutes: Math.round(profile.total_seconds / 60),
      speakingMinutes: Math.round(profile.speaking_seconds / 60),
    },
    needsInitialAssessment: !profile.baseline_assessment_id,
    lessons,
    nextLesson: lessons.find((l) => l.status !== "completed") ?? null,
    activeSession: active ? { id: active.id, title: active.title, kind: active.kind, stage: active.stage, status: active.status } : null,
    lastSession: lastDone ? { id: lastDone.id, title: lastDone.title, kind: lastDone.kind, endedAt: lastDone.ended_at, report: parseJson(lastDone.report, null) } : null,
    latestScore: latest?.overall ?? null,
    baselineScore: baseline?.overall ?? null,
    assignment: assignment ? { ...assignment, tips: parseJson(assignment.tips, []) } : null,
    scenarios: SCENARIOS.map(({ key, title, goal }) => ({ key, title, goal })),
    skills: SKILLS.map(({ key, label }) => ({ key, label })),
  };
}

/* ───────────── sessions ───────────── */

const KINDS = ["initial", "lesson", "revision", "practice", "roleplay", "challenge", "assessment"];

export async function startSession(env, user, body) {
  const kind = String(body.kind ?? "");
  if (!KINDS.includes(kind)) throw badRequest("Unknown session type.");
  await enforceLimits(env, user, "coach_session");
  const prefs = await getPrefs(env, user.id);
  const profile = await getProfile(env, user.id);
  if (kind !== "initial" && !profile.baseline_assessment_id) throw badRequest("Please complete your first communication assessment before other sessions.");
  // Close any other open session so progress isn't split.
  await env.DB.prepare("UPDATE coach_sessions SET status = 'abandoned', ended_at = datetime('now') WHERE user_id = ? AND status IN ('active','paused') AND kind IN ('initial','assessment') AND ? IN ('initial','assessment')").bind(user.id, kind).run();
  await env.DB.prepare("UPDATE coach_sessions SET status = 'paused' WHERE user_id = ? AND status = 'active'").bind(user.id).run();

  let title = "";
  let lessonId = null;
  let focus = null;
  let stage = "";
  let benchmark = null;
  if (kind === "initial") {
    title = "First communication assessment";
    stage = "intake";
    benchmark = STANDARD_BENCHMARK;
  } else if (kind === "assessment") {
    title = "Progress assessment";
    stage = "tasks";
    benchmark = STANDARD_BENCHMARK;
  } else if (kind === "lesson" || kind === "revision") {
    const lesson = body.lessonId
      ? await env.DB.prepare("SELECT * FROM lessons WHERE id = ? AND user_id = ?").bind(body.lessonId, user.id).first()
      : await env.DB.prepare("SELECT * FROM lessons WHERE user_id = ? AND plan_version = ? AND status != 'completed' ORDER BY order_index LIMIT 1").bind(user.id, profile.plan_version).first();
    if (!lesson) throw badRequest("There's no lesson to start. Refresh your plan from the Coach page.");
    lessonId = lesson.id;
    title = kind === "revision" ? `Revision: ${lesson.title}` : lesson.title;
    stage = STAGE_FLOWS[kind][0];
    await env.DB.prepare("UPDATE lessons SET status = CASE WHEN status = 'completed' THEN status ELSE 'in_progress' END WHERE id = ?").bind(lesson.id).run();
  } else if (kind === "practice") {
    focus = SKILL_LABEL[body.skill] ? body.skill : "fluency";
    title = `Skill practice: ${SKILL_LABEL[focus]}`;
    stage = STAGE_FLOWS.practice[0];
  } else if (kind === "roleplay") {
    const sc = SCENARIOS.find((s) => s.key === body.scenario) ?? SCENARIOS[0];
    focus = sc.key;
    title = `Role-play: ${sc.title}`;
    stage = STAGE_FLOWS.roleplay[0];
    benchmark = `roleplay:${sc.key}`;
  } else if (kind === "challenge") {
    title = "Daily speaking challenge";
    stage = STAGE_FLOWS.challenge[0];
    benchmark = "challenge";
  }
  const id = uid();
  await env.DB.prepare("INSERT INTO coach_sessions (id, user_id, lesson_id, kind, title, focus, stage, target_minutes, benchmark_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, user.id, lessonId, kind, title, focus, stage, Number(body.minutes) || prefs.sessionMinutes, benchmark)
    .run();
  return { id, kind, title, stage };
}

async function loadSession(env, userId, id) {
  const s = await env.DB.prepare("SELECT * FROM coach_sessions WHERE id = ? AND user_id = ?").bind(id, userId).first();
  if (!s) throw notFound("Session not found.");
  return { ...s, pending_exercise: parseJson(s.pending_exercise, null) };
}

export async function getSession(env, user, id) {
  const s = await loadSession(env, user.id, id);
  const { results } = await env.DB.prepare("SELECT role, content, stage, mode, created_at FROM coach_messages WHERE session_id = ? ORDER BY created_at, rowid").bind(id).all();
  const lesson = s.lesson_id ? await env.DB.prepare("SELECT title, description, objectives, technique, skills FROM lessons WHERE id = ?").bind(s.lesson_id).first() : null;
  const report = await env.DB.prepare("SELECT report FROM reports WHERE session_id = ?").bind(id).first();
  const flow = flowFor(s.kind);
  return {
    id: s.id,
    kind: s.kind,
    title: s.title,
    stage: s.stage,
    stageTitle: stageInfo(s.stage).title ?? s.stage,
    flow: flow.map((k) => ({ key: k, title: stageInfo(k).title ?? k })),
    status: s.status,
    targetMinutes: s.target_minutes,
    activeSeconds: s.active_seconds,
    awaitingExercise: !!s.pending_exercise,
    exercise: s.pending_exercise,
    lesson: lesson ? { ...lesson, objectives: parseJson(lesson.objectives, []), skills: parseJson(lesson.skills, []) } : null,
    messages: results,
    report: parseJson(report?.report, null),
  };
}

function flowFor(kind) {
  if (kind === "initial") return ["intake", "tasks", "results"];
  if (kind === "assessment") return ["tasks", "results"];
  return STAGE_FLOWS[kind] ?? STAGE_FLOWS.lesson;
}

async function touch(env, s, speakingMs) {
  const idle = Math.min(120, Math.max(0, (Date.now() - sqlTime(s.last_activity_at)) / 1000));
  await env.DB.prepare("UPDATE coach_sessions SET last_activity_at = datetime('now'), status = 'active', active_seconds = active_seconds + ?, speaking_seconds = speaking_seconds + ? WHERE id = ?")
    .bind(Math.round(idle), Math.round((speakingMs ?? 0) / 1000), s.id)
    .run();
}

async function saveMessage(env, s, userId, role, content, mode, clientId = null) {
  await env.DB.prepare("INSERT OR IGNORE INTO coach_messages (id, session_id, user_id, role, content, stage, mode, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(uid(), s.id, userId, role, content, s.stage, mode, clientId)
    .run();
}

async function saveExercise(env, s, userId, ex, transcript, mode, speech) {
  const metrics = computeMetrics({
    transcript,
    mode,
    words: speech?.words,
    durationMs: speech?.durationMs ?? null,
    referenceText: ex.referenceText ?? null,
    language: speech?.language ?? null,
  });
  await env.DB.prepare("INSERT INTO exercises (id, session_id, user_id, stage, task_key, prompt, reference_text, transcript, mode, metrics) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(uid(), s.id, userId, s.stage, ex.taskKey ?? null, clip(ex.prompt ?? "", 1500), ex.referenceText ?? null, transcript, mode, JSON.stringify(metrics))
    .run();
  return metrics;
}

async function streamText(send, text) {
  for (const piece of text.match(/[^.!?\n]+[.!?\n]*\s*/g) ?? [text]) await send("delta", { text: piece });
}

/**
 * One coaching turn. Records the learner's answer (as a scored exercise when one was requested),
 * then streams the coach's next message. Scripted assessments use fixed task wording (no AI cost).
 */
export async function coachTurn(env, ctx, user, sessionId, body, send) {
  const s = await loadSession(env, user.id, sessionId);
  if (s.status === "completed") throw badRequest("This session is already complete.");
  const prefs = await getPrefs(env, user.id);
  const mode = body.mode === "voice" ? "voice" : "text";
  const message = clip(String(body.message ?? "").trim(), 8000);
  const speech = body.speech && typeof body.speech === "object" ? { words: Array.isArray(body.speech.words) ? body.speech.words.slice(0, 3000) : [], durationMs: Number(body.speech.durationMs) || null, language: body.speech.language ?? null } : null;
  await touch(env, s, speech?.durationMs);

  if (message) {
    if (body.clientId) {
      const dup = await env.DB.prepare("SELECT id FROM coach_messages WHERE session_id = ? AND client_id = ?").bind(s.id, body.clientId).first();
      if (dup) throw badRequest("This message was already sent.");
    }
    await saveMessage(env, s, user.id, "user", message, mode, body.clientId);
  }

  if (s.kind === "initial" || s.kind === "assessment") return scriptedTurn(env, ctx, user, s, prefs, message, mode, speech, send);

  await enforceLimits(env, user, "llm");
  let metrics = null;
  if (message && s.pending_exercise) {
    metrics = await saveExercise(env, s, user.id, s.pending_exercise, message, mode, speech);
    await env.DB.prepare("UPDATE coach_sessions SET pending_exercise = NULL WHERE id = ?").bind(s.id).run();
  }

  // Entering feedback: make sure the session's performance is scored first so feedback matches the report.
  let assessment = null;
  if (s.stage === "feedback") assessment = await ensureSessionAssessment(env, user, s);

  const system = await coachSystemPrompt(env, user, s, prefs, mode, assessment);
  const { results } = await env.DB.prepare("SELECT role, content FROM coach_messages WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 16").bind(s.id).all();
  const messages = [];
  for (const m of results.reverse()) {
    if (messages.length && messages[messages.length - 1].role === m.role) messages[messages.length - 1].content += `\n\n${m.content}`;
    else messages.push({ role: m.role, content: m.content });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  const note = metrics && mode === "voice"
    ? `\n\n(Measured for that answer: ${metrics.wordsPerMinute ?? "?"} words/min, ${metrics.fillerCount} filler words, ${metrics.longPauseCount ?? 0} long pauses.)`
    : "";
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    messages.push({ role: "user", content: message ? `${message}${note}` : `(The learner is ready. Begin the "${stageInfo(s.stage).title}" stage now.)` });
  } else if (note) messages[messages.length - 1].content += note;

  await send("meta", { stage: s.stage, stageTitle: stageInfo(s.stage).title, assessment: assessment ? summarizeAssessment(assessment) : null });
  const filter = new MarkerFilter();
  let reply = "";
  for await (const evt of routeStream(env, {
    slot: "coach",
    userId: user.id,
    context: "coach",
    label: `coach.${s.kind}.${s.stage}`,
    request: { system, messages, maxTokens: mode === "voice" ? 650 : 1400, effort: "low" },
  })) {
    if (evt.type !== "text") continue;
    const clean = filter.push(evt.text);
    if (clean) {
      reply += clean;
      await send("delta", { text: clean });
    }
  }
  const tail = filter.flush();
  if (tail) {
    reply += tail;
    await send("delta", { text: tail });
  }
  reply = reply.trim();
  if (reply) await saveMessage(env, s, user.id, "assistant", reply, mode);

  const markers = filter.markers;
  let advanced = null;
  let awaitingExercise = false;
  if (markers.some((m) => m.startsWith("EXERCISE")) || ["practise", "apply", "assess", "roleplay"].includes(s.stage)) {
    // In practice-type stages every learner reply is an exercise attempt.
    awaitingExercise = true;
    await env.DB.prepare("UPDATE coach_sessions SET pending_exercise = ? WHERE id = ?").bind(JSON.stringify({ prompt: clip(reply, 1200), taskKey: s.stage }), s.id).run();
  }
  if (markers.includes("END")) advanced = await advanceStage(env, ctx, user, s.id, { toEnd: true });
  else if (markers.includes("NEXT")) advanced = await advanceStage(env, ctx, user, s.id);
  await send("done", {
    stage: advanced?.stage ?? s.stage,
    advanced: !!advanced,
    readyToComplete: advanced?.readyToComplete ?? false,
    awaitingExercise: awaitingExercise && !advanced,
    lastMetrics: metrics ? { wordsPerMinute: metrics.wordsPerMinute, fillerCount: metrics.fillerCount, longPauseCount: metrics.longPauseCount, wordCount: metrics.wordCount } : null,
  });
}

async function coachSystemPrompt(env, user, s, prefs, mode, assessment) {
  const base = await activePrompt(env, "coach");
  const profile = await getProfile(env, user.id);
  const latest = parseAssessment(await env.DB.prepare("SELECT * FROM assessments WHERE user_id = ? AND overall IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(user.id).first());
  const prev = await env.DB.prepare("SELECT summary, title FROM coach_sessions WHERE user_id = ? AND status = 'completed' AND summary != '' ORDER BY ended_at DESC LIMIT 1").bind(user.id).first();
  const memories = await relevantMemories(env, user.id, "coach", `${s.title} ${profile.goals.join(" ")}`, prefs.coachMemory);
  const lesson = s.lesson_id ? await env.DB.prepare("SELECT * FROM lessons WHERE id = ?").bind(s.lesson_id).first() : null;
  const flow = flowFor(s.kind);
  const stage = stageInfo(s.stage);
  const weak = latest
    ? Object.entries(latest.skills).filter(([, v]) => v.assessed).sort((a, b) => a[1].score - b[1].score).slice(0, 3).map(([k, v]) => `${SKILL_LABEL[k]} ${v.score}`)
    : [];
  const lang = profile.explanation_language && profile.explanation_language !== "en" ? LANGUAGE_NAMES[profile.explanation_language] : null;

  let task = "";
  if (lesson) task = `LESSON: "${lesson.title}" — ${lesson.description}\nObjectives: ${parseJson(lesson.objectives, []).join("; ")}\nTechnique to teach: ${lesson.technique ?? "as appropriate"}\nSkills: ${parseJson(lesson.skills, []).map((k) => SKILL_LABEL[k] ?? k).join(", ")}`;
  else if (s.kind === "practice") task = `SKILL PRACTICE focused on ${SKILL_LABEL[s.focus]}. Use short, targeted drills for this skill.`;
  else if (s.kind === "roleplay") {
    const sc = SCENARIOS.find((x) => x.key === s.focus) ?? SCENARIOS[0];
    task = `ROLE-PLAY: ${sc.title}. You play ${sc.aiRole}. Learner's goal: ${sc.goal}`;
  } else if (s.kind === "challenge") task = "DAILY SPEAKING CHALLENGE: give one engaging 60-second speaking challenge suited to the learner's level and goals, listen, then give brief feedback.";

  const assessmentText = assessment
    ? `\nSCORED RESULT FOR THIS SESSION (use these exact numbers; don't invent others): overall ${assessment.overall ?? "not enough evidence"}${assessment.overall != null ? "/100" : ""}; ${Object.entries(assessment.skills).map(([k, v]) => `${SKILL_LABEL[k]} ${v.assessed ? v.score : "not assessed"}`).join(", ")}.\nStrengths: ${assessment.strengths.join("; ")}\nNext improvements: ${assessment.improvements.join("; ")}\nCorrections to mention (pick the 2 most useful): ${assessment.corrections.slice(0, 4).map((c) => `"${c.original}" → "${c.improved}" (${c.explanation})`).join(" | ")}`
    : "";

  return [
    base.content,
    `LEARNER
Name: ${(user.name || "").split(" ")[0] || "the learner"}. Level: ${profile.level}. Goals: ${profile.goals.join("; ") || "not stated"}.
${lang ? `Explanation language: when the learner is confused, explain the point briefly in ${lang}, keeping English examples in English.` : ""}
Weakest skills recently: ${weak.join(", ") || "not assessed yet"}.
Previous session: ${prev ? `${prev.title} — ${prev.summary}` : "none yet"}.
Correction style: ${prefs.correctionMode === "immediate" ? "correct important mistakes immediately after each answer" : "let the learner finish exercises; collect corrections for the Correct stage"}.
Session length target: about ${s.target_minutes} minutes in total.`,
    memoryBlock(memories),
    task,
    `SESSION STAGES: ${flow.map((k) => stageInfo(k).title).join(" → ")}
CURRENT STAGE: ${stage.title}. Purpose: ${stage.goal}${assessmentText}

CONTROL MARKERS (never mention them; they are hidden from the learner):
- When you give the learner a speaking task to answer, end your message with [[EXERCISE]].
- When the current stage's purpose is fully met, end your message with [[NEXT]] (only after the learner has had their turn where needed).
- In the final stage, after closing the session, end with [[END]].
Stay within the current stage. Keep each message focused; ask for one thing at a time.`,
    mode === "voice" ? VOICE_STYLE : "Text mode: you may use short lists and bold for key phrases.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function advanceStage(env, ctx, user, sessionId, { toEnd = false } = {}) {
  const s = await loadSession(env, user.id, sessionId);
  const flow = flowFor(s.kind);
  const i = flow.indexOf(s.stage);
  if (toEnd || i === flow.length - 1) return { stage: s.stage, readyToComplete: true };
  const next = flow[i + 1];
  await env.DB.prepare("UPDATE coach_sessions SET stage = ?, pending_exercise = NULL WHERE id = ?").bind(next, s.id).run();
  // Scoring runs at the start of the feedback turn (see coachTurn) so feedback always matches the report.
  void ctx;
  return { stage: next, readyToComplete: false };
}

/* ───────────── scripted assessments (initial & progress) ───────────── */

function detectLanguage(text) {
  const t = text.toLowerCase();
  if (/malayalam|മലയാളം/.test(t)) return "ml";
  if (/hindi|हिन्दी|हिंदी/.test(t)) return "hi";
  if (/tamil|தமிழ்/.test(t)) return "ta";
  if (/arabic|عربي|العربية/.test(t)) return "ar";
  return "en";
}

async function scriptedTurn(env, ctx, user, s, prefs, message, mode, speech, send) {
  const profile = await getProfile(env, user.id);
  const tasks = standardBenchmarkTasks(profile.assessment_round);
  let step = s.step;
  const intakeCount = s.kind === "initial" ? INTAKE_QUESTIONS.length : 0;
  const firstName = (user.name || "").split(" ")[0] || "there";

  // Record the answer to the current step.
  if (message) {
    if (step < intakeCount) {
      const q = INTAKE_QUESTIONS[step];
      const intake = { ...profile.intake, [q.key]: clip(message, 1500) };
      const updates = { intake: JSON.stringify(intake) };
      if (q.key === "goals") updates.goals = JSON.stringify([clip(message, 300)]);
      if (q.key === "language") updates.explanation_language = detectLanguage(message);
      await env.DB.prepare(`UPDATE coach_profiles SET ${Object.keys(updates).map((k) => `${k} = ?`).join(", ")}, updated_at = datetime('now') WHERE user_id = ?`)
        .bind(...Object.values(updates), user.id)
        .run();
      step++;
    } else if (s.pending_exercise) {
      await saveExercise(env, s, user.id, s.pending_exercise, message, mode, speech);
      step++;
    }
  }

  let text = "";
  let pending = null;
  let finished = false;
  if (step === 0 && !message) {
    text = s.kind === "initial"
      ? `Hello ${firstName}, welcome to your Communication Coach. First I'd like to get to know your goals, and then I'll ask you to do four short speaking tasks so we can measure where you're starting from. There are no wrong answers. ${INTAKE_QUESTIONS[0].question}`
      : `Welcome back, ${firstName}. This is a progress assessment with the same kind of tasks as your first one, so we can measure your improvement fairly. Answer naturally, and use voice if you can, so fluency and pronunciation are measured too. Here's the first task. ${tasks[0].prompt}`;
    if (s.kind === "assessment") pending = { prompt: tasks[0].prompt, taskKey: tasks[0].key, referenceText: tasks[0].referenceText ?? null };
  } else if (step < intakeCount) {
    text = `Thank you. ${INTAKE_QUESTIONS[step].question}`;
  } else if (step - intakeCount < tasks.length) {
    const t = tasks[step - intakeCount];
    const intro = step === intakeCount && s.kind === "initial"
      ? "Thank you, that helps me plan your training. Now for the speaking tasks. If you can, please use the microphone so I can measure fluency, pace and pronunciation. Task one. "
      : `Thank you. Task ${step - intakeCount + 1}. `;
    text = intro + t.prompt;
    pending = { prompt: t.prompt, taskKey: t.key, referenceText: t.referenceText ?? null };
  } else {
    finished = true;
  }

  await env.DB.prepare("UPDATE coach_sessions SET step = ?, pending_exercise = ?, stage = ? WHERE id = ?")
    .bind(step, pending ? JSON.stringify(pending) : null, finished ? "results" : step < intakeCount ? "intake" : "tasks", s.id)
    .run();

  if (!finished) {
    await send("meta", { stage: step < intakeCount ? "intake" : "tasks", stageTitle: step < intakeCount ? "Getting to know you" : "Speaking tasks", progress: { step, total: intakeCount + tasks.length } });
    await streamText(send, text);
    await saveMessage(env, { ...s, stage: step < intakeCount ? "intake" : "tasks" }, user.id, "assistant", text, mode);
    await send("done", { stage: step < intakeCount ? "intake" : "tasks", awaitingExercise: !!pending, readyToComplete: false });
    return;
  }

  await send("meta", { stage: "results", stageTitle: "Results", progress: { step, total: intakeCount + tasks.length }, working: "Scoring your answers and preparing your plan…" });
  const result = await completeSession(env, ctx, user, s.id);
  const r = result.report;
  const scoreText = r.overallScore == null ? "I didn't get enough speech to give a reliable overall score yet" : `your overall communication score is ${Math.round(r.overallScore)} out of 100`;
  const strengths = r.achievements.slice(0, 2).join(" ") || "";
  const next = r.improvementAreas[0] ? `The first thing we'll work on is: ${r.improvementAreas[0]}` : "";
  const notAssessed = r.notAssessed.length ? ` ${r.notAssessed.map((k) => SKILL_LABEL[k]).join(", ")} couldn't be measured this time, so they're marked as not assessed rather than guessed.` : "";
  const summary = s.kind === "initial"
    ? `All done, ${firstName}. Based on these tasks, ${scoreText}. This is your starting point, and we'll measure progress against it.${notAssessed} ${strengths} ${next}. I've created your personal learning plan; you'll find it on the Coach page.`
    : `Thank you, ${firstName}. ${scoreText.charAt(0).toUpperCase() + scoreText.slice(1)}${r.change != null ? `, which is ${r.change >= 0 ? "up" : "down"} ${Math.abs(Math.round(r.change))} points from your previous comparable assessment` : ""}.${notAssessed} ${r.change != null && r.change < 0 ? "Scores move up and down from day to day; one result doesn't undo your progress. " : ""}${next}.`;
  await streamText(send, summary.replace(/\s+/g, " ").trim());
  await saveMessage(env, { ...s, stage: "results" }, user.id, "assistant", summary, mode);
  await send("done", { stage: "results", completed: true, report: r });
}

/* ───────────── scoring, reports, completion ───────────── */

async function sessionExercises(env, sessionId) {
  const { results } = await env.DB.prepare("SELECT * FROM exercises WHERE session_id = ? ORDER BY created_at").bind(sessionId).all();
  return results.map((e) => ({ ...e, metrics: parseJson(e.metrics, {}) }));
}

async function ensureSessionAssessment(env, user, s) {
  const existing = parseAssessment(await env.DB.prepare("SELECT * FROM assessments WHERE session_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1").bind(s.id, user.id).first());
  if (existing) return existing;
  let exercises = await sessionExercises(env, s.id);
  if (!exercises.length) return null;
  // Prefer the dedicated assessment stage when present (comparable benchmark), otherwise all practice answers.
  const assessed = exercises.filter((e) => e.stage === "assess");
  if (assessed.length && s.kind !== "roleplay") exercises = assessed;
  const kind = s.kind === "initial" ? "initial" : s.kind === "assessment" ? "benchmark" : "session";
  const result = await assessExercises(env, user, exercises, { purpose: kind });
  const id = uid();
  await env.DB.prepare(
    "INSERT INTO assessments (id, user_id, session_id, kind, benchmark_key, overall, assessed_weight, skills, corrections, strengths, improvements, weights_version, model, day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, user.id, s.id, kind, s.benchmark_key ?? `session:${s.kind}`, result.overall, result.assessedWeight, JSON.stringify(result.skills), JSON.stringify(result.corrections), JSON.stringify(result.strengths), JSON.stringify(result.improvements), result.weightsVersion, result.model, dayKey(env))
    .run();
  return { id, ...result };
}

function summarizeAssessment(a) {
  return { overall: a.overall, skills: Object.fromEntries(Object.entries(a.skills).map(([k, v]) => [k, v.assessed ? v.score : null])) };
}

async function previousComparable(env, userId, a, sessionId) {
  if (!a) return null;
  const prev = await env.DB.prepare(
    "SELECT a.overall, a.created_at, a.session_id FROM assessments a WHERE a.user_id = ? AND a.overall IS NOT NULL AND a.benchmark_key = ? AND (a.session_id IS NULL OR a.session_id != ?) ORDER BY a.created_at DESC LIMIT 1",
  )
    .bind(userId, a.benchmark_key ?? "", sessionId)
    .first();
  return prev ? { score: prev.overall, date: prev.created_at, sessionId: prev.session_id } : null;
}

async function generatePlan(env, user, profile, assessment) {
  const weakest = Object.entries(assessment?.skills ?? {}).filter(([, v]) => v.assessed).sort((a, b) => a[1].score - b[1].score).map(([k, v]) => `${k} (${v.score})`);
  const notAssessed = Object.entries(assessment?.skills ?? {}).filter(([, v]) => !v.assessed).map(([k]) => k);
  const { data, model } = await routeJson(
    env,
    {
      slot: "coach",
      userId: user.id,
      context: "coach",
      label: "coach.plan",
      request: {
        maxTokens: 3000,
        effort: "medium",
        system: "You design personalised, realistic communication training programmes. Teach before testing, build skills progressively, include revision, and keep lessons achievable in one session. Output only JSON.",
        messages: [
          {
            role: "user",
            content: `Learner goals: ${profile.goals.join("; ") || "general communication"}\nWork/study context: ${profile.intake.context ?? ""}\nPublic speaking experience: ${profile.intake.experience ?? ""}\nOverall score: ${assessment?.overall ?? "n/a"}\nSkills weakest first: ${weakest.join(", ") || "unknown"}\nNot yet measurable: ${notAssessed.join(", ") || "none"}\nImprovement notes: ${(assessment?.improvements ?? []).join("; ")}\n\nAllowed skill keys: fluency, grammar, vocabulary, pronunciation, clarity, sentence_formation, confidence, pace, organization, effectiveness.\nCreate a 4-week programme with 12 lessons (3 per week). Week 2 and week 4 each end with a revision lesson (kind "revision"). Use techniques such as PREP, STAR, strategic pauses, filler-word reduction, active listening, structured storytelling, assertive I-statements, box breathing, openings and closings, handling unexpected questions — matched to the goals.\nReturn {"level":"beginner|intermediate|advanced","summary":"2 sentences","dailyObjective":"one sentence","weeklyTargets":[{"week":1,"target":"..."}],"monthlyGoals":["..."],"lessons":[{"week":1,"kind":"lesson|revision","title":"...","description":"1-2 sentences","skills":["skill_key"],"objectives":["..."],"technique":"..."}]}`,
          },
        ],
      },
    },
    (d) => {
      if (!Array.isArray(d.lessons) || d.lessons.length < 4) throw new Error("lessons missing");
      return d;
    },
  );
  const version = profile.plan_version + 1;
  const stmts = data.lessons.slice(0, 16).map((l, i) =>
    env.DB.prepare("INSERT INTO lessons (id, user_id, plan_version, order_index, week, kind, title, description, skills, objectives, technique) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
      uid(), user.id, version, i, Number(l.week) || Math.floor(i / 3) + 1, l.kind === "revision" ? "revision" : "lesson", clip(l.title, 120), clip(l.description ?? "", 500),
      JSON.stringify((l.skills ?? []).filter((k) => SKILL_LABEL[k])), JSON.stringify((l.objectives ?? []).slice(0, 5).map((o) => clip(o, 200))), clip(l.technique ?? "", 120),
    ),
  );
  const plan = { summary: clip(data.summary ?? "", 600), dailyObjective: clip(data.dailyObjective ?? "", 300), weeklyTargets: (data.weeklyTargets ?? []).slice(0, 6), monthlyGoals: (data.monthlyGoals ?? []).slice(0, 5), createdAt: new Date().toISOString(), model };
  const level = ["beginner", "intermediate", "advanced"].includes(data.level) ? data.level : profile.level;
  stmts.push(env.DB.prepare("UPDATE coach_profiles SET plan = ?, plan_version = ?, level = ?, updated_at = datetime('now') WHERE user_id = ?").bind(JSON.stringify(plan), version, level, user.id));
  await env.DB.batch(stmts);
  return version;
}

export async function refreshPlan(env, user) {
  const profile = await getProfile(env, user.id);
  if (!profile.baseline_assessment_id) throw badRequest("Complete your first assessment before creating a plan.");
  await enforceLimits(env, user, "llm");
  const latest = parseAssessment(await env.DB.prepare("SELECT * FROM assessments WHERE user_id = ? AND overall IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(user.id).first());
  await generatePlan(env, user, profile, latest);
  return coachState(env, user);
}

async function followUps(env, user, s, assessment, profile) {
  const next = await env.DB.prepare("SELECT title FROM lessons WHERE user_id = ? AND plan_version = ? AND status != 'completed' ORDER BY order_index LIMIT 1").bind(user.id, profile.plan_version).first();
  const { data } = await routeJson(
    env,
    {
      slot: "utility",
      userId: user.id,
      context: "coach",
      label: "coach.followups",
      request: {
        maxTokens: 700,
        system: "You write short, practical communication-practice homework. Personal, specific, achievable in 10 minutes. Output only JSON.",
        messages: [{ role: "user", content: `Session: ${s.title}\nImprovement areas: ${(assessment?.improvements ?? []).join("; ") || "general fluency and clarity"}\nGoals: ${profile.goals.join("; ")}\nReturn {"tips":["3 short personalised tips"],"assignmentTitle":"...","assignment":"2-3 sentences of concrete instructions","challenge":"one 60-second speaking challenge"}` }],
      },
    },
    (d) => ({ tips: (d.tips ?? []).slice(0, 4).map((t) => clip(t, 220)), assignmentTitle: clip(d.assignmentTitle ?? "Practice task", 100), assignment: clip(d.assignment ?? "", 600), challenge: clip(d.challenge ?? "", 300) }),
  );
  return { ...data, nextLesson: next?.title ?? "Refresh your plan for new lessons" };
}

async function updateStreak(env, userId, seconds, speakingSeconds) {
  const p = await env.DB.prepare("SELECT streak, longest_streak, last_practice_day FROM coach_profiles WHERE user_id = ?").bind(userId).first();
  const today = dayKey(env);
  let streak = p.streak;
  if (p.last_practice_day !== today) streak = p.last_practice_day === addDays(today, -1) ? streak + 1 : 1;
  await env.DB.prepare("UPDATE coach_profiles SET streak = ?, longest_streak = MAX(longest_streak, ?), last_practice_day = ?, total_seconds = total_seconds + ?, speaking_seconds = speaking_seconds + ?, total_sessions = total_sessions + 1, updated_at = datetime('now') WHERE user_id = ?")
    .bind(streak, streak, today, seconds, speakingSeconds, userId)
    .run();
  return streak;
}

async function award(env, userId, key, title, description) {
  const r = await env.DB.prepare("INSERT OR IGNORE INTO achievements (user_id, key, title, description) VALUES (?, ?, ?, ?)").bind(userId, key, title, description).run();
  return r.meta.changes ? { key, title, description } : null;
}

async function checkAchievements(env, userId, s, streak, assessment, profile) {
  const out = [];
  const total = profile.total_sessions + 1;
  const push = (a) => a && out.push(a);
  push(await award(env, userId, "first_session", "First step", "Completed your first coaching session."));
  if (s.kind === "initial") push(await award(env, userId, "baseline", "Starting line", "Completed your baseline assessment."));
  if (s.kind === "roleplay") push(await award(env, userId, "first_roleplay", "In the scene", "Completed your first role-play."));
  if (streak >= 3) push(await award(env, userId, "streak_3", "Three days running", "Practised three days in a row."));
  if (streak >= 7) push(await award(env, userId, "streak_7", "A full week", "Practised seven days in a row."));
  if (streak >= 30) push(await award(env, userId, "streak_30", "Habit formed", "Practised thirty days in a row."));
  if (total >= 10) push(await award(env, userId, "sessions_10", "Ten sessions", "Completed ten coaching sessions."));
  if (total >= 25) push(await award(env, userId, "sessions_25", "Twenty-five sessions", "Completed twenty-five coaching sessions."));
  if (assessment?.overall != null && profile.baseline_assessment_id && s.kind === "assessment") {
    const base = await env.DB.prepare("SELECT overall FROM assessments WHERE id = ?").bind(profile.baseline_assessment_id).first();
    if (base?.overall != null && assessment.overall - base.overall >= 5) push(await award(env, userId, "up_5", "Measurable progress", "Improved your benchmark score by 5+ points since your baseline."));
    if (base?.overall != null && assessment.overall - base.overall >= 10) push(await award(env, userId, "up_10", "Big leap", "Improved your benchmark score by 10+ points since your baseline."));
  }
  const done = await env.DB.prepare("SELECT COUNT(*) AS n FROM lessons WHERE user_id = ? AND status = 'completed'").bind(userId).first();
  if (done.n >= 5) push(await award(env, userId, "lessons_5", "Five lessons", "Completed five lessons from your plan."));
  return out;
}

/** Finishes a session: score, report, assignment, plan (after the baseline), streak and achievements. Idempotent. */
export async function completeSession(env, ctx, user, sessionId) {
  const s = await loadSession(env, user.id, sessionId);
  const existing = await env.DB.prepare("SELECT report FROM reports WHERE session_id = ?").bind(s.id).first();
  if (s.status === "completed" && existing) return { report: parseJson(existing.report, null), achievements: [] };
  const profile = await getProfile(env, user.id);
  const assessment = await ensureSessionAssessment(env, user, s);
  if (s.kind === "initial" && !assessment) throw new HttpError(400, "no_answers", "Please answer the speaking tasks before finishing the assessment.");

  if (s.kind === "initial" && assessment) {
    await env.DB.prepare("UPDATE coach_profiles SET baseline_assessment_id = ?, assessment_round = assessment_round + 1 WHERE user_id = ?").bind(assessment.id, user.id).run();
    await generatePlan(env, user, { ...profile, baseline_assessment_id: assessment.id }, assessment);
  } else if (s.kind === "assessment") {
    await env.DB.prepare("UPDATE coach_profiles SET assessment_round = assessment_round + 1 WHERE user_id = ?").bind(user.id).run();
  }
  const fresh = await getProfile(env, user.id);
  let follow = { tips: [], assignmentTitle: "", assignment: "", challenge: "", nextLesson: "" };
  try {
    follow = await followUps(env, user, s, assessment, fresh);
  } catch (e) {
    await logError(env, "coach.followups", e);
  }
  const prev = await previousComparable(env, user.id, assessment ? { benchmark_key: s.benchmark_key ?? `session:${s.kind}` } : null, s.id);
  const sNow = await loadSession(env, user.id, s.id);
  const notAssessed = assessment ? Object.entries(assessment.skills).filter(([, v]) => !v.assessed).map(([k]) => k) : SKILLS.map((k) => k.key);
  const report = {
    sessionId: s.id,
    sessionDate: new Date().toISOString(),
    durationSeconds: sNow.active_seconds,
    speakingSeconds: sNow.speaking_seconds,
    lesson: s.title,
    kind: s.kind,
    overallScore: assessment?.overall ?? null,
    assessedWeight: assessment?.assessedWeight ?? 0,
    skillScores: assessment?.skills ?? {},
    previousComparable: prev,
    change: assessment?.overall != null && prev?.score != null ? Math.round((assessment.overall - prev.score) * 10) / 10 : null,
    achievements: assessment?.strengths ?? [],
    mistakes: assessment?.corrections ?? [],
    improvementAreas: assessment?.improvements ?? [],
    tips: follow.tips,
    challenge: follow.challenge,
    nextLesson: follow.nextLesson,
    partial: notAssessed.length > 0,
    notAssessed,
  };
  const streak = await updateStreak(env, user.id, sNow.active_seconds, sNow.speaking_seconds);
  const badges = await checkAchievements(env, user.id, s, streak, assessment, profile);
  report.newAchievements = badges;
  const stmts = [
    env.DB.prepare("INSERT OR REPLACE INTO reports (session_id, user_id, report) VALUES (?, ?, ?)").bind(s.id, user.id, JSON.stringify(report)),
    env.DB.prepare("UPDATE coach_sessions SET status = 'completed', ended_at = datetime('now'), pending_exercise = NULL, summary = ? WHERE id = ?").bind(
      clip(`${assessment?.overall != null ? `Scored ${Math.round(assessment.overall)}. ` : ""}Strengths: ${(assessment?.strengths ?? []).slice(0, 2).join("; ")}. Work on: ${(assessment?.improvements ?? []).slice(0, 2).join("; ")}`, 600),
      s.id,
    ),
  ];
  if (s.lesson_id && s.kind === "lesson") stmts.push(env.DB.prepare("UPDATE lessons SET status = 'completed', completed_at = datetime('now') WHERE id = ? AND user_id = ?").bind(s.lesson_id, user.id));
  if (follow.assignment) stmts.push(env.DB.prepare("INSERT INTO assignments (id, user_id, session_id, day, title, instructions, tips) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(uid(), user.id, s.id, dayKey(env), follow.assignmentTitle, follow.assignment, JSON.stringify(follow.tips)));
  await env.DB.batch(stmts);

  const prefs = await getPrefs(env, user.id);
  if (prefs.coachMemory) {
    ctx.waitUntil(
      (async () => {
        const { results } = await env.DB.prepare("SELECT role, content FROM coach_messages WHERE session_id = ? AND role = 'user' ORDER BY created_at DESC LIMIT 10").bind(s.id).all();
        if (results.length) await extractMemories(env, user.id, "coach", results.reverse().map((m) => `Learner: ${m.content}`).join("\n"));
      })().catch((e) => logError(env, "coach.memory", e)),
    );
  }
  return { report, achievements: badges };
}

export async function pauseSession(env, user, id) {
  await loadSession(env, user.id, id);
  await env.DB.prepare("UPDATE coach_sessions SET status = 'paused' WHERE id = ? AND user_id = ? AND status = 'active'").bind(id, user.id).run();
}

export async function endSession(env, user, id) {
  await loadSession(env, user.id, id);
  await env.DB.prepare("UPDATE coach_sessions SET status = 'abandoned', ended_at = datetime('now') WHERE id = ? AND user_id = ? AND status != 'completed'").bind(id, user.id).run();
}

export async function markAssignment(env, user, id, done) {
  await env.DB.prepare("UPDATE assignments SET status = ?, completed_at = CASE WHEN ? = 'done' THEN datetime('now') ELSE NULL END WHERE id = ? AND user_id = ?").bind(done ? "done" : "assigned", done ? "done" : "assigned", id, user.id).run();
}

export async function getReport(env, user, sessionId) {
  const r = await env.DB.prepare("SELECT report FROM reports WHERE session_id = ? AND user_id = ?").bind(sessionId, user.id).first();
  if (!r) throw notFound("Report not found.");
  return parseJson(r.report, null);
}

/* ───────────── progress dashboard data ───────────── */

function avgSkills(list) {
  const out = {};
  for (const s of SKILLS) {
    const vals = list.map((a) => a.skills?.[s.key]).filter((v) => v?.assessed).map((v) => v.score);
    out[s.key] = vals.length ? Math.round((vals.reduce((x, y) => x + y, 0) / vals.length) * 10) / 10 : null;
  }
  return out;
}

function avg(nums) {
  const v = nums.filter((n) => n != null);
  return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
}

function weekStart(day) {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday start
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

export async function progress(env, user, { from, to }) {
  const today = dayKey(env);
  const end = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : today;
  const start = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : "2000-01-01";
  const { results: rows } = await env.DB.prepare("SELECT * FROM assessments WHERE user_id = ? AND day BETWEEN ? AND ? ORDER BY created_at").bind(user.id, start, end).all();
  const assessments = rows.map(parseAssessment);
  const profile = await getProfile(env, user.id);
  const baseline = profile.baseline_assessment_id ? parseAssessment(await env.DB.prepare("SELECT * FROM assessments WHERE id = ?").bind(profile.baseline_assessment_id).first()) : null;
  const latestAll = parseAssessment(await env.DB.prepare("SELECT * FROM assessments WHERE user_id = ? AND overall IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(user.id).first());

  const byDay = new Map();
  for (const a of assessments) {
    if (!byDay.has(a.day)) byDay.set(a.day, []);
    byDay.get(a.day).push(a);
  }
  const daily = [...byDay.entries()].map(([day, list]) => ({ day, overall: avg(list.map((a) => a.overall)), skills: avgSkills(list), count: list.length }));
  const group = (keyFn) => {
    const m = new Map();
    for (const d of daily) {
      const k = keyFn(d.day);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(d);
    }
    return [...m.entries()].map(([period, list]) => ({ period, overall: avg(list.map((x) => x.overall)), sessions: list.reduce((s, x) => s + x.count, 0) }));
  };
  const weekly = group(weekStart);
  const monthly = group((d) => d.slice(0, 7));
  const delta = (arr) => (arr.length >= 2 && arr.at(-1).overall != null && arr.at(-2).overall != null ? Math.round((arr.at(-1).overall - arr.at(-2).overall) * 10) / 10 : null);

  const { results: activity } = await env.DB.prepare(
    "SELECT substr(started_at, 1, 10) AS day, COUNT(*) AS sessions, SUM(active_seconds) AS seconds, SUM(speaking_seconds) AS speaking FROM coach_sessions WHERE user_id = ? AND status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ? GROUP BY day ORDER BY day",
  )
    .bind(user.id, start, end)
    .all();
  const { results: sessions } = await env.DB.prepare(
    "SELECT s.id, s.title, s.kind, s.ended_at, s.active_seconds, a.overall FROM coach_sessions s LEFT JOIN assessments a ON a.session_id = s.id WHERE s.user_id = ? AND s.status = 'completed' AND substr(s.started_at, 1, 10) BETWEEN ? AND ? ORDER BY s.ended_at DESC LIMIT 100",
  )
    .bind(user.id, start, end)
    .all();
  const { results: achievements } = await env.DB.prepare("SELECT key, title, description, awarded_at FROM achievements WHERE user_id = ? ORDER BY awarded_at DESC").bind(user.id).all();
  const lessons = await lessonsFor(env, user.id, profile.plan_version);
  const current = latestAll;
  const skillsNow = current ? Object.fromEntries(Object.entries(current.skills).map(([k, v]) => [k, v.assessed ? v.score : null])) : {};
  const ranked = Object.entries(skillsNow).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
  const streakAlive = profile.last_practice_day && (profile.last_practice_day === today || profile.last_practice_day === addDays(today, -1));
  return {
    range: { from: start === "2000-01-01" ? null : start, to: end },
    baseline: baseline ? { overall: baseline.overall, skills: Object.fromEntries(Object.entries(baseline.skills).map(([k, v]) => [k, v.assessed ? v.score : null])), date: baseline.created_at } : null,
    current: current ? { overall: current.overall, skills: skillsNow, date: current.created_at } : null,
    improvementSinceBaseline: baseline?.overall != null && current?.overall != null ? Math.round((current.overall - baseline.overall) * 10) / 10 : null,
    daily,
    weekly,
    monthly,
    weeklyChange: delta(weekly),
    monthlyChange: delta(monthly),
    assessments: assessments.map((a) => ({ id: a.id, sessionId: a.session_id, kind: a.kind, day: a.day, overall: a.overall, skills: Object.fromEntries(Object.entries(a.skills).map(([k, v]) => [k, v.assessed ? v.score : null])) })),
    activity,
    sessions,
    achievements,
    lessons: { completed: lessons.filter((l) => l.status === "completed"), pending: lessons.filter((l) => l.status !== "completed") },
    strengths: ranked.slice(0, 3).map(([k, v]) => ({ skill: k, label: SKILL_LABEL[k], score: v })),
    weaknesses: ranked.slice(-3).reverse().map(([k, v]) => ({ skill: k, label: SKILL_LABEL[k], score: v })),
    recommendations: [
      ...(lessons.find((l) => l.status !== "completed") ? [`Next lesson: ${lessons.find((l) => l.status !== "completed").title}`] : []),
      ...ranked.slice(-2).map(([k]) => `Skill practice: ${SKILL_LABEL[k]}`),
      ...(current?.improvements ?? []).slice(0, 2),
    ],
    streak: streakAlive ? profile.streak : 0,
    longestStreak: profile.longest_streak,
    totalSessions: profile.total_sessions,
    totalMinutes: Math.round(profile.total_seconds / 60),
    speakingMinutes: Math.round(profile.speaking_seconds / 60),
    dailyObjective: profile.plan?.dailyObjective ?? "",
    skills: SKILLS.map(({ key, label, weight }) => ({ key, label, weight })),
  };
}
