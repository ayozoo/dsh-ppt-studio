CREATE TABLE IF NOT EXISTS deck_gates (
  deck_id TEXT PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
  summary_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS turn_bases (
  turn_id TEXT PRIMARY KEY REFERENCES agent_turns(turn_id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1)
);
CREATE TABLE IF NOT EXISTS sse_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  turn_id TEXT,
  event_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sse_deck_id ON sse_events (deck_id, id);
CREATE INDEX IF NOT EXISTS decks_workspace ON decks (workspace_cwd, deleted_at);
CREATE INDEX IF NOT EXISTS turn_session_status ON agent_turns (session_id, status, created_at);
CREATE TABLE IF NOT EXISTS workspace_model_settings (
  workspace_cwd TEXT PRIMARY KEY,
  selection_json TEXT
);
