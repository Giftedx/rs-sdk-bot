// Content-addressed manifest for a route-chain seed run: captures every version tag, harness/patch/vendor digest,
// behavioral environment flag, segment definition signature, and per-segment loaded dependency digest so a later
// commit or branch can prove input identity in < 1 ms without re-running the chain.
import { createHash } from 'node:crypto';
import { SAVE_FINGERPRINT_VERSION } from '../../packages/core/src/player-save';
import { DEP_CACHE_VERSION, type Deps, type DepSource } from './dep-cache';

export const ROUTE_MANIFEST_FILE = 'route-manifest.json';
export const ROUTE_MANIFEST_VERSION = 1;

// Canonical comparable signature for a route-table segment entry (including companion accounts).
export const segmentSignature = (s: {
  script: string;
  args: readonly string[];
  pass: unknown;
  checkSaves?: unknown;
  timeoutMs?: number;
  preset?: string;
  companions?: readonly { suffix: string; preset?: string; presetConfig?: unknown }[];
}) =>
  JSON.stringify({
    script: s.script,
    args: s.args,
    pass: String(s.pass),
    checkSaves: s.checkSaves ? String(s.checkSaves) : null,
    timeoutMs: s.timeoutMs ?? null,
    preset: s.preset ?? null,
    companions: s.companions?.map(c => ({ suffix: c.suffix, preset: c.preset ?? null, presetConfig: c.presetConfig ?? null })) ?? null,
  });

export type SegmentManifest = {
  i: number;
  id: string;
  key: string;
  signature: string;
  caseHash: string;
  startFingerprint: string;
  endFingerprint: string | null;
  ticks: number | null;
  ok: boolean;
  depSource: DepSource;
  deps: Deps;
};

export type RouteManifest = {
  manifestVersion: typeof ROUTE_MANIFEST_VERSION;
  depCacheVersion: number;
  saveFingerprintVersion: number;
  route: string;
  seed: number;
  args: string;
  sets: string[];
  harness: Deps;
  sdkAndPatches: Deps;
  vendorTreeDigest: string;
  env: [string, string][];
  segments: SegmentManifest[];
  allDeps: Deps;
  inputHash: string;
};

function sortDeps(deps: Deps): Deps {
  const out: Deps = {};
  for (const k of Object.keys(deps).sort()) out[k] = deps[k]!;
  return out;
}

export function normalizeSets(sets: readonly string[]): string[] {
  const effective = new Map<string, string>();
  for (const kv of sets) {
    const eq = kv.indexOf('=');
    effective.set(eq >= 0 ? kv.slice(0, eq) : kv, kv);
  }
  return [...effective.values()].sort();
}

