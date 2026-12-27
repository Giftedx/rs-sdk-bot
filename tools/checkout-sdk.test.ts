import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pidAlive } from '../packages/core/src/proc';
import { checkoutSdk, githubAuthFetchEnv, needsSdkRuntime, parseSubmoduleUrl, resolveSuperGitDir, runAsync, SPARSE_MEDIA_EXCLUDES, sparsePatterns } from './checkout-sdk';

test('only headless shards can omit the SDK CLI packages and new runtime dependencies restore the install', () => {
  const dependencies = { '@inquirer/prompts': '9', '@modelcontextprotocol/sdk': '1', open: '11' };
  const manifest = { dependencies, peerDependencies: { typescript: '5' } };
  expect(needsSdkRuntime(manifest, false)).toBe(true);
  expect(needsSdkRuntime(manifest, true)).toBe(false);
  expect(needsSdkRuntime({}, true)).toBe(true);
  expect(needsSdkRuntime({ dependencies: { ...dependencies, newRuntime: '1' } }, true)).toBe(true);
  expect(needsSdkRuntime({ dependencies, optionalDependencies: { native: '1' } }, true)).toBe(true);
  expect(needsSdkRuntime({ dependencies, peerDependencies: { newPeer: '1' } }, true)).toBe(true);
});

test('githubAuthFetchEnv appends in-memory Basic header only for github.com HTTPS URLs and preserves existing GIT_CONFIG_COUNT', () => {
  const plain = { PATH: '/usr/bin' };
  expect(githubAuthFetchEnv(plain, 'https://github.com/Giftedx/rs-sdk.git')).toBe(plain);
  const withTok = { GITHUB_TOKEN: 'secret-tok', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.autocrlf' };
  expect(githubAuthFetchEnv(withTok, '/tmp/local-upstream')).toBe(withTok);
  const authed = githubAuthFetchEnv(withTok, 'https://github.com/Giftedx/rs-sdk.git');
  expect(authed.GIT_CONFIG_COUNT).toBe('3');
  expect(authed.GIT_CONFIG_KEY_0).toBe('core.autocrlf');
  expect(authed.GIT_CONFIG_KEY_2).toBe('http.https://github.com/.extraheader');
  expect(authed.GIT_CONFIG_VALUE_2).toBe(`AUTHORIZATION: basic ${Buffer.from('x-access-token:secret-tok').toString('base64')}`);
});

test('parseSubmoduleUrl extracts vendor/rs-sdk URL from .gitmodules', () => {
  const raw = readFileSync(join(resolve(import.meta.dir, '..'), '.gitmodules'), 'utf8');
  expect(parseSubmoduleUrl(raw)).toBe('https://github.com/Giftedx/rs-sdk.git');
  expect(parseSubmoduleUrl(raw, 'vendor/other')).toBeNull();
});

test('sparsePatterns keeps everything except pure binary client media and wiki folders and never excludes maps/scripts/pack/sdk', () => {
  const rules = sparsePatterns();
  expect(rules[0]).toBe('/*');
  expect(rules).toContain('!/wiki/');
  expect(rules).toContain('!/server/content/models/');
  expect(rules).toContain('!/server/content/songs/');
  for (const keep of ['maps', 'scripts', 'pack', 'engine', 'webclient', 'sdk']) {
    expect(SPARSE_MEDIA_EXCLUDES.some(d => d.includes(keep))).toBe(false);
  }
});

test('resolveSuperGitDir uses .git directory directly and checkoutSdk sparse checkout excludes media without init', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'checkout-sdk-'));
  const git = (cwd: string, args: string[]) => {
    const r = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  try {
    const upstream = join(dir, 'upstream');
    const superRepo = join(dir, 'super');
    mkdirSync(join(upstream, 'server', 'content', 'models'), { recursive: true });
    mkdirSync(join(upstream, 'wiki', 'quests'), { recursive: true });
    mkdirSync(join(upstream, 'sdk'), { recursive: true });
    mkdirSync(join(superRepo, '.git'), { recursive: true });
    expect(resolveSuperGitDir(superRepo)).toBe(join(superRepo, '.git'));

    git(upstream, ['init', '-q']);
    git(upstream, ['config', 'user.email', 'test@example.com']);
    git(upstream, ['config', 'user.name', 'Test']);
    writeFileSync(join(upstream, 'sdk', 'pathfinding.ts'), 'export const ok = 1;\n');
    writeFileSync(join(upstream, 'server', 'content', 'models', 'mesh.dat'), 'binary');
    writeFileSync(join(upstream, 'wiki', 'quests', 'example.md'), '# Quest\n');
    git(upstream, ['add', '.']);
    git(upstream, ['commit', '-q', '-m', 'init']);
    const sha = git(upstream, ['rev-parse', 'HEAD']);

    await checkoutSdk({ repoRoot: superRepo, sparse: true, url: upstream, sha });
    expect(existsSync(join(superRepo, 'vendor', 'rs-sdk', 'sdk', 'pathfinding.ts'))).toBe(true);
    expect(existsSync(join(superRepo, 'vendor', 'rs-sdk', 'server', 'content', 'models', 'mesh.dat'))).toBe(false);
    expect(existsSync(join(superRepo, 'vendor', 'rs-sdk', 'wiki', 'quests', 'example.md'))).toBe(false);
    expect(readFileSync(join(superRepo, 'vendor', 'rs-sdk', '.git'), 'utf8')).toContain('modules/vendor/rs-sdk');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a step over its limit ends with the helper process that holds its lock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'checkout-sdk-tree-'));
  const lock = join(dir, 'shallow.lock');
  const holder = join(dir, 'holder.js');
  writeFileSync(holder, `require('node:fs').writeFileSync(${JSON.stringify(lock)}, String(process.pid)); setInterval(() => {}, 1000);`);
  // As git fetch does: the first process waits for a child that holds the lock, and does not take it along when it ends.
  const parent = process.platform === 'win32' ? ['cmd', '/d', '/c', process.execPath, holder] : ['sh', '-c', '"$0" "$1" & wait', process.execPath, holder];
  try {
    await expect(runAsync(dir, parent, process.env, 2_500)).rejects.toThrow(/did not end in 2\.5 s/);
    expect(pidAlive(Number(readFileSync(lock, 'utf8')))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);

test('a fetch that stalls is ended, and a second one gets its turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'checkout-sdk-stall-'));
  let asked = 0;
  // The first request gets no answer. The second one gets an error at once, so the test ends there.
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: () => ++asked === 1 ? new Promise<Response>(() => {}) : new Response('no', { status: 404 }) });
  try {
    mkdirSync(join(dir, '.git'), { recursive: true });
    const t0 = performance.now();
    await expect(checkoutSdk({ repoRoot: dir, url: `http://127.0.0.1:${server.port}/sdk.git`, sha: 'a'.repeat(40), fetchLimitMs: 1_500 })).rejects.toThrow(/fetch .* failed \(\d+\)/);
    expect(asked).toBeGreaterThanOrEqual(2);
    expect(performance.now() - t0).toBeLessThan(10_000);
  } finally {
    server.stop(true);
    // The helper process of the ended git keeps the folder for a moment after the server is gone.
    for (let i = 0; i < 40; i++) {
      try { rmSync(dir, { recursive: true, force: true }); break; } catch { await Bun.sleep(100); }
    }
  }
});
