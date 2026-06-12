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

export function configPath(home: string): string {
  return join(home, 'config.json');
}

export function policyPath(home: string): string {
  return join(home, 'policy.json');
}
