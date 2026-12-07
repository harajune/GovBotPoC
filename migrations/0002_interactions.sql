-- 質問と回答の記録。質問と回答は個人情報を伏せ字にしてから保存する。
CREATE TABLE interactions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  -- UNIX 時刻（ミリ秒）
  created_at INTEGER NOT NULL,
  category TEXT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('answered', 'clarified', 'no_answer', 'budget', 'error')),
  -- 引用した出典の ID の JSON 配列
  cited TEXT NOT NULL,
  -- 古い（🔴）出典を引用したか
  stale INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cost_jpy REAL NOT NULL,
  first_text_ms INTEGER,
  total_ms INTEGER NOT NULL
);

CREATE INDEX interactions_created_at ON interactions (created_at);

CREATE TABLE feedback (
  interaction_id TEXT PRIMARY KEY REFERENCES interactions (id),
  resolved INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
