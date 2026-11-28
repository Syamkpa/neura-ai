-- Neura AI · Cloudflare D1 (SQLite) schema
-- Apply with:  npx wrangler d1 execute neura-db --remote --file=schema.sql
-- Every user-owned table has user_id, and every query in the Worker filters by it.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  picture TEXT,
  role TEXT NOT NULL DEFAULT 'user',              -- super_admin | admin | user
  status TEXT NOT NULL DEFAULT 'active',          -- active | pending | suspended | deactivated
  companion_enabled INTEGER NOT NULL DEFAULT 1,
  coach_enabled INTEGER NOT NULL DEFAULT 1,
  limit_messages INTEGER,                          -- per-day AI messages (NULL = app default)
  limit_voice_chars INTEGER,                       -- per-day ElevenLabs characters
  limit_stt_seconds INTEGER,                       -- per-day speech-to-text seconds
  limit_coach_sessions INTEGER,                    -- per-day coaching sessions
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT,
  status_changed_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  granted INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── Neura Companion ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New conversation',
  summary TEXT NOT NULL DEFAULT '',
  summarized_count INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0,
  memory_checked_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS conversations_user ON conversations(user_id, updated_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                  -- user | assistant
  content TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'text',   -- text | voice
  language TEXT,
  sources TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  client_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conversation_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS messages_client ON messages(conversation_id, client_id);

-- Separate memory per experience: context = 'companion' | 'coach'. Never mixed.
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  source TEXT NOT NULL DEFAULT 'user',  -- user | auto
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS memories_user ON memories(user_id, context, updated_at);

-- ── Communication Coach ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS coach_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  level TEXT NOT NULL DEFAULT 'unassessed',
  intake TEXT NOT NULL DEFAULT '{}',
  goals TEXT NOT NULL DEFAULT '[]',
  explanation_language TEXT NOT NULL DEFAULT 'en',
  plan TEXT NOT NULL DEFAULT '{}',
  plan_version INTEGER NOT NULL DEFAULT 0,
  baseline_assessment_id TEXT,
  assessment_round INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_practice_day TEXT,
  total_seconds INTEGER NOT NULL DEFAULT 0,
  speaking_seconds INTEGER NOT NULL DEFAULT 0,
  total_sessions INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_version INTEGER NOT NULL,
  order_index INTEGER NOT NULL,
  week INTEGER NOT NULL DEFAULT 1,
  kind TEXT NOT NULL DEFAULT 'lesson',       -- lesson | revision | assessment
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  skills TEXT NOT NULL DEFAULT '[]',
  objectives TEXT NOT NULL DEFAULT '[]',
  technique TEXT,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending | in_progress | completed
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS lessons_user ON lessons(user_id, plan_version, order_index);

CREATE TABLE IF NOT EXISTS coach_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id TEXT,
  kind TEXT NOT NULL,             -- initial | lesson | revision | practice | roleplay | challenge | assessment
  title TEXT NOT NULL DEFAULT '',
  focus TEXT,                     -- skill or scenario key
  stage TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',   -- active | paused | completed | abandoned
  target_minutes INTEGER NOT NULL DEFAULT 15,
  benchmark_key TEXT,
  step INTEGER NOT NULL DEFAULT 0,          -- position inside scripted flows (assessment tasks)
  pending_exercise TEXT,                    -- JSON {prompt, taskKey, referenceText} awaiting the learner's answer
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_activity_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  active_seconds INTEGER NOT NULL DEFAULT 0,
  speaking_seconds INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS coach_sessions_user ON coach_sessions(user_id, started_at);

CREATE TABLE IF NOT EXISTS coach_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES coach_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  stage TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'text',
  client_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS coach_messages_session ON coach_messages(session_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS coach_messages_client ON coach_messages(session_id, client_id);

CREATE TABLE IF NOT EXISTS exercises (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES coach_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  task_key TEXT,
  prompt TEXT NOT NULL DEFAULT '',
  reference_text TEXT,
  transcript TEXT NOT NULL,
  mode TEXT NOT NULL,
  metrics TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS exercises_session ON exercises(session_id);

CREATE TABLE IF NOT EXISTS assessments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT,
  kind TEXT NOT NULL,              -- initial | session | benchmark
  benchmark_key TEXT,
  overall REAL,
  assessed_weight REAL NOT NULL DEFAULT 0,
  skills TEXT NOT NULL,            -- JSON {skill: {score|null, assessed, method, evidence}}
  corrections TEXT NOT NULL DEFAULT '[]',
  strengths TEXT NOT NULL DEFAULT '[]',
  improvements TEXT NOT NULL DEFAULT '[]',
  weights_version TEXT NOT NULL,
  model TEXT,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS assessments_user ON assessments(user_id, created_at);

CREATE TABLE IF NOT EXISTS reports (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS reports_user ON reports(user_id, created_at);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT,
  day TEXT NOT NULL,
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  tips TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'assigned',   -- assigned | done
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS assignments_user ON assignments(user_id, day);

CREATE TABLE IF NOT EXISTS achievements (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  awarded_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, key)
);

-- ── Usage, cost, operations ───────────────────────────────────
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  context TEXT NOT NULL,          -- companion | coach | system
  kind TEXT NOT NULL,             -- llm | tts | stt | search
  provider TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  characters INTEGER NOT NULL DEFAULT 0,
  seconds REAL NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1,
  latency_ms INTEGER,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS usage_user_day ON usage(user_id, day);
CREATE INDEX IF NOT EXISTS usage_day ON usage(day);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  target_id TEXT,
  action TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  ip TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS audit_created ON audit(created_at);

CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  context TEXT NOT NULL,          -- companion | coach
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (context, version)
);

CREATE TABLE IF NOT EXISTS rate (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
