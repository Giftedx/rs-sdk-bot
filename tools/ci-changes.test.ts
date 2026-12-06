import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDocOnlyChange, TEST_READ_DOCS } from './ci-changes';

test('isDocOnlyChange returns true only for pure prose markdown docs not parsed by tests', () => {
  expect(isDocOnlyChange(['AGENTS.md'])).toBe(true);
  expect(isDocOnlyChange(['GLOSSARY.md', 'docs/script-contract.md', 'research/INDEX.md'])).toBe(true);
  expect(isDocOnlyChange(['docs\\fleet-operations.md'])).toBe(true);
});

test('isDocOnlyChange fails closed on empty lists, test-read markdown files, and any non-doc/code/config file', () => {
  expect(isDocOnlyChange([])).toBe(false);
  expect(isDocOnlyChange(['', '   '])).toBe(false);
  for (const doc of TEST_READ_DOCS) {
    expect(isDocOnlyChange([doc])).toBe(false);
    expect(isDocOnlyChange(['AGENTS.md', doc])).toBe(false);
  }
  const mustRunFull = [
    'scripts/aio.ts',
    'tools/fast-tsc.mjs',
    'knowledge/BUILD.md',
    'knowledge/quests.json',
    '.github/workflows/ci.yml',
    'patches/rs-sdk-working.patch',
    'packages/dashboard/README.md',
    '.claude/skills/ironman-hill-climb/reference.md',
    'package.json',
    'tsconfig.json',
  ];
  for (const f of mustRunFull) {
    expect(isDocOnlyChange([f])).toBe(false);
    expect(isDocOnlyChange(['docs/script-contract.md', f])).toBe(false);
  }
});

test('ci.yml inline changes classifier matches isDocOnlyChange across doc-only, test-read, code, and empty inputs', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  const m = /changes:[\s\S]*?node -e '\r?\n([\s\S]*?)\r?\n\s*'/.exec(yml);
  expect(m).not.toBeNull();
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
  try {
    const outFile = join(dir, 'gh-out');
    const run = (files: string[]) => {
      writeFileSync(outFile, '');
      const r = Bun.spawnSync(['node', '-e', m![1]!], {
        stdin: Buffer.from(files.join('\n') + '\n'),
        env: { ...process.env, GITHUB_OUTPUT: outFile },
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
      });
      expect(r.exitCode).toBe(0);
      return readFileSync(outFile, 'utf8').trim();
    };
    const cases: string[][] = [
      [],
      ['AGENTS.md', 'docs/script-contract.md'],
      ['docs/plans/joined-plan.md'],
      ['research/runelite-parity.md'],
      ['AGENTS.md', 'tools/fast-tsc.mjs'],
      ['.github/workflows/ci.yml'],
      ['patches/rs-sdk-working.patch'],
    ];
    for (const c of cases) {
      expect(run(c)).toBe(`docs_only=${isDocOnlyChange(c)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
