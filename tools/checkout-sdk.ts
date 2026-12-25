// Checks out the pinned vendor/rs-sdk submodule commit with optional sparse exclusion of client-only binary media
// assets (models, synth, songs, jingles, sprites, textures, fonts, title, wordenc) so CI check and test runners write
// ~53% fewer files on NTFS/ext4 while keeping every script, map, pack, engine, webclient, and SDK file intact.
//
// Usage: bun tools/checkout-sdk.ts [--sparse] [--apply-patch] [--root <dir>]
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { killTree } from '../packages/core/src/proc';
import { readGitlinkSha } from './check-pin';
import { windowsDirectGitEnv } from './test-shards';

// Pure binary client media and offline wiki directories never read by unit tests, typecheck, rev289 parity,
// doc-links, or route-key-parity. Pack builds (`setup-practice` with `bench=true`) perform a full checkout so
// `tools/pack/Build.ts` can read media assets on miss.
export const SPARSE_MEDIA_EXCLUDES = [
  'wiki',
  'server/content/models',
  'server/content/synth',
  'server/content/songs',
  'server/content/jingles',
  'server/content/sprites',
  'server/content/textures',
  'server/content/fonts',
  'server/content/title',
  'server/content/wordenc',
] as const;

/** Parses the submodule URL for `submodulePath` from `.gitmodules`. */
export function parseSubmoduleUrl(gitmodulesText: string, submodulePath = 'vendor/rs-sdk'): string | null {
  let inBlock = false;
  let pathMatches = false;
  let url: string | null = null;
  const flush = () => (inBlock && pathMatches ? url : null);
  for (const raw of gitmodulesText.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      const hit = flush();
      if (hit) return hit;
      inBlock = /^\[submodule\s+"[^"]+"\]$/.test(line);
      pathMatches = false;
      url = null;
      continue;
    }
    if (!inBlock) continue;
    const m = /^(\w+)\s*=\s*(.+)$/.exec(line);
    if (!m) continue;
    if (m[1] === 'path' && m[2]!.trim() === submodulePath) pathMatches = true;
    else if (m[1] === 'url') url = m[2]!.trim();
  }
  return flush();
}

/** Returns `--no-cone` sparse-checkout rules keeping everything except `excludes`. */
export function sparsePatterns(excludes: readonly string[] = SPARSE_MEDIA_EXCLUDES): string[] {
  return ['/*', ...excludes.map(dir => `!/${dir.replace(/^\/+|\/+$/g, '')}/`)];
}

function directGitEnv(): NodeJS.ProcessEnv {
  if (process.platform !== 'win32' || process.arch !== 'x64') return process.env;
  return windowsDirectGitEnv(process.env, Bun.which('git'));
}

/** Appends an in-memory GitHub Basic auth header via GIT_CONFIG_* for github.com HTTPS fetches (never persisted or put on argv). */
export function githubAuthFetchEnv(env: NodeJS.ProcessEnv, url: string): NodeJS.ProcessEnv {
  const token = env.GITHUB_TOKEN;
  if (!token || !/^https:\/\/github\.com\//i.test(url)) return env;
  const parsed = Number(env.GIT_CONFIG_COUNT ?? '0');
  const next = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    ...env,
    GIT_CONFIG_COUNT: String(next + 1),
    [`GIT_CONFIG_KEY_${next}`]: 'http.https://github.com/.extraheader',
    [`GIT_CONFIG_VALUE_${next}`]: `AUTHORIZATION: basic ${basic}`,
  };
}

/** Resolves the superproject git dir without spawning git when `.git` is an ordinary directory. */
export function resolveSuperGitDir(repoRoot: string, env: NodeJS.ProcessEnv = directGitEnv()): string {
  const dotGit = join(repoRoot, '.git');
  try {
    if (statSync(dotGit).isDirectory()) return dotGit;
  } catch { /* fall through to git rev-parse */ }
  const gitDirRes = Bun.spawnSync(['git', '-C', repoRoot, 'rev-parse', '--absolute-git-dir'], {
    stdout: 'pipe',
    stderr: 'pipe',
    env,
    windowsHide: true,
  });
  return gitDirRes.exitCode === 0 ? gitDirRes.stdout.toString().trim() : dotGit;
}

