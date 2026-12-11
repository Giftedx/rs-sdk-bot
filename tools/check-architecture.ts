// Fast CI architectural invariant gate: blocks guard bypasses, duplicate window logic, orphan route scripts, and slow-banking regressions.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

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

const GUARD_DISABLE_RE = /\bprocess\.env\.(PRAYER_GUARD|EAT_GUARD|FLEE_GUARD|SESSION_HP_FLOOR)\s*(?:\?\?=|=)\s*['"]0['"]/;
const HAND_ROLLED_WINDOW_RE = /bank\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.shop\?\.isOpen|st(?:ate)?\??\.shop\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.trade\?\.isOpen/;
const SLOW_BANK_CALL_RE = /\bs\.bot\.(withdrawItem|depositItem|openBank|eatFood)\b/g;

function walkTsFiles(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
            if (entry === 'node_modules' || entry.startsWith('.')) continue;
            walkTsFiles(full, out);
        } else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
            out.push(full);
        }
    }
    return out;
}

const relPosix = (root: string, abs: string) => relative(root, abs).replace(/\\/g, '/');

export function checkArchitecture(rootDir = resolve(import.meta.dir, '..')): string[] {
    const errors: string[] = [];
    const scriptFiles = walkTsFiles(join(rootDir, 'scripts'));
    const workerFiles = walkTsFiles(join(rootDir, 'packages', 'workers', 'src'));
    const pkgFiles = walkTsFiles(join(rootDir, 'packages'));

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