function normalizeEnv(env: readonly [string, string][]): [string, string][] {
  const effective = new Map<string, string>();
  for (const [k, v] of env) effective.set(k, v);
  return [...effective.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function buildRouteManifest(input: {
  route: string;
  seed: number;
  args?: string;
  sets?: readonly string[];
  harness: Deps;
  sdkAndPatches: Deps;
  vendorTreeDigest: string;
  env?: readonly [string, string][];
  segments: readonly SegmentManifest[];
}): RouteManifest {
  const sets = normalizeSets(input.sets ?? []);
  const env = normalizeEnv(input.env ?? []);
  const harness = sortDeps(input.harness);
  const sdkAndPatches = sortDeps(input.sdkAndPatches);
  const segments = input.segments.map(s => ({ ...s, deps: sortDeps(s.deps) }));
  const merged: Deps = { ...harness, ...sdkAndPatches };
  for (const seg of segments) {
    for (const [f, d] of Object.entries(seg.deps)) merged[f] = d;
  }
  const allDeps = sortDeps(merged);
  const payload = {
    manifestVersion: ROUTE_MANIFEST_VERSION,
    depCacheVersion: DEP_CACHE_VERSION,
    saveFingerprintVersion: SAVE_FINGERPRINT_VERSION,
    route: input.route,
    seed: input.seed,
    args: (input.args ?? '').trim(),
    sets,
    env,
    vendorTreeDigest: input.vendorTreeDigest,
    signatures: segments.map(s => [s.key, s.signature]),
    allDeps,
  };
  const inputHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 32);
  return {
    manifestVersion: ROUTE_MANIFEST_VERSION,
    depCacheVersion: DEP_CACHE_VERSION,
    saveFingerprintVersion: SAVE_FINGERPRINT_VERSION,
    route: input.route,
    seed: input.seed,
    args: (input.args ?? '').trim(),
    sets,
    harness,
    sdkAndPatches,
    vendorTreeDigest: input.vendorTreeDigest,
    env,
    segments,
    allDeps,
    inputHash,
  };
}

export type ManifestCheckTarget = {
  route: string;
  seed: number;
  args?: string;
  sets?: readonly string[];
  env?: readonly [string, string][];
  segmentSignatures: readonly { key: string; signature: string }[];
  harnessFiles: readonly string[];
  sdkPatchFiles: readonly string[];
  vendorTreeDigest?: string;
  // Set true only after proving vendor/rs-sdk submodule gitlink and all sdkPatchFiles match between candidate and target,
  // so git-blob lookups (which return '-' for paths inside a git submodule) pass for vendor/rs-sdk/ dep entries.
  vendorMatched?: boolean;
  digestOf: (relPath: string) => string;
};

export type ManifestMatchResult = { ok: true } | { ok: false; reason: string };

// Verifies whether a stored passing manifest is provably input-identical to `target`.
// Fails closed on any version mismatch, failed segment, added/removed harness or patch file,
// segment signature change, env/seed/arg difference, or differing file digest.
export function manifestMatches(manifest: RouteManifest | null | undefined, target: ManifestCheckTarget): ManifestMatchResult {
  if (!manifest || manifest.manifestVersion !== ROUTE_MANIFEST_VERSION) {
    return { ok: false, reason: 'manifest version mismatch' };
  }
  if (manifest.depCacheVersion !== DEP_CACHE_VERSION) {
    return { ok: false, reason: `depCacheVersion ${manifest.depCacheVersion} != ${DEP_CACHE_VERSION}` };
  }
  if (manifest.saveFingerprintVersion !== SAVE_FINGERPRINT_VERSION) {
    return { ok: false, reason: `saveFingerprintVersion ${manifest.saveFingerprintVersion} != ${SAVE_FINGERPRINT_VERSION}` };
  }
  if (manifest.route !== target.route) {
    return { ok: false, reason: `route ${manifest.route} != ${target.route}` };
  }
  if (manifest.seed !== target.seed) {
    return { ok: false, reason: `seed ${manifest.seed} != ${target.seed}` };
  }
  if (manifest.args !== (target.args ?? '').trim()) {
    return { ok: false, reason: `args mismatch` };
  }
  if (JSON.stringify(manifest.sets) !== JSON.stringify(normalizeSets(target.sets ?? []))) {
    return { ok: false, reason: `sets mismatch` };
  }
  if (JSON.stringify(manifest.env) !== JSON.stringify(normalizeEnv(target.env ?? []))) {
    return { ok: false, reason: `env mismatch` };
  }
  if (target.vendorTreeDigest !== undefined && manifest.vendorTreeDigest !== target.vendorTreeDigest) {
    return { ok: false, reason: `vendorTreeDigest mismatch` };
  }
  if (manifest.segments.length !== target.segmentSignatures.length || manifest.segments.length === 0) {
    return { ok: false, reason: `segment count ${manifest.segments.length} != ${target.segmentSignatures.length}` };
  }
  for (let i = 0; i < manifest.segments.length; i++) {
    const ms = manifest.segments[i]!;
    const ts = target.segmentSignatures[i]!;
    if (!ms.ok) return { ok: false, reason: `segment ${ms.key} did not pass` };
    if (ms.key !== ts.key || ms.signature !== ts.signature) {
      return { ok: false, reason: `segment signature changed at ${ts.key}` };
    }
  }
  const wantHarness = [...new Set(target.harnessFiles)].sort();
  const haveHarness = Object.keys(manifest.harness).sort();
  if (JSON.stringify(wantHarness) !== JSON.stringify(haveHarness)) {
    return { ok: false, reason: 'harness file set changed' };
  }
  const wantSdk = [...new Set(target.sdkPatchFiles)].sort();
  const haveSdk = Object.keys(manifest.sdkAndPatches).sort();
  if (JSON.stringify(wantSdk) !== JSON.stringify(haveSdk)) {
    return { ok: false, reason: 'sdk/patch file set changed' };
  }
  for (const [rel, expected] of Object.entries(manifest.allDeps)) {
    const actual = target.digestOf(rel);
    if (actual === expected) continue;
    if (target.vendorMatched && rel.startsWith('vendor/rs-sdk/') && actual === '-') continue;
    return { ok: false, reason: `file digest mismatch: ${rel}` };
  }
  return { ok: true };
}

// Checks whether a single segment from a manifest can be safely hydrated into the local dep-cache.
export function canHydrateSegment(
  manifest: RouteManifest | null | undefined,
  key: string,
  targetCaseHash: string,
  targetStartFingerprint: string,
  digestOf: (relPath: string) => string,
): SegmentManifest | null {
  if (!manifest || manifest.manifestVersion !== ROUTE_MANIFEST_VERSION) return null;
  if (manifest.depCacheVersion !== DEP_CACHE_VERSION || manifest.saveFingerprintVersion !== SAVE_FINGERPRINT_VERSION) return null;
  const seg = manifest.segments.find(s => s.key === key);
  if (!seg || !seg.ok) return null;
  if (seg.caseHash !== targetCaseHash || seg.startFingerprint !== targetStartFingerprint) return null;
  for (const [rel, expected] of Object.entries(seg.deps)) {
    if (digestOf(rel) !== expected) return null;
  }
  return seg;
}
