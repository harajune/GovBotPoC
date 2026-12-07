CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  ministry TEXT NOT NULL,
  freshness TEXT NOT NULL CHECK (freshness IN ('short', 'normal'))
);

CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('faq', 'page')),
  category_id TEXT NOT NULL REFERENCES categories (id),
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  ministry TEXT NOT NULL,
  department TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_on TEXT,
  updated_source TEXT NOT NULL,
  fetched_on TEXT
);

CREATE TABLE chunks (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources (id),
  text TEXT NOT NULL
);

CREATE INDEX chunks_source_id ON chunks (source_id);
