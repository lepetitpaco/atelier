/**
 * Base SQLite embarquée (un fichier dans /data) : conversations, messages, mémoire, projets, fichiers,
 * réglages. Recherche plein texte par FTS5, vecteurs en BLOB (voir lib/vector.ts).
 * Le schéma se crée/migre tout seul à l'ouverture (PRAGMA user_version).
 */
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

type DB = Database.Database;
const g = globalThis as unknown as { __atelierDb?: DB };

const MIGRATIONS: string[] = [
  // v1 — schéma initial
  `
  CREATE TABLE projects (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    color        TEXT NOT NULL DEFAULT 'amber',
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE project_files (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    content     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX project_files_project ON project_files(project_id);

  CREATE TABLE file_chunks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id     INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
    project_id  TEXT NOT NULL,
    idx         INTEGER NOT NULL,
    content     TEXT NOT NULL,
    embedding   BLOB
  );
  CREATE INDEX file_chunks_project ON file_chunks(project_id);

  CREATE TABLE conversations (
    id            TEXT PRIMARY KEY,
    project_id    TEXT REFERENCES projects(id) ON DELETE SET NULL,
    title         TEXT NOT NULL DEFAULT 'Nouvelle conversation',
    mode          TEXT,
    model         TEXT,
    pinned        INTEGER NOT NULL DEFAULT 0,
    summary       TEXT,
    summary_upto  INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX conversations_updated ON conversations(updated_at DESC);
  CREATE INDEX conversations_project ON conversations(project_id);

  CREATE TABLE messages (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role             TEXT NOT NULL CHECK (role IN ('user','assistant','tool')),
    content          TEXT NOT NULL DEFAULT '',
    thinking         TEXT,
    tool_calls       TEXT,
    tool_name        TEXT,
    model            TEXT,
    status           TEXT NOT NULL DEFAULT 'done',
    stats            TEXT,
    embedding        BLOB,
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX messages_conv ON messages(conversation_id, id);

  CREATE VIRTUAL TABLE messages_fts USING fts5(
    content, content='messages', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER messages_ai AFTER INSERT ON messages WHEN new.role IN ('user','assistant') BEGIN
    INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
  END;
  CREATE TRIGGER messages_ad AFTER DELETE ON messages WHEN old.role IN ('user','assistant') BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
  END;
  CREATE TRIGGER messages_au AFTER UPDATE OF content ON messages WHEN new.role IN ('user','assistant') BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
    INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
  END;

  CREATE TABLE memories (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id       TEXT REFERENCES projects(id) ON DELETE CASCADE,
    content          TEXT NOT NULL,
    source           TEXT NOT NULL DEFAULT 'manual',
    conversation_id  TEXT REFERENCES conversations(id) ON DELETE SET NULL,
    embedding        BLOB,
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX memories_project ON memories(project_id);

  CREATE TABLE settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );
  `,
  // v2 — journal d'utilisation : une ligne par réponse, sans le contenu des messages.
  // Pas de clé étrangère : le journal survit à la suppression des conversations.
  `
  CREATE TABLE usage_log (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    at                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    conversation_id    TEXT,
    project_id         TEXT,
    kind               TEXT NOT NULL,
    mode               TEXT NOT NULL,
    model              TEXT NOT NULL,
    model_overridden   INTEGER NOT NULL DEFAULT 0,
    think              INTEGER NOT NULL DEFAULT 0,
    web                INTEGER NOT NULL DEFAULT 0,
    status             TEXT NOT NULL,
    error              TEXT,
    user_chars         INTEGER,
    answer_chars       INTEGER,
    prompt_tokens      INTEGER,
    output_tokens      INTEGER,
    tokens_per_second  REAL,
    first_token_ms     INTEGER,
    load_ms            INTEGER,
    duration_ms        INTEGER,
    gpu_percent        INTEGER,
    context_percent    INTEGER,
    steps              INTEGER,
    tools              TEXT,
    tool_errors        INTEGER,
    memories_used      INTEGER,
    compacted          INTEGER NOT NULL DEFAULT 0,
    ram_available_mb   INTEGER,
    swap_used_mb       INTEGER,
    vram_used_mb       INTEGER,
    warnings           TEXT
  );
  CREATE INDEX usage_log_at ON usage_log(at);
  CREATE INDEX usage_log_model ON usage_log(model, status);

  -- État de la machine toutes les 5 minutes (vu du container : RAM de la VM WSL)
  CREATE TABLE system_log (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ram_total_mb      INTEGER,
    ram_available_mb  INTEGER,
    swap_used_mb      INTEGER,
    vram_used_mb      INTEGER,
    vram_total_mb     INTEGER,
    gpu_util          INTEGER,
    gpu_temp          INTEGER,
    loaded            TEXT,
    warnings          TEXT
  );
  CREATE INDEX system_log_at ON system_log(at);
  `,
  // v3 — chemins liés (fichiers ou dossiers de la machine lus sur place, voir lib/links.ts)
  `
  CREATE TABLE links (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id       TEXT REFERENCES projects(id) ON DELETE CASCADE,
    conversation_id  TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    path             TEXT NOT NULL,
    kind             TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'pending',
    error            TEXT,
    file_count       INTEGER NOT NULL DEFAULT 0,
    chunk_count      INTEGER NOT NULL DEFAULT 0,
    skipped          INTEGER NOT NULL DEFAULT 0,
    indexed_at       TEXT,
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK ((project_id IS NULL) <> (conversation_id IS NULL))
  );
  CREATE INDEX links_project ON links(project_id);
  CREATE INDEX links_conversation ON links(conversation_id);

  CREATE TABLE link_chunks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    link_id    INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
    rel_path   TEXT NOT NULL,
    mtime_ms   INTEGER NOT NULL,
    idx        INTEGER NOT NULL,
    content    TEXT NOT NULL,
    embedding  BLOB
  );
  CREATE INDEX link_chunks_file ON link_chunks(link_id, rel_path);
  `,
  // v4 — mode Auto : choix de l'aiguilleur (mode, raison, par règles ou par le modèle, durée)
  `ALTER TABLE usage_log ADD COLUMN route TEXT;`,
  // v5 — mémoire de travail par conversation et notes de lecture (lib/workmem.ts), en JSON
  `ALTER TABLE conversations ADD COLUMN memo TEXT;
   ALTER TABLE usage_log ADD COLUMN notes INTEGER;
   ALTER TABLE usage_log ADD COLUMN notes_ms INTEGER;`,
  // v6 — pièces jointes (#28) : images d'un message (réduites par le navigateur), supprimées avec lui
  `CREATE TABLE attachments (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id       INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    name             TEXT NOT NULL,
    mime             TEXT NOT NULL,
    data             BLOB NOT NULL,
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX attachments_message ON attachments(message_id);
  CREATE INDEX attachments_conversation ON attachments(conversation_id);`,
];

function migrate(db: DB) {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function openDb(file?: string): DB {
  const path = file ?? join(config.dataDir, "atelier.db");
  if (path !== ":memory:") mkdirSync(config.dataDir, { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

/** Connexion unique du process (gardée dans globalThis pour le hot-reload). */
export function db(): DB {
  if (!g.__atelierDb) g.__atelierDb = openDb(process.env.ATELIER_DB_FILE);
  return g.__atelierDb;
}

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

/** JSON en colonne TEXT. */
export const parseJson = <T>(s: string | null | undefined): T | null => {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};

export function getSetting<T>(key: string, fallback: T): T {
  const row = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined;
  return row ? (parseJson<T>(row.value) ?? fallback) : fallback;
}

export function setSetting(key: string, value: unknown) {
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(key, JSON.stringify(value));
}
