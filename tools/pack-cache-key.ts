// Computes the cache key for packed game assets (`vendor/rs-sdk/server/engine/data/pack`) from only the inputs that
// affect `bun run build` (`server/engine/tools/pack/Build.ts`): the pinned submodule commit, `.gitmodules`, and any
// hunks in `patches/rs-sdk-working.patch` that touch content, pack tools, lockfiles, or modules in the pack tool's
// transitive import closure. Edits to runtime-only engine or webclient sources keep the packed asset cache warm.
//
// Usage: bun tools/pack-cache-key.ts [--os Linux|Windows] [--root <dir>] [--github-output]
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, posix, relative, resolve } from 'node:path';

export interface PatchSection {
  paths: string[];
  text: string;
}

export interface PackKeyResult {
  key: string;
  hash: string;
  mode: 'scoped' | 'full-patch';
  matchedPatchFiles: string[];
}

const ENGINE_PREFIX = 'server/engine/';
const ALWAYS_PACK_PREFIXES = ['server/content/', 'server/engine/tools/pack/'] as const;
const ALWAYS_PACK_FILES = new Set([
  'server/engine/package.json',
  'server/engine/bun.lock',
  'server/engine/tsconfig.json',
]);

// Matches static ES imports/exports and dynamic import() calls with literal string specifiers.
const IMPORT_SPEC_RE = /(?:(?:import|export)\s+(?:[^'"\n]*?\s+from\s+)?|import\s*\(\s*)['"]([^'"]+)['"]/g;
// Matches explicit source paths checked by PackAll.ts (`shouldRunServerCompiler` / `shouldRebuildModelFlagSources`).
const PACK_SOURCE_LITERAL_RE = /['"]((?:src|tools)\/[A-Za-z0-9_./-]+\.ts)['"]/g;

const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '');

/** Splits a unified git diff patch into per-file sections with their normalized a/ and b/ target paths. */
export function parsePatchSections(patchText: string): PatchSection[] {
  const lines = patchText.split(/\r?\n/);
  const sections: PatchSection[] = [];
  let cur: { paths: Set<string>; lines: string[] } | null = null;
  const flush = () => {
    if (cur) sections.push({ paths: [...cur.paths].sort(), text: cur.lines.join('\n') });
    cur = null;
  };
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      flush();
      cur = { paths: new Set(), lines: [line] };
      const m = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      if (m) {
        cur.paths.add(norm(m[1]!));
        cur.paths.add(norm(m[2]!));
      }
      continue;
    }
    if (!cur) continue;
    cur.lines.push(line);
    if (line.startsWith('--- a/')) cur.paths.add(norm(line.slice(6).trim()));
    else if (line.startsWith('+++ b/')) cur.paths.add(norm(line.slice(6).trim()));
  }
  flush();
  return sections;
}

function readImportsMap(engineDir: string): Record<string, string> {
  const pkgPath = join(engineDir, 'package.json');
  if (!existsSync(pkgPath)) return {};
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { imports?: Record<string, string> };
    return pkg.imports && typeof pkg.imports === 'object' ? pkg.imports : {};
  } catch {
    return {};
  }
}

