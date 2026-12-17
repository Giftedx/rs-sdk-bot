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

// Lists the ${{ }} expressions that sit inside run: blocks (inline or block scalar) of a workflow file.
function runBlockExpressions(yml: string): string[] {
  const out: string[] = [];
  let runIndent = -1;
  for (const line of yml.split(/\r?\n/)) {
    const indent = line.length - line.trimStart().length;
    if (runIndent >= 0 && line.trim() !== '' && indent <= runIndent) runIndent = -1;
    const m = /^\s*(?:- )?run:\s*(.*)$/.exec(line);
    if (m) {
      if (m[1] === '|' || m[1] === '>' || m[1] === '') runIndent = indent;
      else out.push(...(m[1].match(/\$\{\{[^}]*\}\}/g) ?? []));
      continue;
    }
    if (runIndent >= 0) out.push(...(line.match(/\$\{\{[^}]*\}\}/g) ?? []));
  }
  return out;
}

test('ci.yml run: blocks never interpolate dispatch inputs (they go through env:)', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  const exprs = runBlockExpressions(yml);
  expect(exprs.length).toBeGreaterThan(0);
  expect(exprs.filter(e => /inputs\.|steps\.[^.]+\.outputs|matrix\.seed/.test(e))).toEqual([]);
});

test('ci.yml gives each master push run its own concurrency group and has the ci-ok merge gate', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  expect(yml).toMatch(/^  group: [^\n]*\(github\.event_name == 'push' && format\('push-\{0\}', github\.sha\)\)/m);
  expect(yml).toMatch(/^  cancel-in-progress: true$/m);
  // The bench pattern list stays out of the group name: a long list made GitHub refuse the run (run 50026828664).
  const group = /^  group: ([^\n]*)$/m.exec(yml)?.[1] ?? '';
  expect(group).toContain("(inputs.bench_pattern && format('bench-{0}', github.run_id))");
  expect(group.replace("(inputs.bench_pattern && format('bench-{0}', github.run_id))", '')).not.toContain('inputs.bench_pattern');
  const gate = /\n  ci-ok:\n([\s\S]*?)\n  [a-z][a-z0-9-]*:\n/.exec(yml)?.[1] ?? '';
  expect(gate).toContain('needs: [changes, doc-checks, linux, windows, route-key-parity]');
  expect(gate).toContain('if: always()');
  // A dispatch run skips every gate: its check must not publish as `ci-ok` on the commit, and it must not be skipped.
  expect(gate).toContain("name: ${{ github.event_name == 'workflow_dispatch' && 'ci-ok (dispatch)' || 'ci-ok' }}");
  expect(gate).not.toMatch(/^    if: (?!always\(\)$)/m);
});
