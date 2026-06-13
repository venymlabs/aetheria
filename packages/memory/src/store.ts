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

  /**
   * Facts ranked by lexical relevance to `query` (token overlap weighted by
   * inverse document frequency, recency as a mild tie-break), then the most
   * recent to fill the budget. No embeddings/native deps — deterministic and
   * cheap, which is the right altitude for a per-user fact store of this size.
   */
  relevantFacts(userId: number, query: string, limit = 8): MemoryFact[] {
    const all = this.facts(userId, 200);
    if (all.length === 0) return [];
    const qTokens = tokenize(query);
    if (qTokens.size === 0) return all.slice(0, limit);

    // Inverse document frequency over the candidate set.
    const df = new Map<string, number>();
    const factTokens = all.map((f) => {
      const toks = tokenize(f.text);
      for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
      return toks;
    });
    const idf = (t: string): number => Math.log(1 + all.length / (1 + (df.get(t) ?? 0)));

    const newest = all[0]?.at ?? 0;
    const oldest = all[all.length - 1]?.at ?? newest;
    const span = Math.max(1, newest - oldest);

    const scored = all.map((f, i) => {
      let score = 0;
      const toks = factTokens[i] ?? new Set<string>();
      for (const t of qTokens) if (toks.has(t)) score += idf(t);
      const recency = (f.at - oldest) / span; // 0..1
      return { fact: f, score: score + recency * 0.1 };
    });

    const hits = scored.filter((s) => s.score > 0.1).sort((a, b) => b.score - a.score);
    const chosen = hits.slice(0, limit).map((s) => s.fact);
    // If nothing matched the query, fall back to recency so context is never empty.
    return chosen.length > 0 ? chosen : all.slice(0, limit);
  }

  /** A compact block of the most recent remembered facts for the agent's system context. */
  contextBlock(userId: number, limit = 10): string {
    return formatFacts(this.facts(userId, limit));
  }

  /** A compact block of facts most relevant to `query` (retrieval-augmented context). */
  contextBlockFor(userId: number, query: string, limit = 8): string {
    return formatFacts(this.relevantFacts(userId, query, limit));
  }

  close(): void {
    this.#db.close();
  }
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'is', 'are', 'was', 'i', 'you',
  'my', 'me', 'it', 'this', 'that', 'with', 'at', 'be', 'as', 'do', 'have', 'how', 'what', 'when',
]);

/** Lowercase word tokens (len ≥ 3), stopwords removed — the unit of lexical relevance. */
function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length >= 3 && !STOPWORDS.has(raw)) out.add(raw);
  }
  return out;
}

function formatFacts(facts: readonly MemoryFact[]): string {
  if (facts.length === 0) return '';
  return 'Remembered about this user:\n' + facts.map((f) => `- ${f.text}`).join('\n');
}
