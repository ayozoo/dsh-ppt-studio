-- host/storage/schema_v1.sql (SQLite WAL 模式)
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pptx_masters (
  id                TEXT PRIMARY KEY,
  workspace_cwd     TEXT NOT NULL,
  filename          TEXT NOT NULL,
  sha256            TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  blob_rel_path     TEXT NOT NULL,
  master_name       TEXT NOT NULL,
  tokens_json       TEXT NOT NULL,
  layouts_json      TEXT NOT NULL,
  slot_mapping_json TEXT NOT NULL,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decks (
  id                    TEXT PRIMARY KEY,
  workspace_cwd         TEXT NOT NULL,
  title                 TEXT NOT NULL,
  schema_version        TEXT NOT NULL DEFAULT 'ppt-deck.1',
  version               INTEGER NOT NULL DEFAULT 1,
  deck_json             TEXT NOT NULL,
  master_id             TEXT REFERENCES pptx_masters(id) ON DELETE SET NULL,
  bound_dsh_session_id  TEXT,
  gate_status           TEXT NOT NULL DEFAULT 'PASS',
  error_count           INTEGER NOT NULL DEFAULT 0,
  deleted_at            TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deck_revisions (
  id          TEXT PRIMARY KEY,
  deck_id     TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('ui', 'agent-inline', 'dsh-tool', 'autofix', 'import')),
  deck_json   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE(deck_id, version)
);

-- 轨道 A：每文稿 1 条持久 Agent 会话
CREATE TABLE IF NOT EXISTS agent_sessions (
  session_id           TEXT PRIMARY KEY,          -- 'dsh-ppt-deck-<deckId>'
  deck_id              TEXT NOT NULL UNIQUE REFERENCES decks(id) ON DELETE CASCADE,
  model_selection_json TEXT,                      -- { provider, model, reasoningEffort }
  rolling_summary      TEXT NOT NULL DEFAULT '',  -- 超过 12 轮后的滚动压缩摘要
  turn_count           INTEGER NOT NULL DEFAULT 0,
  updated_at           TEXT NOT NULL
);

-- 轨道 A：每次局部修正/大纲生成的不可变 Turn 审计与 Diff 恢复表
CREATE TABLE IF NOT EXISTS agent_turns (
  turn_id            TEXT PRIMARY KEY,
  session_id         TEXT NOT NULL REFERENCES agent_sessions(session_id) ON DELETE CASCADE ON UPDATE CASCADE,
  deck_id            TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  slide_id           TEXT NOT NULL,
  target_key         TEXT NOT NULL,
  instruction        TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('running', 'review', 'applied', 'rejected', 'cancelled', 'failed')),
  engine             TEXT NOT NULL,
  summary            TEXT NOT NULL DEFAULT '',
  before_slide_json  TEXT,
  after_slide_json   TEXT,
  wcag_report        TEXT,
  token_usage_json   TEXT,
  error_code         TEXT,
  error_message      TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exports (
  id                TEXT PRIMARY KEY,
  deck_id           TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  deck_version      INTEGER NOT NULL,
  format            TEXT NOT NULL,
  filename          TEXT NOT NULL,
  content_type      TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  sha256            TEXT NOT NULL,
  blob_rel_path     TEXT NOT NULL,
  acknowledged_risk INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  expires_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key           TEXT PRIMARY KEY,
  method        TEXT NOT NULL,
  path          TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  status_code   INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL
);
