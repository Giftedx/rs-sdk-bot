// Fast CI architectural invariant gate: blocks guard bypasses, duplicate window logic, orphan route scripts, and slow-banking regressions in route scripts and workers.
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

// Per-file cap on slow single-item s.bot bank / eat calls in packages/workers/src. A file not listed has cap 0.
// Lower a cap when a file moves to the fast calls in packages/core/src/bank-fast.ts; never raise one.
export const WORKER_SLOW_BANK_RATCHET: Readonly<Record<string, number>> = {
    'packages/workers/src/bank-artisan/burst.ts': 7,
    'packages/workers/src/bank-artisan/cooking.ts': 20,
    'packages/workers/src/bank-artisan/crafting-production.ts': 11,
    'packages/workers/src/bank-artisan/crafting.ts': 19,
    'packages/workers/src/bank-artisan/firemaking.ts': 4,
    'packages/workers/src/bank-artisan/herblore-druids.ts': 18,
    'packages/workers/src/bank-artisan/herblore.ts': 4,
    'packages/workers/src/bank-artisan/magic.ts': 12,
    'packages/workers/src/bank-artisan/prayer.ts': 3,
    'packages/workers/src/bank-artisan/runtime.ts': 3,
    'packages/workers/src/bank-artisan/smithing.ts': 18,
    'packages/workers/src/combat/boss-minigame.ts': 7,
    'packages/workers/src/combat/chickens.ts': 5,
    'packages/workers/src/combat/gear.ts': 3,
    'packages/workers/src/combat/magic-own-curse.ts': 2,
    'packages/workers/src/combat/magic.ts': 7,
    'packages/workers/src/combat/melee-gather.ts': 12,
    'packages/workers/src/combat/ranged-dragons.ts': 3,
    'packages/workers/src/combat/ranged.ts': 11,
    'packages/workers/src/combat/special-mobs.ts': 15,
    'packages/workers/src/combat/survivability.ts': 3,
    'packages/workers/src/combat/tick-combat.ts': 5,
    'packages/workers/src/combat/trip-kit.ts': 1,
    'packages/workers/src/gather/fishing.ts': 2,
    'packages/workers/src/gather/foraging.ts': 11,
    'packages/workers/src/gather/mining.ts': 4,
    'packages/workers/src/gather/thieving.ts': 17,
    'packages/workers/src/gather/tools.ts': 2,
    'packages/workers/src/gather/woodcutting.ts': 15,
    'packages/workers/src/logistics/bank-all.ts': 1,
    'packages/workers/src/logistics/hub-bank.ts': 16,
    'packages/workers/src/logistics/inspect.ts': 1,
    'packages/workers/src/logistics/module.ts': 2,
    'packages/workers/src/logistics/recover.ts': 4,
    'packages/workers/src/logistics/specialist-supply.ts': 6,
    'packages/workers/src/logistics/stage-kit.ts': 3,
    'packages/workers/src/logistics/stage.ts': 6,
    'packages/workers/src/logistics/trade-helpers.ts': 12,
    'packages/workers/src/logistics/trade.ts': 19,
    'packages/workers/src/logistics/walk.ts': 9,
    'packages/workers/src/market/bank-runner.ts': 2,
    'packages/workers/src/market/ge-bulk.ts': 5,
    'packages/workers/src/market/ge-buy.ts': 7,
    'packages/workers/src/market/ge-sell.ts': 3,
    'packages/workers/src/market/shop-buy.ts': 15,
    'packages/workers/src/market/walk.ts': 3,
    'packages/workers/src/pvp/hunt-kits.ts': 3,
    'packages/workers/src/pvp/hunt.ts': 1,
    'packages/workers/src/pvp/pk-army.ts': 2,
    'packages/workers/src/pvp/pk-gang.ts': 2,
    'packages/workers/src/pvp/roam.ts': 3,
    'packages/workers/src/pvp/stage-kit.ts': 2,
    'packages/workers/src/pvp/standby.ts': 2,
    'packages/workers/src/pvp/wild-rules.ts': 3,
    'packages/workers/src/quest/cook-job.ts': 3,
    'packages/workers/src/quest/items-order.ts': 2,
    'packages/workers/src/quest/order.ts': 1,
    'packages/workers/src/quest/sweep-travel.ts': 4,
    'packages/workers/src/quest/sweep.ts': 4,
    'packages/workers/src/runecraft/bank-craft.ts': 2,
    'packages/workers/src/runecraft/carrier-bank.ts': 5,
    'packages/workers/src/runecraft/carrier-stage.ts': 2,
    'packages/workers/src/runecraft/carrier-start.ts': 2,
    'packages/workers/src/runecraft/shilo.ts': 1,
    'packages/workers/src/runecraft/strict-fire.ts': 7,
    'packages/workers/src/runecraft/supply.ts': 2,
    'packages/workers/src/shared/bank-staging.ts': 4,
    'packages/workers/src/shared/specialist-common.ts': 2,
};

const GUARD_DISABLE_RE = /\bprocess\.env\.(PRAYER_GUARD|EAT_GUARD|FLEE_GUARD|SESSION_HP_FLOOR)\s*(?:\?\?=|=)\s*['"]0['"]/;
const HAND_ROLLED_WINDOW_RE = /bank\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.shop\?\.isOpen|st(?:ate)?\??\.shop\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.trade\?\.isOpen/;
const SLOW_BANK_CALL_RE = /\bs\.bot\.(withdrawItem|depositItem|openBank|eatFood)\b/g;
const WORKER_SLOW_BANK_CALL_RE = /\bbot\.(withdrawItem|depositItem|openBank|eatFood)\b/g;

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

    // 5. Ratchet cap on slow single-item bank / eat calls in packages/workers/src.
    for (const abs of workerFiles) {
        const rel = relPosix(rootDir, abs);
        const text = allNonTestText.get(rel) ?? readFileSync(abs, 'utf8');
        const count = text.match(WORKER_SLOW_BANK_CALL_RE)?.length ?? 0;
        const cap = WORKER_SLOW_BANK_RATCHET[rel] ?? 0;
        if (count > cap) {
            errors.push(`${rel}: slow bot bank/eat count ${count} exceeds ratchet cap ${cap}; use openBankFast/depositFast/withdrawFast from packages/core/src/bank-fast.ts`);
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
