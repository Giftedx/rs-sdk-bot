// Fast CI architectural invariant gate: blocks guard bypasses, duplicate window logic, orphan route scripts, slow-banking regressions in route scripts and workers, imports of scripts/*.ts shims, and a new copy of a known parallel job.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { CAPABILITIES } from './capability-registry';
import { duplicateBodies, parallelCopiesAll, repoReader, sourceFiles, type Reader } from './capabilities';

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

// A prayer button that a script sends past the session's guard makes the guard leave the prayers to the script. A script
// asks the guard (protectSessionPrayer), holds it for its own buttons (holdSessionPrayer), or sends the button only with
// the guard off. One of these stands in the RAW_PRAYER_WINDOW lines up to the button. This list has the other buttons
// with the reason for each. Never raise a cap. The PvP fight (packages/workers/src/pvp/) holds the guard for its whole run.
export const RAW_PRAYER_WINDOW = 14;
export const RAW_PRAYER_BUTTONS: Readonly<Record<string, { cap: number; why: string }>> = {
    'packages/workers/src/bank-artisan/magic.ts': { cap: 1, why: 'the orb trip checks each state of its own protection' },
    'packages/workers/src/combat/cannon.ts': { cap: 3, why: 'the flicker of the cannon fight holds the guard, and the last button ends the fight' },
    'packages/workers/src/combat/prayer-flick.ts': { cap: 3, why: 'a flick worker that owns the prayer for its whole run' },
    'packages/workers/src/combat/slayer-training.ts': { cap: 1, why: 'the pulse holds the guard while it sends (createProtectPulse)' },
    'packages/workers/src/combat/special-mobs.ts': { cap: 2, why: 'the fire giant trips check each state of their own protection' },
    'scripts/agility-specialist.ts': { cap: 1, why: 'its callers send it only with the guard off' },
    'scripts/attack-specialist.ts': { cap: 2, why: 'the specialist run starts with the guard off' },
    'scripts/combat-quest-specialists.ts': { cap: 2, why: 'the specialist runs start with the guard off' },
    'scripts/generated/quest-chompybird.ts': { cap: 2, why: 'the wolf fight holds the guard (wolfHold)' },
    'scripts/generated/quest-herogloves-owned.ts': { cap: 1, why: 'the script plays one quest in a login of its own' },
    'scripts/generated/quest-magearena.ts': { cap: 1, why: 'Kolodion changes his attack style, so the script names the prayer and the guard only flicks it' },
    'scripts/generated/quest-mm.ts': { cap: 5, why: 'four run only with the guard off, and the demon fight holds the guard' },
    'scripts/generated/quest-viking.ts': { cap: 3, why: 'the Koschei fight holds the guard' },
    'scripts/magic-specialist.ts': { cap: 2, why: 'the specialist run starts with the guard off' },
    'scripts/ranged-specialist.ts': { cap: 3, why: 'the specialist run starts with the guard off' },
    'scripts/woodcutting-specialist.ts': { cap: 9, why: 'a timed specialist run with its own flick' },
};
export const PRAYER_BUTTON_RE = /\btype: 'togglePrayer'/;
export const PRAYER_GUARD_ASKED_RE = /\b(?:prayerGuardOn|guardOn|hasSessionPrayerGuard|managedExternally|holdSessionPrayer|holdPrayer)\(|\bPRAYER_GUARD\b/;
/** The lines (1-based) with a prayer button and no question to the guard close before it. */
export function rawPrayerLines(text: string): number[] {
    if (!text.includes("'togglePrayer'")) return [];
    const lines = text.split('\n'), out: number[] = [];
    for (let i = 0; i < lines.length; i++) {
        if (!PRAYER_BUTTON_RE.test(lines[i]!) || COMMENT_LINE_RE.test(lines[i]!)) continue;
        if (!lines.slice(Math.max(0, i - RAW_PRAYER_WINDOW), i + 1).some(l => !COMMENT_LINE_RE.test(l) && PRAYER_GUARD_ASKED_RE.test(l))) out.push(i + 1);
    }
    return out;
}

// The most inline item-count sums (a `reduce` that adds the `count` of each row) that each area of non-test code
// may hold. New code counts with packages/core/src/inventory-count.ts. Lower a cap when an area loses sums. A sum that
// multiplies each count by a price or a weight gives coins or points, not an item count, so it is not one of these.
export const INLINE_COUNT_SUM_RATCHET: Readonly<Record<string, number>> = {
    'scripts': 5,
    'packages/practice': 2,
    'packages/dashboard': 8,
    'tools': 4,
    'packages/fleet': 2,
    'packages/knowledge': 1,
    'packages/planner': 1,
};
export const INLINE_COUNT_SUM_RE = /\.reduce\(\s*\(\s*(\w+)\s*(?::[^,()]+)?,\s*(\w+)\s*(?::[^()]+)?\)\s*=>\s*[^;]{0,80}?\b\1\s*\+\s*\(?\s*\2\??\.count\b(?!(?:\s*(?:\?\?|-)\s*[\w.()[\]!?]+?\s*\))?\s*\*)/g;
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

// Per-file cap on bank closes that a walk follows (closeThenWalkLines) in scripts/ and packages/, outside scripts/measure/
// and packages/core/src/bank-trip.ts. A file not listed has cap 0. Never raise a cap: leave the bank with walkFromBank.
// microbot-bank-jobs.ts closes only when no walk follows, and items-order.ts closes with no wait before its gather walk.
export const CLOSE_THEN_WALK_RATCHET: Readonly<Record<string, number>> = {
    'packages/workers/src/quest/items-order.ts': 1,
    'scripts/microbot-bank-jobs.ts': 1,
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

// The copies of each job that the code audit found done in more than one place (PC-<n> entries of
// tools/capability-registry.ts, counted by tools/capabilities.ts parallelCopies). A cap can only go down: a new copy
// fails, and a removed copy fails until its cap is lowered to the new count.
export const PARALLEL_COPIES_RATCHET: Readonly<Record<string, number>> = {
    'PC-1': 3, 'PC-2': 12, 'PC-3': 6, 'PC-4': 2, 'PC-5': 2, 'PC-6': 3, 'PC-7': 2, 'PC-8': 3,
    'PC-9': 2, 'PC-10': 2, 'PC-11': 2, 'PC-12': 3, 'PC-13': 3, 'PC-14': 2, 'PC-15': 3, 'PC-16': 2,
    'PC-17': 8, 'PC-18': 6, 'PC-19': 7, 'PC-20': 3, 'PC-21': 1, 'PC-22': 5, 'PC-23': 6, 'PC-24': 11,
    'PC-25': 9, 'PC-26': 5, 'PC-27': 6, 'PC-28': 7, 'PC-29': 8, 'PC-30': 8,
};

// The ratchet errors of the parallel copies under rootDir.
export function parallelCopyErrors(
    rootDir: string,
    caps: Readonly<Record<string, number>> = PARALLEL_COPIES_RATCHET,
    shared?: { files: readonly string[]; read: Reader },
): string[] {
    const errors: string[] = [];
    const read = shared?.read ?? repoReader(rootDir), files = shared?.files ?? sourceFiles(rootDir);
    const entries = CAPABILITIES.filter(c => c.copies);
    const found = parallelCopiesAll(entries, files, read);
    for (const e of entries) {
        const cap = caps[e.id];
        if (cap === undefined) { errors.push(`${e.id}: no cap in PARALLEL_COPIES_RATCHET`); continue; }
        const where = found.get(e.id) ?? [];
        if (where.length > cap) errors.push(`${e.id} ${e.title}: ${where.length} copies exceed ratchet cap ${cap} (${where.join(', ')}); extend ${e.modules[0]} instead of adding a copy`);
        else if (where.length < cap) errors.push(`${e.id} ${e.title}: ${where.length} copies, below ratchet cap ${cap}; lower its cap in PARALLEL_COPIES_RATCHET to ${where.length}`);
    }
    return errors;
}

// The text that marks a test of the async Git claims, and the matchers that rule 11 keeps out of it.
const ASYNC_GIT_TEST_RE = /\b(?:\w+ClaimAsync|fleetGitWindowAsync)\(/;
const NESTED_TICK_MATCHER_RE = /\bawait expect\(.*\)\.(?:not\.)?(?:rejects|resolves)\b/;

// The function names whose body is copied in another file (tools/capabilities.ts duplicateBodies): `identical` for the
// same text, `near` for 85% of the same words. The lists can only shrink: a new copy fails, and a name that is no
// longer copied fails until it leaves the list. Rewrite with bun tools/check-architecture.ts --write-dup-baseline
// only after a merge of copies.
export const DUP_BODY_BASELINE_FILE = 'tools/duplicate-bodies.json';
export interface DupBaseline { identical: string[]; near: string[] }

export function duplicateBodyErrors(
    rootDir: string,
    baseline?: DupBaseline,
    shared?: { files: readonly string[]; read: Reader },
): string[] {
    const base = baseline ?? (JSON.parse(readFileSync(join(rootDir, DUP_BODY_BASELINE_FILE), 'utf8')) as DupBaseline);
    const found = duplicateBodies(shared?.files ?? sourceFiles(rootDir), shared?.read ?? repoReader(rootDir));
    const errors: string[] = [];
    for (const kind of ['identical', 'near'] as const) {
        const known = new Set(base[kind]);
        const now = new Map(found[kind].map(l => [l.slice(0, l.indexOf(':')), l]));
        for (const [name, line] of now) if (!known.has(name)) errors.push(`duplicate function body (${kind}) ${line}: call the existing function instead of copying it`);
        for (const name of known) if (!now.has(name)) errors.push(`duplicate function body (${kind}) ${name} is no longer copied: remove it from ${DUP_BODY_BASELINE_FILE}`);
    }
    return errors;
}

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

// Files that hand-roll a service window check from before rule 2 covered every file. Do not add to this list.
// loot-watch.ts reads `st?.ge` (any GE state), which windows.ts isServiceWindowOpen does not.
export const HAND_ROLLED_WINDOW_ALLOWLIST: ReadonlySet<string> = new Set([
    'packages/core/src/randomevents/loot-watch.ts',
]);

const GUARD_DISABLE_RE = /\bprocess\.env\.(PRAYER_GUARD|EAT_GUARD|FLEE_GUARD|SESSION_HP_FLOOR)\s*(?:\?\?=|=)\s*['"]0['"]/;
const HAND_ROLLED_WINDOW_RE = /bank\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.shop\?\.isOpen|st(?:ate)?\??\.shop\?\.isOpen\s*\|\|\s*st(?:ate)?\??\.trade\?\.isOpen/;
// A bank close that a walk follows: bot.closeBank and closeBankChecked wait a tick for the closed state, and so does a
// wait for that state after a direct close. walkFromBank (packages/core/src/bank-trip.ts) sends the close and the walk
// in the same tick. The scan skips blank lines, comments, log lines and waits for the closed state between the close
// and the walk. It does not count a close that the direct channel skips (a walk closes the bank by itself).
const CLOSE_CALL_RE = /(?:\.closeBank|\bcloseBankChecked|\bcloseBank)\s*\(/;
const DIRECT_CLOSE_RE = /type:\s*'closeModal'/;
const CLOSE_DEF_RE = /\bfunction\s+closeBank|\bcloseBank\w*\s*[:=]\s*(?:async\b|\()|async\s+closeBank\w*\s*\(/;
const DIRECT_SKIP_RE = /hasDirectChannel\(|\bdirectBank\b/;
const CLOSED_WAIT_RE = /\b(?:waitUntil|waitFor|waitTicks)\b.*(?:isOpen|modalOpen|mainModalId|closeTick)/;
const WALK_CALL_RE = /(?:^|[^\w.])(?:walk|walkTo|walkToTile|walkPath|walkFar|walkFarLegs|walkNoSpells|walkTarget|walkRoute|walkCorridor|travel|travelTo|goTo|go|toBank)\s*\(|\.(?:walkTo|walk|travel)\s*\(|\bsessionWalker\s*\(/;
const FUNCTION_START_RE = /^(?:export\s+)?(?:async\s+)?function\b|^(?:export\s+)?(?:const|let)\s+\w+\s*=\s*(?:async\s*)?\(/;
export function closeThenWalkLines(text: string): number[] {
    const lines = text.split('\n'), found: number[] = [];
    const comment = (l: string) => /^(?:\/\/|\/?\*)/.test(l);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!.trim();
        const direct = DIRECT_CLOSE_RE.test(line);
        if ((!direct && !CLOSE_CALL_RE.test(line)) || comment(line) || CLOSE_DEF_RE.test(line)) continue;
        if (DIRECT_SKIP_RE.test(line) || DIRECT_SKIP_RE.test(lines[i - 1] ?? '')) continue;
        let waited = false;
        for (let j = i + 1, seen = 0; j < lines.length && seen < 3; j++) {
            const next = lines[j]!.trim();
            if (CLOSED_WAIT_RE.test(next)) { waited = true; continue; }
            if (!next || comment(next) || /^}+[;)]*$/.test(next) || /^console\.log\(/.test(next)) continue;
            if (FUNCTION_START_RE.test(next) || /^}\s*else\b/.test(next) || /\b(?:walkFromBank|fromBank)\(/.test(next)) break;
            seen++;
            if (WALK_CALL_RE.test(next)) { if (!direct || waited) found.push(i + 1); break; }
            if (/\bawait\b|\breturn\b|\bthrow\b|\bbreak\b|\bcontinue\b/.test(next)) break;
        }
    }
    return found;
}

const SLOW_BANK_CALL_RE = /\bs\.bot\.(withdrawItem|depositItem|openBank|eatFood)\b/g;
const WORKER_SLOW_BANK_CALL_RE = /\bbot\.(withdrawItem|depositItem|openBank|eatFood)\b/g;

function walkRootFiles(dir: string, out: string[], tests: string[], jsFiles?: string[]): void {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const name = entry.name;
        if (entry.isDirectory()) {
            if (name === 'node_modules' || name.startsWith('.')) continue;
            walkRootFiles(join(dir, name), out, tests, jsFiles);
        } else if (name.endsWith('.test.ts')) {
            tests.push(join(dir, name));
        } else if (name.endsWith('.ts')) {
            out.push(join(dir, name));
        } else if (jsFiles && name.endsWith('.js')) {
            jsFiles.push(join(dir, name));
        }
    }
}

const RELATIVE_IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|mock\.module\s*\(\s*|import\s+)['"`](\.{1,2}\/[^'"`]+)['"`]/g;
const SHIM_STEMS = SCRIPT_SHIMS.map(s => basename(s, '.ts'));
const SHIM_HINT_RE = new RegExp(`\\b(?:${SHIM_STEMS.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:\\.ts)?['"\`]`);
const ROUTE_REF_RE = /route\/([^/\s'"`]+?)(?:\.ts\b|['"`])/g;
const COMMENT_LINE_RE = /^\s*(?:\/\/|\/?\*)/;
const WINDOW_IMPORT_RE = /from ['"]\.\.?\/windows['"]/;

// The relative import specifiers of `text` that resolve to a shim of SCRIPT_SHIMS.
function shimImports(rootDir: string, abs: string, text: string, shims: ReadonlySet<string>): string[] {
    if (!SHIM_HINT_RE.test(text)) return [];
    const found: string[] = [];
    for (const m of text.matchAll(RELATIVE_IMPORT_RE)) {
        const spec = m[1]!;
        const target = relPosix(rootDir, resolve(dirname(abs), spec)).replace(/\.ts$/, '');
        if (shims.has(target)) found.push(spec);
    }
    return found;
}

const relPosix = (root: string, abs: string) => relative(root, abs).replace(/\\/g, '/');

export function checkArchitecture(rootDir = resolve(import.meta.dir, '..'), preloadedText?: Map<string, string>): string[] {
    const errors: string[] = [];
    const testFiles: string[] = [];
    const scriptFiles: string[] = [];
    const pkgFiles: string[] = [];
    const toolFiles: string[] = [];
    const jsFiles: string[] = [];
    walkRootFiles(join(rootDir, 'scripts'), scriptFiles, testFiles, jsFiles);
    walkRootFiles(join(rootDir, 'packages'), pkgFiles, testFiles, jsFiles);
    walkRootFiles(join(rootDir, 'tools'), toolFiles, testFiles, jsFiles);

    const textByRel = preloadedText ?? new Map<string, string>();
    const readText = (abs: string, rel: string): string => {
        let t = textByRel.get(rel);
        if (t === undefined) {
            t = readFileSync(abs, 'utf8');
            textByRel.set(rel, t);
        }
        return t;
    };

    const scriptEntries: [string, string][] = [];
    const pkgEntries: [string, string][] = [];
    const toolEntries: [string, string][] = [];
    const workerEntries: [string, string][] = [];
    const capSourceRels: string[] = [];
    const relOfAbs = new Map<string, string>();

    for (const abs of scriptFiles) {
        const rel = relPosix(rootDir, abs);
        relOfAbs.set(abs, rel);
        scriptEntries.push([rel, readText(abs, rel)]);
        if (!rel.endsWith('.d.ts')) capSourceRels.push(rel);
    }
    for (const abs of pkgFiles) {
        const rel = relPosix(rootDir, abs);
        relOfAbs.set(abs, rel);
        const entry: [string, string] = [rel, readText(abs, rel)];
        pkgEntries.push(entry);
        if (rel.startsWith('packages/workers/src/')) workerEntries.push(entry);
        if (!rel.endsWith('.d.ts')) capSourceRels.push(rel);
    }
    for (const abs of toolFiles) {
        const rel = relPosix(rootDir, abs);
        relOfAbs.set(abs, rel);
        toolEntries.push([rel, readText(abs, rel)]);
        if (!rel.endsWith('.d.ts')) capSourceRels.push(rel);
    }
    for (const abs of jsFiles) {
        capSourceRels.push(relPosix(rootDir, abs));
    }
    capSourceRels.sort();

    // 1. No new guard bypasses outside scripts/measure and grandfathered specialists.
    for (const [rel, text] of scriptEntries) {
        if (rel.startsWith('scripts/measure/') || GUARD_DISABLE_ALLOWLIST.has(rel)) continue;
        if (!text.includes('process.env.')) continue;
        const m = GUARD_DISABLE_RE.exec(text);
        if (m) errors.push(`${rel}: forbidden safety guard disable (${m[0]})`);
    }
    for (const [rel, text] of workerEntries) {
        if (GUARD_DISABLE_ALLOWLIST.has(rel) || !text.includes('process.env.')) continue;
        const m = GUARD_DISABLE_RE.exec(text);
        if (m) errors.push(`${rel}: forbidden safety guard disable (${m[0]})`);
    }

    // 2. Canonical shared window predicates in packages/core/src: the consumers import windows.ts, and no file in
    // scripts/ or packages/ hand-rolls the service window check.
    for (const rel of WINDOW_CANONICAL_FILES) {
        const text = textByRel.get(rel);
        if (text === undefined) {
            errors.push(`${rel}: missing canonical window consumer`);
            continue;
        }
        if (!WINDOW_IMPORT_RE.test(text)) {
            errors.push(`${rel}: must import window helper from packages/core/src/windows.ts`);
        }
        if (text.includes('isOpen') && HAND_ROLLED_WINDOW_RE.test(text)) {
            errors.push(`${rel}: hand-rolled service window check duplicates windows.ts`);
        }
    }

    const windowCanonSet = new Set(WINDOW_CANONICAL_FILES);
    const countSums = new Map<string, number>();
    const routeRefs = new Map<string, string>(); // stem -> first caller rel, or '*' if >= 2 callers

    const scanNonTest = (rel: string, text: string, checkWindowAndClose: boolean) => {
        if (checkWindowAndClose) {
            if (rel !== 'packages/core/src/windows.ts' && !windowCanonSet.has(rel) && !HAND_ROLLED_WINDOW_ALLOWLIST.has(rel)) {
                if (text.includes('isOpen') && HAND_ROLLED_WINDOW_RE.test(text)) {
                    errors.push(`${rel}: hand-rolled service window check duplicates windows.ts`);
                }
            }
            if (text.includes('route/')) {
                const lines = text.split('\n');
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i]!;
                    if (!line.includes('route/') || COMMENT_LINE_RE.test(line)) continue;
                    ROUTE_REF_RE.lastIndex = 0;
                    let m: RegExpExecArray | null;
                    while ((m = ROUTE_REF_RE.exec(line)) !== null) {
                        const stem = m[1]!;
                        const prev = routeRefs.get(stem);
                        if (prev === undefined) routeRefs.set(stem, rel);
                        else if (prev !== rel) routeRefs.set(stem, '*');
                    }
                }
            }
            if (!rel.startsWith('scripts/measure/') && rel !== 'packages/core/src/bank-trip.ts'
                && (text.includes('closeBank') || text.includes('closeModal'))) {
                const at = closeThenWalkLines(text);
                const cap = CLOSE_THEN_WALK_RATCHET[rel] ?? 0;
                if (at.length > cap) errors.push(`${rel}: ${at.length} bank closes that a walk follows (lines ${at.join(', ')}) exceed ratchet cap ${cap}; leave the bank with walkFromBank or leaveBank of packages/core/src/bank-trip.ts`);
            }
        }
        if (!/^(?:tools|scripts\/measure|packages\/core\/src\/prayer-guard|packages\/workers\/src\/pvp)\//.test(rel)) {
            const at = rawPrayerLines(text), cap = RAW_PRAYER_BUTTONS[rel]?.cap ?? 0;
            if (at.length > cap) errors.push(`${rel}: ${at.length} prayer buttons past the prayer guard (lines ${at.join(', ')}) exceed cap ${cap}: they can end the protection of the guard; use protectSessionPrayer or holdSessionPrayer of packages/core/src/prayer-guard.ts`);
        }
        if (text.includes('.reduce(')) {
            const n = text.match(INLINE_COUNT_SUM_RE)?.length ?? 0;
            if (n) countSums.set(countSumArea(rel), (countSums.get(countSumArea(rel)) ?? 0) + n);
        }
    };

    for (const [rel, text] of scriptEntries) scanNonTest(rel, text, true);
    for (const [rel, text] of pkgEntries) scanNonTest(rel, text, true);
    for (const [rel, text] of toolEntries) scanNonTest(rel, text, false);

    for (const [area, n] of countSums) {
        const cap = INLINE_COUNT_SUM_RATCHET[area] ?? 0;
        if (n > cap) errors.push(`${area}: ${n} inline item-count sums exceed ratchet cap ${cap}; use countById/countWhere/sumCounts of packages/core/src/inventory-count.ts`);
    }

    // 3. Every script in scripts/route/*.ts must be wired: another non-test file names its path (route/<stem>.ts, or
    // route/<stem> before a quote) outside a comment line.
    const routeEntries = scriptEntries
        .filter(([rel]) => rel.startsWith('scripts/route/') && !rel.slice('scripts/route/'.length).includes('/'))
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const [rel, text] of routeEntries) {
        const stem = basename(rel, '.ts');
        const caller = routeRefs.get(stem);
        if (caller === undefined || caller === rel) {
            errors.push(`${rel}: orphan scripts/route module not referenced by any caller`);
        }

        // 4. Ratchet cap on slow single-item bank / eat calls in scripts/route/*.ts.
        const count = text.includes('s.bot.') ? (text.match(SLOW_BANK_CALL_RE)?.length ?? 0) : 0;
        const cap = ROUTE_SLOW_BANK_RATCHET[rel] ?? 0;
        if (count > cap) {
            errors.push(`${rel}: slow s.bot bank/eat count ${count} exceeds ratchet cap ${cap}; use withdrawBatchFast/depositBatchFast/ensureBankOpen`);
        }
    }

    // 5. No file imports a scripts/*.ts shim: import the package module it re-exports.
    const shims = new Set(SCRIPT_SHIMS.map(s => s.replace(/\.ts$/, '')));
    const checkShim = (abs: string, rel: string, text: string) => {
        if (SHIM_IMPORT_ALLOWLIST.has(rel) || shims.has(rel.replace(/\.ts$/, ''))) return;
        for (const spec of shimImports(rootDir, abs, text, shims)) {
            errors.push(`${rel}: imports shim '${spec}'; import the package module it re-exports`);
        }
    };
    for (const abs of scriptFiles) { const rel = relOfAbs.get(abs)!; checkShim(abs, rel, textByRel.get(rel)!); }
    for (const abs of pkgFiles) { const rel = relOfAbs.get(abs)!; checkShim(abs, rel, textByRel.get(rel)!); }
    for (const abs of toolFiles) { const rel = relOfAbs.get(abs)!; checkShim(abs, rel, textByRel.get(rel)!); }
    for (const abs of testFiles) {
        const rel = relPosix(rootDir, abs);
        if (SHIM_IMPORT_ALLOWLIST.has(rel)) continue;
        checkShim(abs, rel, readText(abs, rel));
    }

    // 6. Ratchet cap on slow single-item bank / eat calls in packages/workers/src.
    for (const [rel, text] of workerEntries) {
        const count = text.includes('bot.') ? (text.match(WORKER_SLOW_BANK_CALL_RE)?.length ?? 0) : 0;
        const cap = WORKER_SLOW_BANK_RATCHET[rel] ?? 0;
        if (count > cap) {
            errors.push(`${rel}: slow bot bank/eat count ${count} exceeds ratchet cap ${cap}; use openBankFast/depositFast/withdrawFast from packages/core/src/bank-fast.ts`);
        }
    }

    // Shared reader for rules 8 & 9 backed by already-read source files.
    const fallbackRead = repoReader(rootDir);
    const sharedRead: Reader = (rel) => {
        const hit = textByRel.get(rel);
        if (hit !== undefined) return hit;
        return fallbackRead(rel);
    };
    const shared = { files: capSourceRels, read: sharedRead };

    // 8. Ratchet on the copies of known parallel jobs.
    errors.push(...parallelCopyErrors(rootDir, PARALLEL_COPIES_RATCHET, shared));

    // 9. Ratchet on duplicate function bodies (a fixture root with no baseline file skips it).
    if (existsSync(join(rootDir, DUP_BODY_BASELINE_FILE))) errors.push(...duplicateBodyErrors(rootDir, undefined, shared));

    // 10. Every non-test tools/ironman-*.ts tool is named in .claude/skills/ironman-hill-climb/SKILL.md or reference.md
    // so new Ironman measurement/audit/review tools cannot drift out of the hill-climb skill.
    const skillPath = join(rootDir, '.claude', 'skills', 'ironman-hill-climb', 'SKILL.md');
    if (existsSync(skillPath)) {
        const refPath = join(rootDir, '.claude', 'skills', 'ironman-hill-climb', 'reference.md');
        const skillText = readFileSync(skillPath, 'utf8') + (existsSync(refPath) ? `\n${readFileSync(refPath, 'utf8')}` : '');
        for (const [rel] of toolEntries.filter(([r]) => /^tools\/ironman-[^/]+\.ts$/.test(r)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
            if (!skillText.includes(rel)) {
                errors.push(`${rel}: Ironman tool is not named in .claude/skills/ironman-hill-climb/SKILL.md or reference.md`);
            }
        }
    }

    // 11. A test of the async Git claims awaits a promise before a matcher reads it. The .rejects and .resolves matchers
    // of bun:test run a nested event-loop tick, and on Linux that tick loses the pipe events of the Git children beside it.
    for (const abs of testFiles) {
        const rel = relPosix(rootDir, abs), text = readText(abs, rel);
        if (ASYNC_GIT_TEST_RE.test(text) && NESTED_TICK_MATCHER_RE.test(text)) {
            errors.push(`${rel}: await expect(promise).rejects or .resolves beside async Git children; use rejection() of packages/core/test/fixtures/rejection.ts, or await the promise first`);
        }
    }

    return errors;
}

if (import.meta.main) {
    if (process.argv.includes('--write-dup-baseline')) {
        const root = resolve(import.meta.dir, '..');
        const found = duplicateBodies(sourceFiles(root), repoReader(root));
        const names = (l: string[]) => l.map(x => x.slice(0, x.indexOf(':')));
        writeFileSync(join(root, DUP_BODY_BASELINE_FILE), `${JSON.stringify({ identical: names(found.identical), near: names(found.near) }, null, 1)}\n`);
        console.log(`check-architecture: wrote ${DUP_BODY_BASELINE_FILE} (${found.identical.length} identical, ${found.near.length} near)`);
        process.exit(0);
    }
    const root = resolve(import.meta.dir, '..');
    const allTs: string[] = [];
    const allTests: string[] = [];
    walkRootFiles(join(root, 'scripts'), allTs, allTests);
    walkRootFiles(join(root, 'packages'), allTs, allTests);
    walkRootFiles(join(root, 'tools'), allTs, allTests);
    const preloaded = new Map<string, string>();
    const paths = [...allTs, ...allTests];
    const texts = await Promise.all(paths.map(p => Bun.file(p).text()));
    for (let i = 0; i < paths.length; i++) preloaded.set(relPosix(root, paths[i]!), texts[i]!);
    const errors = checkArchitecture(root, preloaded);
    if (errors.length) {
        for (const e of errors) console.error(`ARCH_FAIL ${e}`);
        process.exit(1);
    }
    console.log('check-architecture: ok');
}
