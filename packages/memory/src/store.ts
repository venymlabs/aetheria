import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import type { ChatMessage } from '@aetheria/shared';

export interface MemoryFact {
  readonly id: string;
  readonly userId: number;
  readonly text: string;
  readonly kind: string;
  readonly at: number;
}

/**
 * Per-user memory, strictly scoped by user_id (no cross-user bleed — the ElizaOS
 * shared-memory fix). Holds conversation turns (for continuity) and durable
 * facts (injected into the agent's context). SQLite, single-writer.
 */
export class MemoryStore {
  #db: Database.Database;

  constructor(dbPath: string) {
    this.#db = new Database(dbPath);
    this.#db.pragma('journal_mode = WAL');
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS turns (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_turns_user ON turns (user_id, seq);
      CREATE TABLE IF NOT EXISTS facts (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        text TEXT NOT NULL,
        kind TEXT NOT NULL,
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_facts_user ON facts (user_id, at);
    `);
  }

  addTurn(userId: number, role: 'user' | 'assistant', content: string): void {
    this.#db.prepare(`INSERT INTO turns (user_id, role, content, at) VALUES (?, ?, ?, ?)`).run(userId, role, content, Date.now());
  }

  /** The last `limit` turns for this user, oldest-first, as chat messages to seed the agent. */
  recentTurns(userId: number, limit = 6): ChatMessage[] {
    const rows = this.#db
      .prepare(`SELECT role, content FROM turns WHERE user_id = ? ORDER BY seq DESC LIMIT ?`)
      .all(userId, limit) as { role: string; content: string }[];
    return rows
      .reverse()
      .map((r): ChatMessage => ({ role: r.role === 'assistant' ? 'assistant' : 'user', content: r.content }));
  }

  addFact(userId: number, text: string, kind = 'note'): void {
    this.#db.prepare(`INSERT INTO facts (id, user_id, text, kind, at) VALUES (?, ?, ?, ?, ?)`).run(randomUUID(), userId, text, kind, Date.now());
  }

  facts(userId: number, limit = 20): MemoryFact[] {
    return this.#db
      .prepare(`SELECT id, user_id AS userId, text, kind, at FROM facts WHERE user_id = ? ORDER BY at DESC LIMIT ?`)
      .all(userId, limit) as MemoryFact[];
  }

  /** A compact block of remembered facts for the agent's system context (empty if none). */
  contextBlock(userId: number, limit = 10): string {
    const facts = this.facts(userId, limit);
    if (facts.length === 0) return '';
    return 'Remembered about this user:\n' + facts.map((f) => `- ${f.text}`).join('\n');
  }

  close(): void {
    this.#db.close();
  }
}
