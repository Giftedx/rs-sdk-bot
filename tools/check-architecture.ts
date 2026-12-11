// Fast CI architectural invariant gate: blocks guard bypasses, duplicate window logic, orphan route scripts, slow-banking regressions and imports of scripts/*.ts shims.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

export const GUARD_DISABLE_ALLOWLIST: ReadonlySet<string> = new Set([
    'scripts/combat-quest-specialists.ts',
    'scripts/magic-specialist.ts',
    'scripts/ranged-specialist.ts',
    'scripts/thieving-specialist.ts',
]);

export const WINDOW_CANONICAL_FILES: ReadonlyArray<string> = [
    'packages/core/src/eat-guard.ts',
    'packages/core/src/sustain.ts',
    'packages/core/src/tick-burst.ts',
    'packages/core/src/prayer-guard/interactions.ts',
];

// The most inline item-count sums (a `reduce` that adds the `count` of each row) that each area of non-test code
// may hold. New code counts with packages/core/src/inventory-count.ts. Lower a cap when an area loses sums.
export const INLINE_COUNT_SUM_RATCHET: Readonly<Record<string, number>> = {
    'scripts': 132,
    'packages/practice': 70,
    'packages/workers': 27,
    'packages/core': 17,
    'packages/dashboard': 8,
    'tools': 5,
    'packages/fleet': 2,
    'packages/knowledge': 1,
    'packages/planner': 1,
};
export const INLINE_COUNT_SUM_RE = /\.reduce\(\s*\(\s*(\w+)\s*(?::[^,()]+)?,\s*(\w+)\s*(?::[^()]+)?\)\s*=>\s*[^;]{0,80}?\b\1\s*\+\s*\(?\s*\2\??\.count\b/g;
const countSumArea = (rel: string) => (rel.startsWith('packages/') ? rel.split('/').slice(0, 2).join('/') : rel.split('/')[0]!);

export const ROUTE_SLOW_BANK_RATCHET: Readonly<Record<string, number>> = {
    'scripts/route/arrows-own.ts': 3,
    'scripts/route/bronze-wire.ts': 5,
    'scripts/route/ensure-knife.ts': 5,
    'scripts/route/fm-unlock.ts': 3,
    'scripts/route/frem-ikov-misc-prep.ts': 14,
    'scripts/route/morytania-prep.ts': 21,
    'scripts/route/rune-axe.ts': 9,
    'scripts/route/smith-unlock.ts': 7,
    'scripts/route/steel-nails.ts': 10,
    'scripts/route/strict-imp-beads.ts': 1,
    'scripts/route/tbwt-agility-potion.ts': 3,
    'scripts/route/zoo-iron.ts': 1,
};

// scripts/*.ts files that only re-export a package module. Code imports the package module. The files stay because
// process command lines (swarm, fleet-agent, cloud-side, fleet-sync, pk, pk-squad), OUTSIDE_CATALOG and practice
// proof bindings name them.
export const SCRIPT_SHIMS: ReadonlyArray<string> = [
    'scripts/cloud-recovery.ts', 'scripts/cloud-side.ts', 'scripts/fleet-agent.ts', 'scripts/fleet-owner-claim.ts',
    'scripts/fleet-sync.ts', 'scripts/fleet-trade-settlement.ts', 'scripts/microbot-c-lifetime.ts', 'scripts/pk-squad.ts',
    'scripts/pk.ts', 'scripts/quest-sustain.ts', 'scripts/swarm.ts',
];

// Files that still import a shim, each with its cause. Remove an entry when its import moves to the package path.
export const SHIM_IMPORT_ALLOWLIST: ReadonlySet<string> = new Set([
    'packages/dashboard/alerts.test.ts', // dashboard owner; imports scripts/fleet-sync
    // packages/core/test/package-dag.test.ts refuses practice -> fleet edges; these reach swarm through scripts/swarm.ts.
    'packages/practice/src/session-recovery-proof.ts',
    'packages/practice/src/session-recovery-proof/boundary.ts',
    'packages/practice/src/session-recovery-proof/cases.ts',
    'packages/practice/src/swarm-recovery-chain.ts',
]);

const GUARD_DISABLE_RE = /\bprocess\.env\.(PRAYER_GUARD|EAT_GUARD|FLEE_GUARD|SESSION_HP_FLOOR)\s*(?:\?\?=|=)\s*['"]0['"]/;
const HAND_ROLLED_WINDOW_RE = /bank\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.shop\?\.isOpen|st(?:ate)?\??\.shop\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.trade\?\.isOpen/;
const SLOW_BANK_CALL_RE = /\bs\.bot\.(withdrawItem|depositItem|openBank|eatFood)\b/g;

function walkTsFiles(dir: string, out: string[] = [], tests: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
            if (entry === 'node_modules' || entry.startsWith('.')) continue;
            walkTsFiles(full, out, tests);
        } else if (entry.endsWith('.test.ts')) {
            tests.push(full);
        } else if (entry.endsWith('.ts')) {
            out.push(full);
        }
    }
    return out;
}

const RELATIVE_IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|mock\.module\s*\(\s*|import\s+)['"`](\.{1,2}\/[^'"`]+)['"`]/g;

// The relative import specifiers of `text` that resolve to a shim of SCRIPT_SHIMS.
function shimImports(rootDir: string, abs: string, text: string, shims: ReadonlySet<string>): string[] {
    const found: string[] = [];
    for (const m of text.matchAll(RELATIVE_IMPORT_RE)) {
        const spec = m[1]!;
        const target = relPosix(rootDir, resolve(dirname(abs), spec)).replace(/\.ts$/, '');
        if (shims.has(target)) found.push(spec);
    }
    return found;
}

const relPosix = (root: string, abs: string) => relative(root, abs).replace(/\\/g, '/');

export function checkArchitecture(rootDir = resolve(import.meta.dir, '..')): string[] {
    const errors: string[] = [];
    const testFiles: string[] = [];
    const scriptFiles = walkTsFiles(join(rootDir, 'scripts'), [], testFiles);
    const workerFiles = walkTsFiles(join(rootDir, 'packages', 'workers', 'src'));
    const pkgFiles = walkTsFiles(join(rootDir, 'packages'), [], testFiles);
    const toolFiles = walkTsFiles(join(rootDir, 'tools'), [], testFiles);

    // 1. No new guard bypasses outside scripts/measure and grandfathered specialists.
    for (const abs of [...scriptFiles, ...workerFiles]) {
        const rel = relPosix(rootDir, abs);
        if (rel.startsWith('scripts/measure/') || GUARD_DISABLE_ALLOWLIST.has(rel)) continue;
        const text = readFileSync(abs, 'utf8');
        const m = GUARD_DISABLE_RE.exec(text);
        if (m) errors.push(`${rel}: forbidden safety guard disable (${m[0]})`);
    }

    // 2. Canonical shared window predicates in packages/core/src.
    for (const rel of WINDOW_CANONICAL_FILES) {
        const abs = join(rootDir, rel);
        if (!existsSync(abs)) {
            errors.push(`${rel}: missing canonical window consumer`);
            continue;
        }
        const text = readFileSync(abs, 'utf8');
        if (!/from ['"]\.\.?\/windows['"]/.test(text)) {
            errors.push(`${rel}: must import window helper from packages/core/src/windows.ts`);
        }
        if (HAND_ROLLED_WINDOW_RE.test(text)) {
            errors.push(`${rel}: hand-rolled service window check duplicates windows.ts`);
        }
    }

    // 3. Every script in scripts/route/*.ts must be wired (referenced by stem in another non-test file).
    const allNonTestText = new Map<string, string>();
    for (const abs of [...scriptFiles, ...pkgFiles]) {
        allNonTestText.set(relPosix(rootDir, abs), readFileSync(abs, 'utf8'));
    }

    // Ratchet on inline item-count sums in each area: count with packages/core/src/inventory-count.ts.
    const countSums = new Map<string, number>();
    const countSumTexts: [string, string][] = [...allNonTestText, ...walkTsFiles(join(rootDir, 'tools')).map(abs => [relPosix(rootDir, abs), readFileSync(abs, 'utf8')] as [string, string])];
    for (const [rel, text] of countSumTexts) {
        const n = text.match(INLINE_COUNT_SUM_RE)?.length ?? 0;
        if (n) countSums.set(countSumArea(rel), (countSums.get(countSumArea(rel)) ?? 0) + n);
    }
    for (const [area, n] of countSums) {
        const cap = INLINE_COUNT_SUM_RATCHET[area] ?? 0;
        if (n > cap) errors.push(`${area}: ${n} inline item-count sums exceed ratchet cap ${cap}; use countById/countWhere/sumCounts of packages/core/src/inventory-count.ts`);
    }

    const routeDir = join(rootDir, 'scripts', 'route');
    const routeFiles = existsSync(routeDir)
        ? readdirSync(routeDir).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')).sort()
        : [];
    for (const file of routeFiles) {
        const rel = `scripts/route/${file}`;
        const stem = basename(file, '.ts');
        let referenced = false;
        for (const [otherRel, text] of allNonTestText) {
            if (otherRel === rel) continue;
            if (text.includes(stem)) { referenced = true; break; }
        }
        if (!referenced) errors.push(`${rel}: orphan scripts/route module not referenced by any caller`);

        // 4. Ratchet cap on slow single-item bank / eat calls in scripts/route/*.ts.
        const text = allNonTestText.get(rel) ?? readFileSync(join(routeDir, file), 'utf8');
        const count = text.match(SLOW_BANK_CALL_RE)?.length ?? 0;
        const cap = ROUTE_SLOW_BANK_RATCHET[rel] ?? 0;
        if (count > cap) {
            errors.push(`${rel}: slow s.bot bank/eat count ${count} exceeds ratchet cap ${cap}; use withdrawBatchFast/depositBatchFast/ensureBankOpen`);
        }
    }

    // 5. No file imports a scripts/*.ts shim: import the package module it re-exports.
    const shims = new Set(SCRIPT_SHIMS.map(s => s.replace(/\.ts$/, '')));
    for (const abs of [...scriptFiles, ...pkgFiles, ...toolFiles, ...testFiles]) {
        const rel = relPosix(rootDir, abs);
        if (SHIM_IMPORT_ALLOWLIST.has(rel) || SCRIPT_SHIMS.includes(rel)) continue;
        const text = allNonTestText.get(rel) ?? readFileSync(abs, 'utf8');
        for (const spec of shimImports(rootDir, abs, text, shims)) {
            errors.push(`${rel}: imports shim '${spec}'; import the package module it re-exports`);
        }
    }

    return errors;
}

if (import.meta.main) {
    const errors = checkArchitecture();
    if (errors.length) {
        for (const e of errors) console.error(`ARCH_FAIL ${e}`);
        process.exit(1);
    }
    console.log('check-architecture: ok');
}
