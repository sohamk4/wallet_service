import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

const migration = `
CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE UNIQUE,
 password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS user_accounts(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
 balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0), created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS transactions(
 id INTEGER PRIMARY KEY AUTOINCREMENT, idempotency_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
 type TEXT NOT NULL CHECK(type IN ('DEPOSIT','TRANSFER')), from_account_id INTEGER REFERENCES user_accounts(id),
 to_account_id INTEGER NOT NULL REFERENCES user_accounts(id), amount INTEGER NOT NULL CHECK(amount > 0),
 status TEXT NOT NULL CHECK(status IN ('SUCCESS')), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS issued_idempotency_keys (
  key          TEXT PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at   TEXT NOT NULL,
  used_at      TEXT,                    -- NULL until consumed by a deposit/transfer
  used_tx_id   INTEGER REFERENCES transactions(id)
);

CREATE INDEX IF NOT EXISTS idx_iik_user
  ON issued_idempotency_keys(user_id);

CREATE INDEX IF NOT EXISTS idx_iik_expires_at
  ON issued_idempotency_keys(expires_at);

CREATE INDEX IF NOT EXISTS idx_iik_user_unused
  ON issued_idempotency_keys(user_id, expires_at)
  WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_from_created ON transactions(from_account_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_to_created ON transactions(to_account_id, created_at DESC, id DESC);
INSERT OR IGNORE INTO schema_migrations(version) VALUES (1);
CREATE INDEX idx_tx_dupe_guard
  ON transactions(type, from_account_id, to_account_id, amount, status, created_at);
`;

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly db: Database.Database;
  constructor() {
    const dir = process.env.DATA_DIR || './data';
    const dataDir = isAbsolute(dir) ? dir : resolve(process.cwd(), dir);
    mkdirSync(dataDir, { recursive: true });
    const file = resolve(dataDir, process.env.DATABASE_NAME || 'wallet.sqlite');
    mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file, { timeout: Number(process.env.SQLITE_BUSY_TIMEOUT || 5000) });
    this.db.pragma(`busy_timeout = ${Math.max(1, Number(process.env.SQLITE_BUSY_TIMEOUT || 5000))}`);
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('journal_mode = WAL');
    this.migrate();
  }
  private migrate(): void {
    const version = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
    if (!version) this.db.exec(migration);
    else {
      const current = this.db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM schema_migrations').get() as { version: number };
      if (current.version < 1) this.db.exec(migration);
    }
  }
  health(): boolean { return this.db.prepare('SELECT 1 AS ok').get() !== undefined; }
  async onModuleDestroy(): Promise<void> { if (this.db.open) this.db.close(); }
}
