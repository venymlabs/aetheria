import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';

export type StrategyKind = 'dca' | 'twap' | 'trailing_stop' | 'take_profit';
export type StrategyStatus = 'active' | 'paused' | 'done' | 'errored';

export interface StrategyRow {
  readonly id: string;
  readonly userId: number;
  readonly kind: StrategyKind;
  status: StrategyStatus;
  params: Record<string, unknown>;
  nextRunAt: number;
  createdAt: number;
  lastRunAt: number | null;
  runs: number;
  errors: number;
  lastError: string | null;
}

interface DbRow {
  id: string;
  user_id: number;
  kind: StrategyKind;
  status: StrategyStatus;
  params: string;
  next_run_at: number;
  created_at: number;
  last_run_at: number | null;
  runs: number;
  errors: number;
  last_error: string | null;
}

function hydrate(r: DbRow): StrategyRow {
  return {
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    status: r.status,
    params: JSON.parse(r.params) as Record<string, unknown>,
    nextRunAt: r.next_run_at,
    createdAt: r.created_at,
    lastRunAt: r.last_run_at,
    runs: r.runs,
    errors: r.errors,
    lastError: r.last_error,
  };
}

/** SQLite-backed strategy store — strategies survive restarts; the runner is the single writer. */
export class StrategyStore {
  #db: Database.Database;

  constructor(dbPath: string) {
    this.#db = new Database(dbPath);
    this.#db.pragma('journal_mode = WAL');
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS strategies (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        params TEXT NOT NULL,
        next_run_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        last_run_at INTEGER,
        runs INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_strat_due ON strategies (status, next_run_at);
    `);
  }

  create(userId: number, kind: StrategyKind, params: Record<string, unknown>, firstRunAt: number): StrategyRow {
    const id = randomUUID();
    const now = Date.now();
    this.#db
      .prepare(
        `INSERT INTO strategies (id, user_id, kind, status, params, next_run_at, created_at, runs, errors)
         VALUES (?, ?, ?, 'active', ?, ?, ?, 0, 0)`,
      )
      .run(id, userId, kind, JSON.stringify(params), firstRunAt, now);
    return this.get(id)!;
  }

  get(id: string): StrategyRow | undefined {
    const r = this.#db.prepare(`SELECT * FROM strategies WHERE id = ?`).get(id) as DbRow | undefined;
    return r ? hydrate(r) : undefined;
  }

  due(now: number): StrategyRow[] {
    const rows = this.#db
      .prepare(`SELECT * FROM strategies WHERE status = 'active' AND next_run_at <= ? ORDER BY next_run_at ASC`)
      .all(now) as DbRow[];
    return rows.map(hydrate);
  }

  list(userId: number): StrategyRow[] {
    const rows = this.#db
      .prepare(`SELECT * FROM strategies WHERE user_id = ? ORDER BY created_at DESC`)
      .all(userId) as DbRow[];
    return rows.map(hydrate);
  }

  save(row: StrategyRow): void {
    this.#db
      .prepare(
        `UPDATE strategies SET status = ?, params = ?, next_run_at = ?, last_run_at = ?, runs = ?, errors = ?, last_error = ? WHERE id = ?`,
      )
      .run(
        row.status,
        JSON.stringify(row.params),
        row.nextRunAt,
        row.lastRunAt,
        row.runs,
        row.errors,
        row.lastError,
        row.id,
      );
  }

  setStatus(id: string, status: StrategyStatus): void {
    this.#db.prepare(`UPDATE strategies SET status = ? WHERE id = ?`).run(status, id);
  }

  close(): void {
    this.#db.close();
  }
}
