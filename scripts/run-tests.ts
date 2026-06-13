/**
 * Portable test runner: discovers every `*.test.ts` under packages/ and apps/
 * and imports them in-process so node:test registers and runs their cases under
 * the current tsx loader (no subprocess loader plumbing, identical on Windows
 * and CI). node:test sets process.exitCode = 1 if any case fails.
 */
import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOTS = ['packages', 'apps'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.turbo', '.git']);

function findTests(dir: string, out: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    let s;
    try {
      s = statSync(full);
    } catch {
      continue;
    }
    if (s.isDirectory()) {
      if (!SKIP_DIRS.has(name)) findTests(full, out);
    } else if (name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
}

const files: string[] = [];
for (const root of ROOTS) findTests(resolve(process.cwd(), root), files);
files.sort();

if (files.length === 0) {
  console.error('no test files found');
  process.exit(1);
}

console.log(`running ${files.length} test file(s)\n`);

for (const file of files) {
  await import(pathToFileURL(file).href);
}