function runGit(cwd: string, args: string[], env: NodeJS.ProcessEnv): void {
  const r = Bun.spawnSync(['git', ...args], { cwd, env, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
  if (r.exitCode !== 0) throw new Error(`git ${args.slice(0, 4).join(' ')} failed (${r.exitCode})`);
}

/** Over the limit, the whole process tree ends: the helper processes of a stopped git keep its lock file open on Windows. */
export async function runAsync(cwd: string, cmd: string[], env?: NodeJS.ProcessEnv, limitMs?: number): Promise<void> {
  const p = Bun.spawn(cmd, { cwd, env, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
  let stopped: Promise<void> | undefined;
  const timer = limitMs ? setTimeout(() => { stopped = killTree(p.pid); }, limitMs) : undefined;
  const code = await p.exited;
  clearTimeout(timer);
  await stopped;
  if (stopped && limitMs) throw new Error(`${cmd.join(' ')} in ${cwd} did not end in ${limitMs / 1000} s`);
  if (code !== 0) throw new Error(`${cmd.join(' ')} in ${cwd} failed (${code})`);
}

/** A fetch of the SDK takes 1 to 9 s in CI. One that stalls must leave time for a second try inside the minute of the step. */
const FETCH_LIMIT_MS = 20_000;

// Headless tests use the bot and webclient installs. SDK prompts, MCP and browser launch are separate entry points.
// Fall back to the full frozen install when a new dependency could be needed by the in-process client.
export function needsSdkRuntime(manifest: {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}, headless: boolean): boolean {
  if (!headless) return true;
  const known = ['@inquirer/prompts', '@modelcontextprotocol/sdk', 'open'];
  return !manifest.dependencies || Object.keys(manifest.dependencies).some(name => !known.includes(name))
    || Object.keys(manifest.optionalDependencies ?? {}).length > 0
    || Object.keys(manifest.peerDependencies ?? {}).some(name => name !== 'typescript');
}

export async function checkoutSdk(opts: {
  repoRoot: string;
  sparse?: boolean;
  applyPatch?: boolean;
  install?: boolean;
  url?: string;
  sha?: string;
  /** The time limit of the first fetch (default FETCH_LIMIT_MS). */
  fetchLimitMs?: number;
}): Promise<void> {
  const t0 = performance.now();
  const repoRoot = resolve(opts.repoRoot);
  const vendorDir = join(repoRoot, 'vendor', 'rs-sdk');
  const sha = opts.sha ?? readGitlinkSha(repoRoot, 'vendor/rs-sdk');
  if (!sha) throw new Error('checkout-sdk: could not read vendor/rs-sdk gitlink SHA from git ls-tree HEAD');
  const url = opts.url ?? parseSubmoduleUrl(readFileSync(join(repoRoot, '.gitmodules'), 'utf8'));
  if (!url) throw new Error('checkout-sdk: could not find vendor/rs-sdk URL in .gitmodules');

  const env = directGitEnv();
  // Root `bun install` only needs root package.json/bun.lock, so run it concurrently while fetching vendor/rs-sdk.
  const rootInstall = opts.install ? runAsync(repoRoot, ['bun', 'install', '--frozen-lockfile'], env) : Promise.resolve();

  // Place the submodule's git metadata under <git-dir>/modules/vendor/rs-sdk via --separate-git-dir so
  // vendor/rs-sdk/.git is a standard submodule gitfile (`gitdir: ...`), as read by table-cache.ts and git submodule.
  const superGitDir = resolveSuperGitDir(repoRoot, env);
  const moduleGitDir = join(superGitDir, 'modules', 'vendor', 'rs-sdk');

  if (existsSync(vendorDir)) rmSync(vendorDir, { recursive: true, force: true });
  if (existsSync(moduleGitDir)) rmSync(moduleGitDir, { recursive: true, force: true });
  mkdirSync(vendorDir, { recursive: true });
  mkdirSync(join(superGitDir, 'modules', 'vendor'), { recursive: true });
  runGit(vendorDir, ['init', '-q', '--separate-git-dir', moduleGitDir], env);
  runGit(vendorDir, ['remote', 'add', 'origin', url], env);
  if (opts.sparse) {
    runGit(vendorDir, ['sparse-checkout', 'set', '--no-cone', ...sparsePatterns()], env);
  }
  const tFetch = performance.now();
  const fetchEnv = githubAuthFetchEnv(env, url);
  const fetch = ['git', '-c', 'protocol.version=2', 'fetch', '--depth=1', '--no-tags', 'origin', sha];
  try {
    await runAsync(vendorDir, fetch, fetchEnv, opts.fetchLimitMs ?? FETCH_LIMIT_MS);
  } catch (error) {
    console.log(`checkout-sdk: second fetch, because ${error instanceof Error ? error.message : error}`);
    // A stopped git leaves its lock.
    rmSync(join(moduleGitDir, 'shallow.lock'), { force: true });
    await runAsync(vendorDir, fetch, env);
  }
  const tCo = performance.now();
  await runAsync(vendorDir, ['git', '-c', 'core.autocrlf=false', '-c', 'checkout.workers=0', 'checkout', '-q', '--detach', 'FETCH_HEAD'], env);
  const tPatch = performance.now();
  if (opts.applyPatch) {
    const patch = join(repoRoot, 'patches', 'rs-sdk-working.patch');
    runGit(vendorDir, ['apply', patch], env);
  }
  const tInst = performance.now();
  if (opts.install) {
    // Check jobs import client source directly. Bundling and linting belong to the SDK build.
    const runtimeInstall = ['bun', 'install', '--frozen-lockfile', '--production'];
    const installSdk = needsSdkRuntime(JSON.parse(readFileSync(join(vendorDir, 'package.json'), 'utf8')),
      process.env.WINDOWS_HEADLESS_TESTS === 'true' || process.env.CI_HEADLESS_TESTS === 'true');
    console.log(`checkout-sdk: runtime=${installSdk ? 'full' : 'headless'}`);
    await Promise.all([
      rootInstall,
      installSdk && runAsync(vendorDir, runtimeInstall, env),
      runAsync(join(vendorDir, 'server', 'webclient'), runtimeInstall, env),
    ]);
  }
  const tEnd = performance.now();
  console.log(
    `checkout-sdk: sparse=${!!opts.sparse} fetch=${Math.round(tCo - tFetch)}ms checkout=${Math.round(tPatch - tCo)}ms patch=${Math.round(tInst - tPatch)}ms install=${Math.round(tEnd - tInst)}ms total=${Math.round(tEnd - t0)}ms`,
  );
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: bun tools/checkout-sdk.ts [--sparse] [--apply-patch] [--install] [--root <dir>]');
    process.exit(0);
  }
  const rootIdx = argv.indexOf('--root');
  const repoRoot = rootIdx >= 0 && argv[rootIdx + 1] ? argv[rootIdx + 1]! : resolve(import.meta.dir, '..');
  await checkoutSdk({
    repoRoot,
    sparse: argv.includes('--sparse'),
    applyPatch: argv.includes('--apply-patch'),
    install: argv.includes('--install'),
  });
}
