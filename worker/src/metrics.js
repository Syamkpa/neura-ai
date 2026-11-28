// Deterministic speech and text measurements for the Communication Coach.
// Pure functions: identical input always gives identical metrics (no randomness, no model calls).

/**
 * Deterministic speech/text measurements used by the scoring engine.
 * Pure functions — no randomness, no model calls — so identical input always yields identical metrics.
 */


const FILLER_PHRASES = ["you know", "i mean", "kind of", "sort of", "you see"];
const FILLER_WORDS = new Set(["um", "umm", "uh", "uhh", "er", "erm", "ah", "ahh", "hmm", "mm", "basically", "actually", "literally"]);
const HEDGES = ["i think", "maybe", "perhaps", "i guess", "probably", "i'm not sure", "i am not sure", "kind of", "sort of", "a little bit"];

export function normalizeWords(text) {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[’']/g, "'")
    .split(/[^\p{L}\p{M}\p{N}']+/u)
    .filter(Boolean);
}

function countPhrase(words, phrase) {
  const p = phrase.split(" ");
  let n = 0;
  for (let i = 0; i + p.length <= words.length; i++) if (p.every((w, j) => words[i + j] === w)) n++;
  return n;
}

export function fillerStats(words) {
  const fillers = {};
  for (const w of words) if (FILLER_WORDS.has(w)) fillers[w] = (fillers[w] ?? 0) + 1;
  for (const p of FILLER_PHRASES) {
    const c = countPhrase(words, p);
    if (c) fillers[p] = c;
  }
    const total = Object.values(fillers).reduce((s, n) => s + n, 0);
  return { fillers, total };
}

/** Moving-average type-token ratio over a 25-word window (robust to response length). */
export function movingTTR(words, window = 25) {
  const content = words.filter((w) => !FILLER_WORDS.has(w));
  if (content.length === 0) return 0;
  if (content.length <= window) return new Set(content).size / content.length;
  let sum = 0;
  let n = 0;
  for (let i = 0; i + window <= content.length; i++) {
    sum += new Set(content.slice(i, i + window)).size / window;
    n++;
  }
  return sum / n;
}

/** Immediate word or bigram repetitions ("I I went", "the the", "we went we went"). */
export function repetitionCount(words) {
  let n = 0;
  for (let i = 1; i < words.length; i++) {
    if (words[i] === words[i - 1] && !FILLER_WORDS.has(words[i])) n++;
    else if (i >= 3 && words[i] === words[i - 2] && words[i - 1] === words[i - 3]) n++;
  }
  return n;
}

export function sentenceStats(text) {
  const sentences = text
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => normalizeWords(s).length > 0);
  // Incomplete: very short fragments or trailing conjunctions ("and", "because", "so").
  const incomplete = sentences.filter((s) => {
    const w = normalizeWords(s);
    return w.length < 3 || /\b(and|but|because|so|or|then|which|that)\s*[.!?…-]*$/i.test(s);
  }).length;
  return { count: sentences.length, incomplete };
}

/** Word-level Levenshtein alignment → accuracy against a read-aloud reference (intelligibility proxy). */
export function readAloudAccuracy(reference, hypothesis) {
  const r = normalizeWords(reference);
  const h = normalizeWords(hypothesis);
  if (!r.length) return 0;
  const dp = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) dp[0][j] = j;
  for (let i = 1; i <= r.length; i++)
    for (let j = 1; j <= h.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return Math.max(0, 1 - dp[r.length][h.length] / r.length);
}

export function computeMetrics(input) {
  const words = normalizeWords(input.transcript);
  const { fillers, total } = fillerStats(words);
  const sent = sentenceStats(input.transcript);
  const lower = input.transcript.toLowerCase();
  const hedgeCount = HEDGES.reduce((s, h) => s + countPhrase(normalizeWords(lower), h), 0);

  let speakingMs = null;
  let longPauseCount = null;
  let meanPauseMs = null;
  let meanWordConfidence = null;
  const lowConfidenceWords = [];

  const timed = (input.words ?? []).filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
  if (input.mode === "voice" && timed.length >= 2) {
    speakingMs = Math.max(0, (timed[timed.length - 1].end - timed[0].start) * 1000);
    const gaps = [];
    for (let i = 1; i < timed.length; i++) gaps.push(Math.max(0, (timed[i].start - timed[i - 1].end) * 1000));
    longPauseCount = gaps.filter((g) => g > 1200).length;
    const pauses = gaps.filter((g) => g > 250);
    meanPauseMs = pauses.length ? pauses.reduce((s, g) => s + g, 0) / pauses.length : 0;
    const probs = timed.filter((w) => typeof w.logprob === "number").map((w) => ({ w: w.text, p: Math.exp(w.logprob) }));
    if (probs.length) {
      meanWordConfidence = probs.reduce((s, x) => s + x.p, 0) / probs.length;
      for (const x of probs) if (x.p < 0.5 && lowConfidenceWords.length < 12) lowConfidenceWords.push(x.w.trim());
    }
  } else if (input.mode === "voice" && input.durationMs) {
    speakingMs = input.durationMs;
  }

  // Use the recogniser's own word count when timings exist, so pace matches the timed span exactly.
  const countedWords = timed.length >= 2 ? timed.length : words.length;
  const wpm = input.mode === "voice" && speakingMs && speakingMs > 3000 ? (countedWords / speakingMs) * 60000 : null;

  return {
    mode: input.mode,
    wordCount: words.length,
    durationMs: input.durationMs ?? null,
    speakingMs,
    wordsPerMinute: wpm ? Math.round(wpm) : null,
    fillerCount: total,
    fillerRate: words.length ? Math.round((total / words.length) * 1000) / 10 : 0,
    fillers,
    longPauseCount,
    meanPauseMs: meanPauseMs == null ? null : Math.round(meanPauseMs),
    typeTokenRatio: words.length ? Math.round((new Set(words).size / words.length) * 1000) / 1000 : 0,
    movingTTR: Math.round(movingTTR(words) * 1000) / 1000,
    repetitionCount: repetitionCount(words),
    sentenceCount: sent.count,
    incompleteSentenceCount: sent.incomplete,
    hedgeCount,
    meanWordConfidence: meanWordConfidence == null ? null : Math.round(meanWordConfidence * 1000) / 1000,
    lowConfidenceWords,
    readAloudAccuracy: input.referenceText ? Math.round(readAloudAccuracy(input.referenceText, input.transcript) * 1000) / 1000 : null,
    language: input.language ?? null,
  };
}