function resolveEngineSpecifier(
  engineDir: string,
  fromRelToEngine: string,
  spec: string,
  importsMap: Record<string, string>,
): string | null {
  let rawTarget: string | null = null;
  if (spec.startsWith('./') || spec.startsWith('../')) {
    rawTarget = posix.normalize(posix.join(posix.dirname(fromRelToEngine), spec));
  } else if (spec.startsWith('#')) {
    for (const [pattern, target] of Object.entries(importsMap)) {
      if (pattern.endsWith('/*') && target.endsWith('/*')) {
        const prefix = pattern.slice(0, -1);
        if (spec.startsWith(prefix)) {
          const rest = spec.slice(prefix.length);
          rawTarget = posix.normalize(target.slice(0, -1) + rest).replace(/^\.\//, '');
          break;
        }
      } else if (pattern === spec) {
        rawTarget = posix.normalize(target).replace(/^\.\//, '');
        break;
      }
    }
  }
  if (!rawTarget || rawTarget.startsWith('..')) return null;
  const stem = rawTarget.replace(/\.(?:[cm]?js|tsx?)$/, '');
  for (const cand of [rawTarget, `${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${stem}.mjs`, `${stem}/index.ts`]) {
    if (existsSync(join(engineDir, cand))) return cand;
  }
  return null;
}

function walkTsFiles(dir: string, baseDir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(abs, baseDir, out);
    else if (entry.isFile() && /\.(?:[cm]?ts|tsx|[cm]?js)$/.test(entry.name)) {
      out.push(norm(relative(baseDir, abs)));
    }
  }
  return out;
}

/**
 * Walks the transitive import and source-reference closure of `vendor/rs-sdk/server/engine/tools/pack/`.
 * Returns paths relative to `vendorDir` (e.g. `server/engine/src/io/Packet.ts`), or `null` when the pack
 * entrypoint is missing so callers fail closed.
 */
export function collectPackClosure(vendorDir: string): Set<string> | null {
  const engineDir = join(vendorDir, 'server', 'engine');
  const buildEntry = join(engineDir, 'tools', 'pack', 'Build.ts');
  if (!existsSync(buildEntry)) return null;

  const importsMap = readImportsMap(engineDir);
  const packToolFiles = walkTsFiles(join(engineDir, 'tools', 'pack'), engineDir);
  const queue = packToolFiles.length ? [...packToolFiles] : ['tools/pack/Build.ts'];
  const seenEngineRel = new Set<string>();

  while (queue.length > 0) {
    const rel = queue.shift()!;
    if (seenEngineRel.has(rel)) continue;
    const abs = join(engineDir, rel);
    if (!existsSync(abs)) continue;
    seenEngineRel.add(rel);
    const text = readFileSync(abs, 'utf8');
    for (const m of text.matchAll(IMPORT_SPEC_RE)) {
      const target = resolveEngineSpecifier(engineDir, rel, m[1]!, importsMap);
      if (target && !seenEngineRel.has(target)) queue.push(target);
    }
    if (rel.startsWith('tools/pack/')) {
      for (const m of text.matchAll(PACK_SOURCE_LITERAL_RE)) {
        const lit = norm(m[1]!);
        if (existsSync(join(engineDir, lit)) && !seenEngineRel.has(lit)) queue.push(lit);
      }
    }
  }

  const out = new Set<string>(ALWAYS_PACK_FILES);
  for (const rel of seenEngineRel) out.add(ENGINE_PREFIX + rel);
  return out;
}

/** True when a path relative to `vendor/rs-sdk` can influence packed asset output. */
export function isPackAffectingPath(vendorRelPath: string, closure: ReadonlySet<string>): boolean {
  const p = norm(vendorRelPath);
  if (ALWAYS_PACK_FILES.has(p)) return true;
  for (const pref of ALWAYS_PACK_PREFIXES) if (p.startsWith(pref)) return true;
  return closure.has(p);
}

function readGitlink(repoRoot: string): string {
  const r = Bun.spawnSync(['git', '-C', repoRoot, 'ls-tree', 'HEAD', 'vendor/rs-sdk'], {
    stdout: 'pipe',
    stderr: 'pipe',
    windowsHide: true,
  });
  return r.exitCode === 0 ? r.stdout.toString().trim() : '';
}

/** Computes the content-addressed engine pack cache key (`engine-pack-v3-<os>-<sha256>`). */
export function computePackCacheKey(opts: {
  repoRoot: string;
  os: string;
  gitlink?: string;
}): PackKeyResult {
  const repoRoot = resolve(opts.repoRoot);
  const vendorDir = join(repoRoot, 'vendor', 'rs-sdk');
  const patchFile = join(repoRoot, 'patches', 'rs-sdk-working.patch');
  const gitmodulesFile = join(repoRoot, '.gitmodules');

  const gitlink = opts.gitlink ?? readGitlink(repoRoot);
  const gitmodules = existsSync(gitmodulesFile) ? readFileSync(gitmodulesFile, 'utf8') : '';
  const patchText = existsSync(patchFile) ? readFileSync(patchFile, 'utf8') : '';

  const closure = collectPackClosure(vendorDir);
  const sections = parsePatchSections(patchText);
  const hasUnparsedSection = sections.some(s => s.paths.length === 0) || (patchText.trim().length > 0 && sections.length === 0);

  const hash = createHash('sha256');
  hash.update(`gitlink:${gitlink}\n`);
  hash.update(`gitmodules:${gitmodules}\n`);

  if (!closure || hasUnparsedSection) {
    hash.update('mode:full-patch\n');
    hash.update(patchText);
    const digest = hash.digest('hex');
    return {
      key: `engine-pack-v3-${opts.os}-${digest}`,
      hash: digest,
      mode: 'full-patch',
      matchedPatchFiles: ['*'],
    };
  }

  hash.update('mode:scoped-v1\n');
  const matchedPatchFiles: string[] = [];
  for (const section of sections) {
    if (section.paths.some(p => isPackAffectingPath(p, closure))) {
      matchedPatchFiles.push(section.paths[0]!);
      hash.update(section.text);
      hash.update('\n');
    }
  }
  const digest = hash.digest('hex');
  return {
    key: `engine-pack-v3-${opts.os}-${digest}`,
    hash: digest,
    mode: 'scoped',
    matchedPatchFiles: [...new Set(matchedPatchFiles)].sort(),
  };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: bun tools/pack-cache-key.ts [--os Linux|Windows] [--root <dir>] [--github-output]');
    process.exit(0);
  }
  const val = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const os = val('--os') ?? (process.platform === 'win32' ? 'Windows' : 'Linux');
  const repoRoot = val('--root') ?? resolve(import.meta.dir, '..');
  const res = computePackCacheKey({ repoRoot, os });
  console.log(`key=${res.key}`);
  console.log(`mode=${res.mode} matched=${res.matchedPatchFiles.length}`);
  if (argv.includes('--github-output') && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `key=${res.key}\nmode=${res.mode}\n`);
  }
}
