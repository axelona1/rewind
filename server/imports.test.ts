import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(full, out);
    } else if (entry.isFile() && full.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

const RELATIVE_SPECIFIER_RE =
  /\b(?:from\s+|import\s*\(?\s*)(['"])(\.\.?\/[^'"]+)\1/g;

export function findExtensionlessRelativeImports(rootDir: string): string[] {
  const offenses: string[] = [];
  const files = [
    ...collectTsFiles(path.join(rootDir, 'api')),
    ...collectTsFiles(path.join(rootDir, 'server')),
  ];

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(RELATIVE_SPECIFIER_RE)) {
      const specifier = match[2];
      if (!specifier.endsWith('.js')) {
        offenses.push(`${path.relative(rootDir, file)} -> ${specifier}`);
      }
    }
  }
  return offenses;
}

describe('Vercel function imports', () => {
  it('every relative import in api/ and server/ uses an explicit .js extension', () => {
    expect(findExtensionlessRelativeImports(REPO_ROOT)).toEqual([]);
  });
});
