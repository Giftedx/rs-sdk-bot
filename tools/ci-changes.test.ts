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
  // The workflow has its own copy of the list, because it runs before the checkout.
  expect(new Set(JSON.parse(/testRead = new Set\((\[[^\]]*\])\)/.exec(m![1]!)![1]!))).toEqual(TEST_READ_DOCS);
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
  expect(gate).toContain('needs: [changes, reuse, doc-checks, linux, windows, route-key-parity]');
  expect(gate).toContain('if: always()');
  // A dispatch run skips every gate: its check must not publish as `ci-ok` on the commit, and it must not be skipped.
  expect(gate).toContain("name: ${{ github.event_name == 'workflow_dispatch' && 'ci-ok (dispatch)' || 'ci-ok' }}");
  expect(gate).not.toMatch(/^    if: (?!always\(\)$)/m);
});

const SHA = 'a'.repeat(40), TREE = 'b'.repeat(40), TIP = 'c'.repeat(40), REPO_ID = 7;
type Api = Record<string, unknown>;
// The answers of the API for a push whose tree one pull request run passed.
const passedApi = (): Api => ({
  [`commits/${SHA}`]: { sha: SHA, commit: { tree: { sha: TREE } }, files: [{ filename: 'scripts/aio.ts' }] },
  [`actions/artifacts?name=ci-passed-${TREE}&per_page=100`]: { artifacts: [{ name: `ci-passed-${TREE}`, expired: false, workflow_run: { id: 5, head_repository_id: REPO_ID } }] },
  'actions/runs/5': { id: 5, path: '.github/workflows/ci.yml', event: 'pull_request', status: 'completed', conclusion: 'success', head_repository: { id: REPO_ID } },
  'git/ref/heads/master': { object: { sha: SHA } },
});
const artifacts = `actions/artifacts?name=ci-passed-${TREE}&per_page=100`;
const newerApi = (): Api => ({
  ...passedApi(), [artifacts]: { artifacts: [] },
  'git/ref/heads/master': { object: { sha: TIP } },
  [`compare/${SHA}...${TIP}`]: { status: 'ahead' },
  [`actions/workflows/ci.yml/runs?event=push&head_sha=${TIP}`]: { workflow_runs: [{ head_sha: TIP, conclusion: null }] },
});

test('ci.yml reuse job skips a push run only for a passed tree or a newer push, and fails closed', async () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  const script = /\n  reuse:\r?\n[\s\S]*?node -e '\r?\n([\s\S]*?)\r?\n\s*'\r?\n/.exec(yml)![1]!;
  const dir = mkdtempSync(join(tmpdir(), 'ci-reuse-'));
  const apis: Api[] = [];
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req) {
      const u = new URL(req.url), m = /^\/(\d+)\/repos\/o\/r\/(.*)$/.exec(u.pathname)!;
      const answer = apis[Number(m[1])]![m[2]! + u.search];
      if (answer === undefined) return new Response('{}', { status: 404 });
      return typeof answer === 'string' ? new Response(answer) : Response.json(answer);
    },
  });
  const envOf = (api: Api, env: Record<string, string>) => ({
    GH_TOKEN: 't', REPO: 'o/r', REPO_ID: String(REPO_ID), SHA, WAIT_MS: '1', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_API_URL: `http://127.0.0.1:${server.port}/${apis.push(api) - 1}`, GITHUB_OUTPUT: join(dir, 'out'), ...env,
  });
  // The script runs in this process with a stand-in for its output file: a Node start for each case is slow on Windows.
  const run = (api: Api, env: Record<string, string> = {}) => new Promise<string>(done => {
    new Function('process', 'require', 'console', script)({ env: envOf(api, env) }, () => ({ appendFileSync: (_: string, s: string) => done(s.trim()) }), { log() {} });
  });
  const edit = (base: () => Api, key: string, change: (v: any) => unknown): Api => { const a = base(); a[key] = change(a[key]); return a; };
  const runOf = (patch: object) => edit(passedApi, 'actions/runs/5', v => ({ ...v, ...patch }));
  const artifactOf = (patch: object) => edit(passedApi, artifacts, v => ({ artifacts: [{ ...v.artifacts[0], ...patch }] }));
  const filesOf = (base: () => Api, files: object[]) => edit(base, `commits/${SHA}`, v => ({ ...v, files }));
  const file = (filename: string) => ({ filename });
  const cases: [string, Api, string, Record<string, string>?][] = [
    ['passed tree', passedApi(), 'true'],
    ['newer push', newerApi(), 'true'],
    ['no artifact, still the tip', edit(passedApi, artifacts, () => ({ artifacts: [] })), 'false'],
    ['artifact of a fork', artifactOf({ workflow_run: { id: 5, head_repository_id: 8 } }), 'false'],
    ['run of a fork', runOf({ head_repository: { id: 8 } }), 'false'],
    ['expired artifact', artifactOf({ expired: true }), 'false'],
    ['other artifact name', artifactOf({ name: `ci-passed-${TIP}` }), 'false'],
    ['failed run', runOf({ conclusion: 'failure' }), 'false'],
    ['unfinished run', runOf({ status: 'in_progress', conclusion: null }), 'false'],
    ['dispatch run', runOf({ event: 'workflow_dispatch' }), 'false'],
    ['other workflow', runOf({ path: '.github/workflows/other.yml' }), 'false'],
    ['API error', {}, 'false'],
    ['artifact list error', edit(passedApi, artifacts, () => undefined), 'false'],
    ['answer is not JSON', edit(passedApi, artifacts, () => 'oops'), 'false'],
    ['answer without a list', edit(passedApi, artifacts, () => ({})), 'false'],
    ['answer for another commit', edit(passedApi, `commits/${SHA}`, v => ({ ...v, sha: TIP })), 'false'],
    ['no file list', filesOf(passedApi, []), 'false'],
    ['cut file list', filesOf(passedApi, Array.from({ length: 300 }, (_, i) => file(`a${i}.ts`))), 'false'],
    ...['knowledge/items/a.json', '.gitmodules', 'patches/rs-sdk-working.patch', 'tsconfig.json', 'package.json', 'bun.lock', 'tools/fast-tsc.mjs', 'tools/test-shards.ts', 'tools/test-shards.times.json']
      .map((f): [string, Api, string] => [`cache input ${f}`, filesOf(passedApi, [file('a.ts'), file(f)]), 'false']),
    ['renamed cache input', filesOf(passedApi, [{ filename: 'a.json', previous_filename: 'knowledge/a.json' }]), 'false'],
    ['newer push, cache input', filesOf(newerApi, [file('bun.lock')]), 'false'],
    ['tip is not ahead', edit(newerApi, `compare/${SHA}...${TIP}`, () => ({ status: 'diverged' })), 'false'],
    ['newer commit has no push run', edit(newerApi, `actions/workflows/ci.yml/runs?event=push&head_sha=${TIP}`, () => ({ workflow_runs: [] })), 'false'],
    ['newer push run cancelled', edit(newerApi, `actions/workflows/ci.yml/runs?event=push&head_sha=${TIP}`, () => ({ workflow_runs: [{ head_sha: TIP, conclusion: 'cancelled' }] })), 'false'],
    ['manual rerun', passedApi(), 'false', { GITHUB_RUN_ATTEMPT: '2' }],
    ['no repository id', passedApi(), 'false', { REPO_ID: '' }],
  ];
  try {
    const got = await Promise.all(cases.map(async ([name, api, , env]) => `${name}: ${await run(api, env)}`));
    expect(got).toEqual(cases.map(([name, , skip]) => `${name}: skip=${skip}`));
    const node = Bun.spawn(['node', '-e', script], { env: { ...process.env, ...envOf(passedApi(), {}) }, stdin: 'ignore', stdout: 'ignore', stderr: 'inherit', windowsHide: true });
    expect(await node.exited).toBe(0);
    expect(readFileSync(join(dir, 'out'), 'utf8')).toBe('skip=true\n');
  } finally {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);

