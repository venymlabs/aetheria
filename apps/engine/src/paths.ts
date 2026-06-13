import { join, resolve } from 'node:path';

export function homeDir(): string {
  return resolve(process.env.AETHERIA_HOME ?? '.aetheria');
}

export function keystorePath(home: string): string {
  return join(home, 'keystore.json');
}

export function dbPath(home: string): string {
  return join(home, 'aetheria.db');
}

export function memoryDbPath(home: string): string {
  return join(home, 'memory.db');
}

export function strategyDbPath(home: string): string {
  return join(home, 'strategy.db');
}

export function configPath(home: string): string {
  return join(home, 'config.json');
}

export function policyPath(home: string): string {
  return join(home, 'policy.json');
}

/** Single-instance boot lock — one engine writer per home dir (see kernel ProcessLock). */
export function lockPath(home: string): string {
  return join(home, 'aetheria.lock');
}