test('ci.yml: a skipped push run needs the reuse answer, and the cache keys match the files that force a full run', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8').replaceAll('\r\n', '\n');
  const job = (name: string) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z][a-z0-9-]*:\\n|$)`).exec(yml)![1]!;
  for (const name of ['linux', 'windows']) {
    expect(job(name)).toContain('needs: [changes, reuse]');
    expect(job(name)).toContain("if: ${{ !cancelled() && ((github.event_name == 'push' && needs.reuse.outputs.skip != 'true') || (github.event_name == 'pull_request' && needs.changes.outputs.docs_only != 'true') ||");
  }
  expect(job('reuse')).toContain('permissions:\n      contents: read\n      actions: read\n');
  const record = job('record-pass');
  expect(record).toContain('needs: [changes, linux, windows, route-key-parity]');
  expect(record).toContain("if: ${{ !cancelled() && github.event_name == 'pull_request' && github.event.pull_request.head.repo.id == github.repository_id && needs.changes.outputs.docs_only != 'true' && needs.changes.result == 'success' && needs.linux.result == 'success' && needs.windows.result == 'success' && needs.route-key-parity.result == 'success' }}");
  // The files that the saved caches of the gates are keyed by. A new file here must join cacheInput of the reuse job.
  const keys = ['linux', 'windows'].flatMap(name => [...job(name).matchAll(/hashFiles\(([^)]*)\)/g)].flatMap(m => m[1]!.split(',').map(s => s.trim())));
  expect([...new Set(keys)].sort()).toEqual(["'.gitmodules'", "'bun.lock'", "'knowledge/**/*.json'", "'package.json'", "'patches/*.patch'", "'tools/fast-tsc.mjs'", "'tsconfig.json'"]);

  // The step runs on Linux alone, and `bash` on a Windows runner can be the WSL launcher.
  if (process.platform === 'win32') return;
  const script = /run: \|\n([\s\S]*)$/.exec(job('ci-ok'))![1]!.split('\n').filter(l => l.startsWith('          ')).map(l => l.slice(10)).join('\n');
  const gate = (env: Record<string, string>) => Bun.spawnSync(['bash', '-c', script], {
    env: { ...process.env, EVENT: 'push', DOCS_ONLY: '', REUSE_SKIP: '', CHANGES: 'skipped', DOC_CHECKS: 'skipped', LINUX: 'success', WINDOWS: 'success', PARITY: 'skipped', ...env },
    stdout: 'pipe', stderr: 'pipe', windowsHide: true,
  }).exitCode;
  const skipped = { LINUX: 'skipped', WINDOWS: 'skipped' };
  expect(gate({})).toBe(0);
  expect(gate({ REUSE_SKIP: 'true', ...skipped })).toBe(0);
  expect(gate(skipped)).toBe(1);
  expect(gate({ REUSE_SKIP: 'false', ...skipped })).toBe(1);
  expect(gate({ REUSE_SKIP: 'true', LINUX: 'skipped', WINDOWS: 'failure' })).toBe(1);
  expect(gate({ REUSE_SKIP: 'true', LINUX: 'cancelled', WINDOWS: 'skipped' })).toBe(1);
  expect(gate({ EVENT: 'pull_request', REUSE_SKIP: 'true', CHANGES: 'success', PARITY: 'success', ...skipped })).toBe(1);
});
