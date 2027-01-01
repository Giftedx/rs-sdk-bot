import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { executionContext, executionWait } from '../../vendor/rs-sdk/sdk/execution-context';
import { gateSoloWorker } from '../../packages/core/src/ironman-ground';
import { assertStageGuards, assertStageProfile, PLAN_ACCOUNT_ENV, stageProfile, STAGE_GUARDS, usePlanAccount } from './plan-stages';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { equipmentObserved, setEquipmentObserved } from '../../packages/core/src/container-observation';
import { forceOut, openHooks, settleTargets, type OpenBotOptions } from '../../packages/core/src/bot';
import { deathRecords, deathRecoveries } from '../../packages/core/src/bot/monitors';
import { deathRecord } from '../../packages/core/src/death-recovery';
import type { Session } from '../../packages/core/src/inprocess';
import type { LogoutProof } from '../../packages/core/src/session-lifecycle';
import { confirmedLogout, leaveCombat } from '../../packages/core/src/combat-end';
import { logout } from '../../packages/core/src/logout';
import { unwrapGuarded, workerExecution } from '../../packages/core/src/worker-execution';
import { failedRunEnd } from '../../packages/practice/src/supervise';
import { ROUTE_PREWARM_BUDGET_MS, canShareLiveSession, ensureLiveRouteServiceAndPrewarm, installLiveStepArgvGetter, liveStageEnv, releaseCheckEnv, restoreInProcessEnv, raiseLivePriority, runnerFailureResult, stageOverrunLine, stageTickCounter } from './live-runner';
import { failedStageOf, failedStageVerdict } from '../../packages/core/src/ironman-accounts';
import { classifyLiveEnd } from '../../packages/fleet/src/live-repair';
import { abortFlagPath } from './live-flags';
import { ROW_DEATH_ENV } from './repeat-failure';
import { analyzeLiveStatus, shouldAbortForAnomalies } from './live-watch';
import {
    liveHold, livePair, PARTNER_CANNOT_SERVE, PARTNER_KIT_MISSING, PARTNER_PRESTAGE_LOOKAHEAD, partnerPrestages, prestageNoRoute,
    prestageStageEnv, prestageVerdict, stageAlt,
} from './owner-hold';
import {
    closeLentDialog, adoptStopRoute,
    borrowSession,
    openRoutedSession,
    parseStatusView,
    resolveInProcessStep,
    rowItemsSatisfied,
    run as runPlanRow,
    runStepInProcess,
    diedBefore, leftBy, settleForOfflineWait,
    statusFileFor,
    questOver, type AccountView,
} from './plan-row-live';
import { LATE_QUEST_STEPS, planRowInfo, planStageForRow, planStages, stageGameplay, type RowStep } from './plan-stages';
import { safeEscapeCombat, safeSettleSessions, type RunnerContext } from './session-safety';

const ROOT = resolve(import.meta.dir, '..', '..');

function makeFakeSession(opts: {
    endedPromise?: Promise<{ reason: string }>;
    onDirect?: (action: unknown) => Promise<{ success: boolean; message: string }>;
    onClose?: () => Promise<void>;
    questJournalReady?: boolean;
    /** The skills that the session shows, as name and XP. */
    skills?: Record<string, number>;
} = {}) {
    let resolveEnd!: (e: { reason: string }) => void;
    const ended = opts.endedPromise ?? new Promise<{ reason: string }>(r => { resolveEnd = r; });
    const tickCbs = new Set<() => void>();
    const directCalls: unknown[] = [];
    let closeCalls = 0;
    let releaseCalls = 0;

    const sdk = {
        sendClickDialog: async () => ({ success: true }),
        clickDialogByText: async () => ({ success: true }),
        getState: () => ({
            player: { x: 3222, z: 3218, worldX: 3222, worldZ: 3218, level: 0, combatLevel: 3, runEnergy: 100 },
            skills: Object.keys(opts.skills ?? {}).map(name => ({ name })),
            inventory: [],
            equipment: [],
            quests: opts.questJournalReady ? [{ name: 'Rune Mysteries Quest', stage: 0 }] : [],
        }),
        getSkill: () => ({ name: 'Hitpoints', baseLevel: 10, level: 10, experience: 1154 }),
        getSkillXp: (name: string) => opts.skills?.[name] ?? 0,
        getInventory: () => [],
        getEquipment: () => [],
    };
    const client = {
        ingame: opts.questJournalReady === true,
        ifType: () => ({ colour: opts.questJournalReady ? 0x00f800 : 0xff0000 }),
        ifMutable: () => true,
        interfaces: {
            release() {
                releaseCalls++;
            },
        },
    };

    const real = {
        name: 'IrnBru',
        ended,
        sdk,
        client,
        bot: { originalBot: true },
        onTick(cb: () => void) {
            tickCbs.add(cb);
            return () => tickCbs.delete(cb);
        },
        tick() {
            return 1;
        },
        async direct(action: unknown) {
            directCalls.push(action);
            if (opts.onDirect) return opts.onDirect(action);
            if ((action as { type?: string } | null)?.type === 'clickComponent') {
                resolveEnd({ reason: 'logged-out' });
            }
            return { success: true, message: 'ok' };
        },
        async close() {
            closeCalls++;
            if (opts.onClose) return opts.onClose();
        },
        emitTick() {
            for (const cb of [...tickCbs]) cb();
        },
    };

    return {
        session: real as unknown as Session,
        resolveEnd,
        tickCbs,
        directCalls,
        getCloseCalls: () => closeCalls,
        getReleaseCalls: () => releaseCalls,
    };
}

describe('Ironman live owner hold', () => {
    const row = { account: 'IronKilt', script:'scripts/ironman-live-run/live-runner.ts', enabled: true };
    const clear = () => null;
    const listed = () => ({ side: 'local', server: 'rs-sdk-demo.fly.dev' });
    const enabled = () => JSON.stringify({ jobs: [row] });

    test('the chain and direct command use unambiguous account names', () => {
        expect(livePair([])).toEqual({ account: 'IrnBru', alt: 'Mightyrod' });
        expect(livePair(['--resume', '--account', row.account, '--alt', 'Partner'])).toEqual({ account: row.account, alt: 'Partner' });
        for (const args of [['--account'], ['--alt', '--resume'], ['--account', 'Iron Kilt'],
            ['--account=IronKilt'],['--account', 'Other', '--account', row.account]]) {
            expect(() => livePair(args)).toThrow();
        }
    });

    test('the Shield of Arrav stage takes its own partner, every other partner stage the --alt', () => {
        const run = livePair(['--account', row.account, '--alt', 'Mightyrod', '--arrav-alt', 'Kiltlifter']);
        expect(run).toEqual({ account: row.account, alt: 'Mightyrod', arravAlt: 'Kiltlifter' });
        expect(livePair(['--account', row.account])).toEqual({ account: row.account, alt: 'Mightyrod' });
        expect(() => livePair(['--arrav-alt'])).toThrow();
        expect(() => livePair(['--arrav-alt', 'Kilt lifter'])).toThrow();
        const stages = planStages();
        const arrav = stages.filter(s => s.altRole === 'arrav');
        expect(arrav.map(s => s.args?.[1])).toEqual(['qp-free-early']);
        expect(stageAlt(arrav[0]!, 'Mightyrod', 'Kiltlifter')).toBe('Kiltlifter');
        expect(stageAlt(arrav[0]!, 'Mightyrod')).toBe('Mightyrod');
        const hero = stages.find(s => s.args?.[1] === 'heroes-quest')!;
        expect(stageAlt(hero, 'Mightyrod', 'Kiltlifter')).toBe('Mightyrod');
        expect(stageAlt(stages[0]!, 'Mightyrod', 'Kiltlifter')).toBeUndefined();
    });

    test('the Heroes partner is staged from two stages before its stage, by name, with the prepare flag', () => {
        const stages = planStages();
        const at = stages.findIndex(s => s.args?.[1] === 'heroes-quest');
        const hero = stages[at]!;
        const want = [{ stageId: hero.id, alt: 'Mightyrod', argv: ['scripts/generated/quest-hero.ts', 'Mightyrod', '--prepare-helper'] }];
        expect(partnerPrestages(stages, at - PARTNER_PRESTAGE_LOOKAHEAD, 'Mightyrod', 'Kiltlifter')).toEqual(want);
        expect(partnerPrestages(stages, at, 'Mightyrod', 'Kiltlifter')).toEqual(want);
        expect(partnerPrestages(stages, at - PARTNER_PRESTAGE_LOOKAHEAD - 1, 'Mightyrod', 'Kiltlifter')).toEqual([]);
        expect(partnerPrestages(stages, at + 1, 'Mightyrod', 'Kiltlifter')).toEqual([]);
        // The Arrav row stages its own partner, the --arrav-alt, with the Phoenix part.
        const arrav = stages.findIndex(s => s.altRole === 'arrav');
        expect(partnerPrestages(stages, arrav, 'Mightyrod', 'Kiltlifter')).toEqual([
            { stageId: stages[arrav]!.id, alt: 'Kiltlifter', argv: ['scripts/generated/quest-arrav.ts', 'Kiltlifter', '--prepare-helper'] },
        ]);
    });

    test('a passed Arrav pre-stage keeps the main logged in into the pair quest; a failed one does not', () => {
        const arrav = planStages().find(s => s.altRole === 'arrav')!;
        expect(arrav.altPrepEnv).toEqual({ ARRAV_HELPER_READY: '1' });
        expect(prestageStageEnv(arrav, 0, 'RESULT ok qp=0 phoenix-ready half=1 key=1')).toEqual({ ARRAV_HELPER_READY: '1' });
        expect(prestageStageEnv(arrav, 1, 'RESULT fail helper needs 20 coins for Baraek (held=0)')).toEqual({});
        expect(prestageStageEnv(arrav, -1, 'spawn failed')).toEqual({});
        const hero = planStages().find(s => s.args?.[1] === 'heroes-quest')!;
        expect(prestageStageEnv(hero, 0, 'RESULT ok hero-helper staged at=2780,3198')).toEqual({});
        const ready = 'RESULT ok hero-helper staged at=2780,3198 sideRoom=1 key=1 exitTele=1';
        expect(prestageStageEnv(hero, 0, ready)).toEqual({ HERO_HELPER_ASSIST: '1' });
        expect(prestageStageEnv(hero, 0, ready.replace('exitTele=1', 'exitTele=0'))).toEqual({ HERO_HELPER_ASSIST: '1' });
        expect(prestageStageEnv(hero, 1, ready)).toEqual({});
        expect(prestageStageEnv(hero, 0, ready.replace('at=2780,3198', 'at=2781,3198'))).toEqual({});
        for (const key of ['sideRoom', 'key'])
            expect(prestageStageEnv(hero, 0, ready.replace(key + '=1', key + '=0'))).toEqual({});
    });

    test('a pre-stage stops the run only when the partner lacks its kit', () => {
        expect(prestageVerdict(0, 'RESULT ok hero-helper staged at=2780,3198')).toEqual({ block: false, reason: 'partner staged' });
        const kit = prestageVerdict(1, `RESULT fail ${PARTNER_KIT_MISSING} ["Fire Wave or Fire Blast runes for 10 casts"] xp=`);
        expect(kit).toEqual({ block: true, reason: 'partner kit missing ["Fire Wave or Fire Blast runes for 10 casts"]' });
        expect(prestageVerdict(1, 'RESULT fail route-service timeout').block).toBe(false);
        expect(prestageVerdict(-1, 'spawn failed').block).toBe(false);
    });

    // The live MoreHaggis plan-19-qp-free-early pre-stage of Mightyrod (logs/MoreHaggis/*.partner-prestage.log).
    const noRouteLog = [
        'START 2780 3198 0',
        'QUEST_RETRY {"kind":"walk","label":"reldo 1 approach","attempt":2,"tick":22,"at":"2782,3197,0"}',
        'WALK_NO_ROUTE {"from":{"x":2782,"z":3197,"level":0},"to":{"x":3209,"z":3495,"level":0},"ms":280,"budgetMs":15000,"bank":true,"coins":270}',
        'QUEST_CORRIDOR_ROUTE {"label":"reldo 1 approach","to":{"x":3209,"z":3495},"ok":false,"reason":"precondition","at":{"x":2782,"z":3197,"level":0}}',
        'RESULT fail walk reldo 1 approach: quest corridor exhausted bounded retries; the routed walk to its start did not arrive  xp= at=2782,3197,0 ticks=21 hpMin=99',
        '',
    ].join('\n');

    test('a pre-stage stops the run before the stage when the partner has no route from its tile', () => {
        expect(prestageNoRoute(noRouteLog)).toBe('no route from 2782,3197,0 to 3209,3495,0');
        expect(prestageVerdict(1, noRouteLog)).toEqual({ block: true, reason: 'partner no route from 2782,3197,0 to 3209,3495,0' });
        expect(prestageStageEnv(planStages().find(s => s.altRole === 'arrav')!, 1, noRouteLog)).toEqual({});
        // The partner moved on after the walk with no route: the stage's own partner run starts somewhere else.
        const movedOn = noRouteLog.replace('at=2782,3197,0', 'at=3210,3490,0');
        expect(prestageNoRoute(movedOn)).toBeNull();
        expect(prestageVerdict(1, movedOn).block).toBe(false);
        // A run that passed after a walk with no route is not refused.
        expect(prestageVerdict(0, noRouteLog.replace(/^RESULT fail.*$/m, 'RESULT ok phoenix-ready half=1 key=1')).block).toBe(false);
    });

    test('a pre-stage stops the run when the partner quest state rules it out', () => {
        const refused = prestageVerdict(1, `${PARTNER_CANNOT_SERVE} ["Shield of Arrav complete"]\nRESULT fail ${PARTNER_CANNOT_SERVE} ["Shield of Arrav complete"] xp= at=2782,3197,0`);
        expect(refused).toEqual({ block: true, reason: 'partner cannot serve ["Shield of Arrav complete"]' });
    });

    test('the reserved login needs one explicit enabled assignment in either role', () => {
        for (const jobs of [[], [row, row], [{ ...row, enabled: false }], [{ ...row, enabled: 'true' }],
            [{ ...row, script: '' }], [{ ...row, account: 'Iron_Kilt' }], [{}]]) {
            const config = () => JSON.stringify({ jobs });
            expect(liveHold('ironkilt', undefined, config, clear)).toContain('held');
            expect(liveHold('Other', 'IRONKILT', config, clear)).toContain('held');
        }
        expect(liveHold(row.account, undefined, () => '{', clear)).toContain('cannot read');
        expect(liveHold(row.account, undefined, () => { throw Error('missing'); }, clear)).toContain('cannot read');
        expect(liveHold('IronHaggis', undefined, () => '{', clear)).toBeNull();
    });

    test('stop files take priority and changes are observed between retries', () => {
        let allowed = true;
        const config = () => allowed ? enabled() : JSON.stringify({ jobs: [] });
        expect(liveHold(row.account, 'Partner', config, clear, listed)).toBeNull();
        for (const name of ['all', 'swarm', 'ironman-chain', row.account, 'Partner']) {
            expect(liveHold(row.account, 'Partner', config, n => n === name ? 'stop-' + name : null, listed)).toContain('stop-' + name);
        }
        allowed = false;
        expect(liveHold(row.account, 'Partner', config, clear, listed)).toContain('held');
    });

    test('the reserved login must be a local live account in the fleet owner list', () => {
        const config = () => JSON.stringify({ jobs: [row] });
        expect(liveHold(row.account, undefined, config, clear, listed)).toBeNull();
        for (const owner of [() => undefined, () => ({ side: 'cloud', server: 'rs-sdk-demo.fly.dev' }),
            () => ({ side: 'local', server: 'localhost' })]) {
            expect(liveHold(row.account, undefined, config, clear, owner)).toContain('register-owner.ts --account IronKilt');
        }
        expect(liveHold(row.account, undefined, config, clear, () => { throw Error('bad'); })).toContain('cannot read the fleet owner list');
        expect(liveHold('IronHaggis', 'Partner', config, clear, () => undefined)).toBeNull();
    });
});

describe('Druidic Ritual combat logout', () => {
    const at = { worldX: 3029, worldZ: 3312, level: 0, combat: { inCombat: false, lastDamageTick: -1 } };
    const cow = { id: 81, name: 'Cow', x: 3029, z: 3311, index: 77, distance: 1,
        hp: null, targetIndex: 32768 + 3, inCombat: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    test('a second cow targeting us before its first hit forces a real retreat, dead and unrelated targets do not', async () => {
        for (const npc of [cow, { ...cow, hp: 0 }, { ...cow, targetIndex: 32768 + 4 }, { ...cow, optionsWithIndex: [] }]) {
            const { session } = makeFakeSession();
            let walked = false;
            Object.assign(session.client!, { selfSlot: 3 });
            session.sdk.getState = () => ({
                player: at, nearbyNpcs: walked ? [] : [{ ...cow, hp: 0, index: 76 }, npc], skills: [], inventory: [],
            }) as any;
            await safeEscapeCombat(session, { leaveFn: (s, deps) => leaveCombat(s, {
                ...deps, log: () => {},
                pathLength: (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)),
                walk: async () => { walked = true; return true; },
            }) });
            expect(walked).toBe(npc === cow);
        }
    });
    // The Shilo Village row ends at its bank a few ticks after the last hit on the road, and the banker faces the player. A
    // teleport there sent the next row off from Camelot, 158 ticks away.
    test('an account that was hit and has no attacker near stays where it is, and a real danger still moves it', async () => {
        const banker = { id: 494, name: 'Banker', x: 2852, z: 2953, index: 77, distance: 2, hp: null, targetIndex: 32768 + 3, inCombat: true,
            optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }, { text: 'Bank', opIndex: 3 }] };
        const spider = { ...banker, id: 134, name: 'Poison spider', optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const moves = async (npcs: any[], player: any = {}, combat: any = {}) => {
            const inputs: string[] = [];
            const { session } = makeFakeSession({ onDirect: async (action: any) => { inputs.push(action.type); return { success: true, message: 'sent' }; } });
            Object.assign(session.client!, { selfSlot: 3 });
            Object.assign(session, { tick: () => 100 });
            session.sdk.getState = () => ({ player: { ...at, worldX: 2852, worldZ: 2955, hp: 91, maxHp: 99, ...player,
                combat: { inCombat: true, targetType: 'none', targetIndex: -1, lastDamageTick: 89, ...combat } }, nearbyNpcs: npcs, skills: [], inventory: [] }) as any;
            await safeEscapeCombat(session, { leaveFn: async () => { inputs.push('leave'); return true as any; } });
            return inputs.includes('leave');
        };
        expect(await moves([])).toBe(false);
        expect(await moves([banker])).toBe(false);
        expect(await moves([{ ...spider, targetIndex: -1 }])).toBe(false);
        expect(await moves([spider])).toBe(true);
        expect(await moves([{ ...spider, targetIndex: -1 }], {}, { targetType: 'npc', targetIndex: 77 })).toBe(true);
        expect(await moves([{ ...spider, targetIndex: -1 }], { hp: 40 })).toBe(true);
        expect(await moves([], { hp: 40 }, { inCombat: false, lastDamageTick: -1 })).toBe(false);
        expect(await moves([], { worldX: 3100, worldZ: 3560 })).toBe(true);
        expect(await moves([], {}, { targetType: 'player', targetIndex: 9 })).toBe(true);
    });
    // A tripwire of Tirannwn and the poison of the Underground Pass took the Hitpoints below half with no attacker near. The
    // teleport then cost the whole pass again, about 1,100 ticks.
    test('a trap or poison that took the Hitpoints below half moves nobody', async () => {
        const guard = { id: 9, name: 'Guard', x: 2852, z: 2953, index: 77, distance: 5, hp: null, targetIndex: -1, inCombat: true,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const moves = async (npcs: any[], poisonHit: boolean) => {
            const inputs: string[] = [];
            const { session } = makeFakeSession({ onDirect: async (action: any) => { inputs.push(action.type); return { success: true, message: 'sent' }; } });
            Object.assign(session.client!, { selfSlot: 3 });
            Object.assign(session, { tick: () => 100, [Symbol.for('rs-sdk.hpFloor')]: { poisonHit: () => poisonHit } });
            session.sdk.getState = () => ({ player: { ...at, worldX: 2217, worldZ: 3163, hp: 47, maxHp: 99,
                combat: { inCombat: true, targetType: 'none', targetIndex: -1, lastDamageTick: 96 } }, nearbyNpcs: npcs, skills: [], inventory: [] }) as any;
            await safeEscapeCombat(session, { leaveFn: async () => { inputs.push('leave'); return true as any; } });
            return inputs.includes('leave');
        };
        expect(await moves([], false)).toBe(false);
        expect(await moves([{ ...guard, inCombat: false }], false)).toBe(false);
        expect(await moves([guard], true)).toBe(false);
        expect(await moves([guard], false)).toBe(true);
    });
    // The skeletons of the Wilderness course held the logout for 197 ticks: no tile of their ground is out of their reach.
    test('an account beside the skeletons of the Wilderness course climbs the rocks and stays there', async () => {
        const skeleton = { id: 92, name: 'Skeleton', x: 2993, z: 3944, index: 77, distance: 1, hp: null, targetIndex: 32768 + 3, inCombat: true,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const run = async (combat: object) => {
            const inputs: string[] = [], pos = { ...at, worldX: 2994, worldZ: 3945, hp: 80, maxHp: 99, combat: { inCombat: true, targetType: 'npc', targetIndex: 77, lastDamageTick: 99, ...combat } };
            const { session } = makeFakeSession({ onDirect: async (action: any) => {
                inputs.push(action.type);
                if (action.type === 'interactLoc' && action.locId === 2328) pos.worldZ = 3933;
                return { success: true, message: 'sent' };
            } });
            Object.assign(session.client!, { selfSlot: 3 });
            session.sdk.getState = () => ({ player: pos, nearbyNpcs: [skeleton], skills: [], inventory: [] }) as any;
            await safeEscapeCombat(session, { leaveFn: async () => { inputs.push('leave'); return { left: true } as any; } });
            return { z: pos.worldZ, left: inputs.includes('leave') };
        };
        expect(await run({})).toEqual({ z: 3933, left: false });
        // A player follows over the rocks, so that fight still needs the run.
        expect(await run({ targetType: 'player', targetIndex: 9 })).toEqual({ z: 3933, left: true });
    });
    test('a second attack during the logout gets a second escape, and the last windows only press', async () => {
        const { session } = makeFakeSession();
        let escapes = 0;
        const windows: boolean[] = [];
        const press = (async (_a: unknown, _ms: number, o: { interrupt?: () => boolean }) => { windows.push(!!o.interrupt); return o.interrupt?.() ? 'interrupted' : 'timeout'; }) as any;
        await confirmedLogout(session, { press, tries: 4, quietTicks: 1, onAttack: { targeted: () => true, escape: async () => { escapes++; } } });
        expect(windows).toEqual([true, true, false, false]);
        expect(escapes).toBe(2);
    });
    for (const reason of ['logged-out', 'disconnected', 'timeout']) test(`new target interrupts the first click window and preserves ${reason}`, async () => {
        const events: string[] = [];
        let targeted = false;
        const fake = makeFakeSession({ onDirect: async () => {
            events.push('press');
            if (events.length === 1) {
                targeted = true;
                setImmediate(() => { for (const cb of [...fake.tickCbs]) cb(); });
            } else if (reason !== 'timeout') fake.resolveEnd({ reason });
            return { success: true, message: 'sent' };
        } });
        Object.assign(fake.session.client!, { selfSlot: 3 });
        fake.session.sdk.getState = () => ({ player: at, nearbyNpcs: targeted ? [cow] : [] }) as any;
        const recorded: string[] = [];
        Object.assign(fake.session, { lifecycle: { record: (_: string, outcome: string) => recorded.push(outcome) } });
        const ok = await safeSettleSessions([fake.session], true, 'wait-offline logout', {
            escape: async () => { if (targeted) { events.push('escape'); targeted = false; } },
            confirmLogout: (s, opts) => confirmedLogout(s, { ...opts,
                press: (adapter, ms, options) => {
                    if (reason === 'timeout' && events.length > 1) {
                        events.push('timeout');
                        return Promise.resolve('timeout');
                    }
                    return logout(adapter, ms, { ...options, lockstep: true });
                } }),
            settleFn: async ([s], _, __, opts) => await opts!.logout!(s!) === 'logged-out',
        });
        expect(events).toEqual(reason === 'timeout' ? ['press', 'escape', 'timeout', 'timeout', 'timeout'] : ['press', 'escape', 'press']);
        expect(recorded).toEqual([reason]);
        expect(ok).toBe(reason === 'logged-out');
    });
});

describe('Track 2B: borrowSession', () => {
    test('a concurrent and later settlement both retain the failed logout', async () => {
        const { session } = makeFakeSession({ questJournalReady: true });
        let calls = 0;
        const close = () => safeSettleSessions([session], true, 'row boundary', {
            escape: async () => {}, settleFn: async () => { calls++; return false; },
        });
        expect(await Promise.all([close(), close()])).toEqual([false, false]);
        expect(await close()).toBe(false);
        expect(calls).toBe(1);
    });
    test('a guard stop settles only the owner and a handoff cannot sign its logout receipt', () => {
        const { session } = makeFakeSession({ questJournalReady: true });
        Object.assign(session, { lifecycle: { record() {} } });
        const loan = borrowSession(session);
        try {
            expect(settleTargets([session, loan.session])).toHaveLength(1);
            expect(settleTargets([loan.session, session])[0]).toBe(session);
            expect(settleTargets([loan.session])[0]).toBe(loan.session);
            expect(loan.session.lifecycle).toBeUndefined();
            expect(session.lifecycle).toBeDefined();
        } finally { loan.cleanup(); }
    });
    test('isolates workerExecution.bind overrides, unsubs ticks on cleanup, and defers logout', async () => {
        const fake = makeFakeSession();
        const existingTick = () => {};
        fake.session.onTick(existingTick);

        const borrowed = borrowSession(fake.session, { logoutComponentId: 2458 });
        const execLog = () => {};
        const exec = workerExecution(execLog);
        exec.bind(borrowed.session);

        expect(typeof borrowed.session.onTick).toBe('function');
        // Real session keeps its original sdk reference when a local override is written on proxy.
        const origSdk = fake.session.sdk;
        (borrowed.session as unknown as { sdk: unknown }).sdk = { mocked: true };
        expect(fake.session.sdk).toBe(origSdk);
        expect((borrowed.session as unknown as { sdk: { mocked?: boolean } }).sdk.mocked).toBe(true);

        // Logout click resolves borrowed.ended without calling real.direct.
        const logoutRes = await borrowed.session.direct({ type: 'clickComponent', componentId: 2458 } as never) as { success?: boolean };
        expect(logoutRes.success).toBe(true);
        const endEvt = await borrowed.session.ended;
        expect(endEvt.reason).toBe('logged-out');
        expect(fake.directCalls.length).toBe(0);

        // Normal actions forward to real.direct; close() is deferred without closing real.
        await borrowed.session.direct({ type: 'noop' } as never);
        expect(fake.directCalls.length).toBe(1);
        await borrowed.session.close();
        expect(fake.getCloseCalls()).toBe(0);
        (borrowed.session as unknown as { client: { interfaces: { release: () => void } } }).client.interfaces.release();
        expect(fake.getReleaseCalls()).toBe(0);
        expect(borrowed.realEnded()).toBe(false);

        let stepTickCount = 0;
        borrowed.session.onTick(() => { stepTickCount++; });
        fake.session.onTick(() => {}); // +1 real listener still present
        (fake.session as unknown as { emitTick: () => void }).emitTick();
        expect(stepTickCount).toBe(1);

        borrowed.cleanup();
        (fake.session as unknown as { emitTick: () => void }).emitTick();
        expect(stepTickCount).toBe(1);
        expect(fake.tickCbs.has(existingTick)).toBe(true);

        fake.resolveEnd({ reason: 'real-disconnect' });
        await fake.session.ended;
        await Promise.resolve();
        expect(borrowed.realEnded()).toBe(true);
    });

    test('detaches aborted real-tick executionContext stores for next-step handOver listeners', () => {
        const fake = makeFakeSession();
        const prevStepExec = workerExecution(() => {});
        prevStepExec.stop(new Error('step 1 ended'));

        const borrowed = borrowSession(fake.session, { logoutComponentId: 2458 });
        const nextStepExec = workerExecution(() => {});
        nextStepExec.bind(borrowed.session);

        // Register outside any store (like handOver's dynamic import), then fire real ticks inside prevStepExec.
        const seenStores: Array<unknown> = [];
        let stateOk = false;
        executionContext.exit(() => {
            borrowed.session.onTick(() => {
                seenStores.push(executionContext.getStore());
                stateOk = !!(borrowed.session.sdk.getState() as { player?: unknown } | undefined)?.player;
            });
        });

        prevStepExec.run(() => {
            (fake.session as unknown as { emitTick: () => void }).emitTick();
        });
        borrowed.cleanup();
        expect(seenStores).toEqual([undefined]);
        expect(stateOk).toBe(true);
    });

    test('filters pre-existing gameMessages and recentDialogs across borrowed steps on the same session', () => {
        const fake = makeFakeSession();
        const stData: Record<string, unknown> = {
            tick: 270,
            player: { worldX: 3222, worldZ: 3218, level: 0 },
            gameMessages: [
                { type: 0, text: 'Congratulations! Quest complete!', sender: '', tick: 269, observationId: 100 },
                { type: 0, text: 'Same-tick prior msg', sender: '', tick: 270, observationId: 101 },
            ],
            recentDialogs: [
                { interfaceId: 490, text: ['very grateful'], tick: 268, observationId: 99 },
            ],
        };
        (fake.session.sdk as { getState: () => unknown }).getState = () => stData;
        (fake.session as { tick: () => number }).tick = () => Number(stData.tick);

        const borrowed = borrowSession(fake.session, { logoutComponentId: 2458 });
        const initialView = borrowed.session.sdk.getState() as { gameMessages: unknown[]; recentDialogs: unknown[] };
        expect(initialView.gameMessages).toEqual([]);
        expect(initialView.recentDialogs).toEqual([]);

        (stData.gameMessages as unknown[]).push({ type: 0, text: 'Congratulations! Quest complete!', sender: '', tick: 350, observationId: 200 });
        (stData.recentDialogs as unknown[]).push({ interfaceId: 490, text: ['new quest page'], tick: 350, observationId: 201 });
        const afterView = borrowed.session.sdk.getState() as { gameMessages: Array<{ text: string }>; recentDialogs: Array<{ text: string[] }> };
        expect(afterView.gameMessages.map(m => m.text)).toEqual(['Congratulations! Quest complete!']);
        expect(afterView.recentDialogs.map(d => d.text)).toEqual([['new quest page']]);
        borrowed.cleanup();

        const restoredView = fake.session.sdk.getState() as { gameMessages: unknown[]; recentDialogs: unknown[] };
        expect(restoredView.gameMessages.length).toBe(3);
        expect(restoredView.recentDialogs.length).toBe(2);
    });

    test('preserves real client and sdk WeakMap identities across borrowSession and restores release on cleanup', () => {
        const fake = makeFakeSession();
        setEquipmentObserved(fake.session.client as object, true);
        const origSdk = fake.session.sdk as unknown as object;
        const origClient = fake.session.client as unknown as object;

        const borrowed = borrowSession(fake.session, { logoutComponentId: 2458 });
        expect(borrowed.session.client as unknown as object).toBe(origClient);
        expect(equipmentObserved(borrowed.session.client as object)).toBe(true);
        expect(unwrapGuarded(borrowed.session.sdk as unknown as object)).toBe(origSdk);

        (borrowed.session as unknown as { client: { interfaces: { release: () => void } } }).client.interfaces.release();
        expect(fake.getReleaseCalls()).toBe(0);

        borrowed.cleanup();
        (fake.session as unknown as { client: { interfaces: { release: () => void } } }).client.interfaces.release();
        expect(fake.getReleaseCalls()).toBe(1);
    });
});

describe('Track 2B: resolveInProcessStep', () => {
    test('resolves dispatcher aliases and preserves alt on co-op quests', async () => {
        const arrav = await resolveInProcessStep('scripts/aio-quester.ts arrav', 'Mightyrod');
        expect(arrav.script).toBe('scripts/generated/quest-arrav.ts');
        expect(arrav.args).toEqual(['Mightyrod']);

        const rm = await resolveInProcessStep('scripts/aio-quester.ts runemysteries CAP=6000');
        expect(rm.script).toBe('scripts/generated/quest-runemysteries.ts');
        expect(rm.env.CAP).toBe('6000');

        const cook = await resolveInProcessStep('scripts/aio-quester.ts cook-job hetty CAP=6000');
        expect(cook.script).toBe('scripts/aio-quester.ts');
        expect(cook.env.CAP).toBe('6000');
    });
});

test('offline respawn waits require a successful logout', async () => {
    const { session } = makeFakeSession();
    await expect(settleForOfflineWait({ settle: async () => false }, session, 'spawn')).rejects.toThrow('LOGOUT_UNCONFIRMED');
    await expect(settleForOfflineWait({ settle: async () => { throw Error('logout error'); } }, session, 'spawn')).rejects.toThrow('logout error');
    await settleForOfflineWait({ settle: async sessions => sessions?.[0] === session }, session, 'spawn');
});

test('the record of a death in the logout counts, wherever the account stands at the next login', async () => {
    const record = deathRecord({ tick: 243, at: { x: 3226, z: 3745, level: 0 }, pack: [{ id: 532, count: 9 }], worn: [] }, 'by=Skeleton#92 taken=83 hits=3', 126);
    const { session } = makeFakeSession(), { session: next } = makeFakeSession();
    setEquipmentObserved((next as unknown as { client: object }).client, true);
    await settleForOfflineWait({ settle: async () => { deathRecords.set(session, record); return true; } }, session, 'pray-finish');
    // Both logins stand at Lumbridge, so the tiles show nothing.
    expect(await diedBefore(next, leftBy(session))).toMatchObject({ record: { at: record.at, by: 'Skeleton#92', respawnHp: next.sdk.getSkill('Hitpoints')!.level, seen: 'at login' }, carried: new Map() });
    // A death before that logout was the result of a step: the row counted it there.
    await settleForOfflineWait({ settle: async () => true }, session, 'pray-finish');
    expect(await diedBefore(next, leftBy(session))).toBeUndefined();
});

test('a forced logout before an offline wait ends the row with the name that the controller holds', async () => {
    const { session } = makeFakeSession();
    const out = await forceOut(session, 'died', () => {}, 1);
    const end = await settleForOfflineWait({ settle: async () => false }, session, 'plan-66-dwarf-cannon').then(() => '', (e: Error) => e.message);
    expect(end).toBe(`PLAN_ROW_STOP_OVERDUE plan-66-dwarf-cannon: stop overdue: forced logout=${out}`);
    const repair = classifyLiveEnd({ reason: 'failed', result: `RESULT fail ${end}` });
    expect(failedStageVerdict(repair, [], [])?.act).toBe('hold');
    expect(failedStageVerdict(repair, ['--retry-repeat', 'plan-66-dwarf-cannon'], [])?.act).toBe('resume');
});

// An empty step host still switches unrelated local sessions to asynchronous status writes.
const globals = globalThis as { __rsBotHost?: Map<string, unknown>; __rsBotHostCurrent?: () => unknown };
const priorHost = globals.__rsBotHost;
const priorCurrent = globals.__rsBotHostCurrent;
afterAll(() => {
    if (!priorHost && globals.__rsBotHost?.size === 0) delete globals.__rsBotHost;
    if (!priorCurrent && !globals.__rsBotHost) delete globals.__rsBotHostCurrent;
});

describe('Track 2B: runStepInProcess', () => {
    test('handles finish(), process.exit(), and settle fallthrough with RESULT ok/fail', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'track2b-step-'));
        try {
            writeFileSync(join(tmpRoot, 'finish-ok.ts'), [
                "import { openBot, finish } from " + JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts')) + ";",
                "const s = await openBot('IrnBru');",
                "await finish([s], true, 'done finish');",
            ].join('\n'));
            writeFileSync(join(tmpRoot, 'exit-zero.ts'), [
                "import { openBot } from " + JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts')) + ";",
                "await openBot('IrnBru');",
                "console.log('RESULT ok exit-style');",
                "process.exit(0);",
            ].join('\n'));
            writeFileSync(join(tmpRoot, 'fallthrough-ok.ts'), [
                "import { openBot, settle } from " + JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts')) + ";",
                "const s = await openBot('IrnBru');",
                "await settle([s], true, 'ok');",
                "console.log('RESULT ok fallthrough');",
            ].join('\n'));
            writeFileSync(join(tmpRoot, 'fallthrough-fail.ts'), [
                "console.log('RESULT fail broken');",
            ].join('\n'));
            writeFileSync(join(tmpRoot, 'finishhook-sweep.ts'), [
                "import { executionContext } from " + JSON.stringify(join(ROOT, 'vendor', 'rs-sdk', 'sdk', 'execution-context.ts')) + ";",
                "import { finish, finishHooks, openBot } from " + JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts')) + ";",
                "finishHooks.set('irnbru', (ok, detail) => { void finish([], ok, detail); });",
                "const s = await openBot('IrnBru');",
                "await executionContext.exit(() => finish([s], true, 'sweep-done'));",
            ].join('\n'));

            const makeOpen = () => async () => makeFakeSession({ questJournalReady: true }).session;

            const profile = stageProfile(planStageForRow('thieve-knights')!, { STALL_TICKS: '1800', IRONMAN_ELIGIBLE: '1' });
            const worker = (env: Record<string, string>) => runStepInProcess({
                account: 'IrnBru', profile, step: { script: 'finish-ok.ts', args: [], env },
                open: makeOpen() as never, out: () => {}, root: tmpRoot,
            });
            const settings = JSON.parse(JSON.stringify(profile));
            await expect(worker({ ...settings, FLEE_GUARD: '0' })).rejects.toThrow('FLEE_GUARD');
            await expect(worker({ ...settings, IRONMAN_ELIGIBLE: '0' })).rejects.toThrow('IRONMAN_ELIGIBLE');
            expect((await worker({ ...settings, TARGET_COINS: '123' })).code).toBe(0);

            const r1 = await runStepInProcess({
                account: 'IrnBru',
                step: { script: 'finish-ok.ts', args: [], env: {} },
                open: makeOpen() as never,
                out: () => {},
                root: tmpRoot,
            });
            expect(r1.code).toBe(0);

            // A row adds this key after installing the step host. The next step copies enumerable keys.
            const previous = process.env.QUEST_CHAIN_NEXT;
            try {
                process.env.QUEST_CHAIN_NEXT = 'zombiequeen';
                expect(Object.fromEntries(Object.entries(process.env)).QUEST_CHAIN_NEXT).toBe('zombiequeen');
            } finally {
                if (previous === undefined) delete process.env.QUEST_CHAIN_NEXT;
                else process.env.QUEST_CHAIN_NEXT = previous;
            }

            const r2 = await runStepInProcess({
                account: 'IrnBru',
                step: { script: 'exit-zero.ts', args: [], env: {} },
                open: makeOpen() as never,
                out: () => {},
                root: tmpRoot,
            });
            expect(r2.code).toBe(0);
            expect(r2.result).toBe('RESULT ok script exit 0');

            const r3 = await runStepInProcess({
                account: 'IrnBru',
                step: { script: 'fallthrough-ok.ts', args: [], env: {} },
                open: makeOpen() as never,
                out: () => {},
                root: tmpRoot,
            });
            expect(r3.code).toBe(0);
            expect(r3.result).toBe('RESULT ok fallthrough');

            const r4 = await runStepInProcess({
                account: 'IrnBru',
                step: { script: 'fallthrough-fail.ts', args: [], env: {} },
                open: makeOpen() as never,
                out: () => {},
                root: tmpRoot,
            });
            expect(r4.code).toBe(1);
            expect(r4.result).toBe('RESULT fail broken');

            const realShared = makeFakeSession({ questJournalReady: true });
            const b1 = borrowSession(realShared.session, { logoutComponentId: 2458 });
            const r5 = await runStepInProcess({
                account: 'IrnBru',
                step: { script: 'finish-ok.ts', args: [], env: {} },
                open: (async () => b1.session) as never,
                out: () => {},
                root: tmpRoot,
            });
            b1.cleanup();
            expect(r5.code).toBe(0);
            expect(b1.realEnded()).toBe(false);
            expect(realShared.getCloseCalls()).toBe(0);

            const b2 = borrowSession(realShared.session, { logoutComponentId: 2458 });
            const r6 = await runStepInProcess({
                account: 'IrnBru',
                step: { script: 'fallthrough-ok.ts', args: [], env: {} },
                open: (async () => b2.session) as never,
                out: line => console.log(line),
                root: tmpRoot,
            });
            b2.cleanup();
            expect(r6.code).toBe(0);
            expect(b2.realEnded()).toBe(false);
            expect(realShared.getCloseCalls()).toBe(0);

            const r7 = await runStepInProcess({
                account: 'IrnBru',
                step: { script: 'finishhook-sweep.ts', args: [], env: {} },
                open: makeOpen() as never,
                out: () => {},
                root: tmpRoot,
            });
            expect(r7.result).toBe('RESULT ok sweep-done');
            expect(r7.code).toBe(0);
            expect(r7.output).not.toContain('WARN finish inside a bot host');

            // Unrewritten helper module reading process.argv (e.g. quest-lib.ts) must see inst.argv, not outer --account argv.
            const argvRoot = mkdtempSync(join(tmpdir(), 'track2b-argv-'));
            writeFileSync(join(argvRoot, 'helper-argv.ts'), [
                "import { openBot } from " + JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts')) + ";",
                "export async function runHelper() {",
                "  const seen = { isArray: Array.isArray(process.argv), a1: process.argv[1], a2: process.argv[2], a3: process.argv[3] };",
                "  await openBot(process.argv[2]!);",
                "  return seen;",
                "}",
            ].join('\n'));
            writeFileSync(join(argvRoot, 'step-uses-helper.ts'), [
                "import { runHelper } from " + JSON.stringify(join(argvRoot, 'helper-argv.ts')) + ";",
                "import { finish } from " + JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts')) + ";",
                "const seen = await runHelper();",
                "console.log('HELPER_SEEN ' + JSON.stringify(seen));",
                "await finish([], true, 'helper-argv');",
            ].join('\n'));
            installLiveStepArgvGetter();
            const prevOuterArgv = process.argv;
            process.argv = [prevOuterArgv[0]!, 'live-runner.ts', '--account', 'IronHaggis', '--resume'];
            let openedName = '';
            try {
                const lines: string[] = [];
                const r8 = await runStepInProcess({
                    account: 'IronHaggis',
                    step: { script: 'step-uses-helper.ts', args: ['--onion-first'], env: {} },
                    open: (async (name: string) => {
                        openedName = name;
                        return makeFakeSession({ questJournalReady: true }).session;
                    }) as never,
                    out: line => lines.push(line),
                    root: argvRoot,
                });
                expect(r8.code).toBe(0);
                expect(openedName).toBe('IronHaggis');
                const seenLine = lines.find(l => l.startsWith('HELPER_SEEN '))!;
                expect(JSON.parse(seenLine.slice('HELPER_SEEN '.length))).toEqual({
                    isArray: true,
                    a1: join(argvRoot, 'step-uses-helper.ts'),
                    a2: 'IronHaggis',
                    a3: '--onion-first',
                });
                expect(process.argv[1]).toBe('live-runner.ts');
                expect(process.argv[2]).toBe('--account');
            } finally {
                process.argv = prevOuterArgv;
                rmSync(argvRoot, { recursive: true, force: true });
            }
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    test('a stop on a pooled session reaches the step that borrows it now', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'track2b-stop-route-'));
        try {
            const bot = JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts'));
            writeFileSync(join(tmpRoot, 'first.ts'), [
                `import { openBot, finish } from ${bot};`,
                "const s = await openBot('IrnBru');",
                "await finish([s], true, 'first done');",
            ].join('\n'));
            writeFileSync(join(tmpRoot, 'second.ts'), [
                `import { openBot } from ${bot};`,
                "await openBot('IrnBru');",
                "console.log('SECOND_OPEN');",
                'await new Promise(() => {});',
            ].join('\n'));
            const fake = makeFakeSession({ questJournalReady: true });
            let realOpts: OpenBotOptions | undefined;
            let real: Session | null = null;
            let release = () => {};
            const open = (async (_name: string, o?: OpenBotOptions) => {
                real ??= await openRoutedSession(async ro => { realOpts = ro; return fake.session; }, o);
                release();
                release = adoptStopRoute(real, o);
                return borrowSession(real).session;
            }) as never;

            const first = await runStepInProcess({ account: 'IrnBru', step: { script: 'first.ts', args: [], env: {} }, open, out: () => {}, root: tmpRoot });
            expect(first.code).toBe(0);
            release();

            let opened!: () => void;
            const secondOpen = new Promise<void>(r => { opened = r; });
            const second = runStepInProcess({
                account: 'IrnBru', step: { script: 'second.ts', args: [], env: {} }, open, root: tmpRoot,
                out: l => { if (l === 'SECOND_OPEN') opened(); },
            });
            await secondOpen;
            // A stop of the live login has a limit, also where the step has its own answer to a stop.
            expect(realOpts!.stopLimit).toBe(true);
            void realOpts!.onStop!(fake.session, 'stop file');
            const outcome = await Promise.race([second.then(r => r.code), Bun.sleep(3000).then(() => 'still running')]);
            expect(outcome).not.toBe('still running');
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    test('a stop ends the step whose login still closes an old dialogue', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'track2b-stop-opening-'));
        try {
            writeFileSync(join(tmpRoot, 'step.ts'), [
                `import { openBot } from ${JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts'))};`,
                "await openBot('IrnBru');",
            ].join('\n'));
            const fake = makeFakeSession({ questJournalReady: true });
            let closing!: () => void;
            const closes = new Promise<void>(r => { closing = r; });
            // The connection is quiet: the dialogue stays open, and the click waits for a state that does not come.
            fake.session.sdk.getDialog = (() => ({ isOpen: true, options: [], isWaiting: false })) as never;
            fake.session.bot = { dismissBlockingUI: () => executionWait<void>(() => { closing(); return () => {}; }) } as never;
            let realOpts: OpenBotOptions | undefined;
            const open = (async (_name: string, o?: OpenBotOptions) => {
                const real = await openRoutedSession(async ro => { realOpts = ro; return fake.session; }, o);
                adoptStopRoute(real, o);
                await closeLentDialog(real);
                return borrowSession(real).session;
            }) as never;
            const step = runStepInProcess({ account: 'IrnBru', step: { script: 'step.ts', args: [], env: {} }, open, out: () => {}, root: tmpRoot });
            await closes;
            void realOpts!.onStop!(fake.session, 'tick stream stalled');
            expect(await Promise.race([step.then(() => 'ended'), Bun.sleep(3000).then(() => 'still running')])).toBe('ended');
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    test('an opening that never ends holds a quiet login for a short time only', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'track2b-stop-net-'));
        try {
            writeFileSync(join(tmpRoot, 'step.ts'), [
                `import { openBot } from ${JSON.stringify(join(ROOT, 'packages', 'core', 'src', 'bot.ts'))};`,
                "await openBot('IrnBru');",
            ].join('\n'));
            const run = async (reason: string): Promise<string> => {
                const fake = makeFakeSession({ questJournalReady: true });
                let opening!: (o?: OpenBotOptions) => void;
                const opens = new Promise<OpenBotOptions | undefined>(r => { opening = r; });
                const step = runStepInProcess({
                    account: 'IrnBru', step: { script: 'step.ts', args: [], env: {} }, out: () => {}, root: tmpRoot, stallOpeningMs: 50,
                    open: ((_name: string, o?: OpenBotOptions) => { opening(o); return new Promise(() => {}); }) as never,
                });
                void (await opens)!.onStop!(fake.session, reason);
                return Promise.race([step.then(() => 'ended'), Bun.sleep(1500).then(() => 'still running')]);
            };
            expect(await run('tick stream stalled: 24 s without a game tick')).toBe('ended');
            // Any other stop keeps the limit of a stop.
            expect(await run('stop file')).toBe('still running');
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    });
});

describe('Track 2B: plan-row-live zero extra receipt login', () => {
    test('reuses carried session with 0 openBot calls when row steps skip, and opens none when none carried', async () => {
        const account = `TestLoot_${Date.now().toString(36)}`;
        // The status file sits under a temporary root (statusRoot), never in the live status folder.
        const statusRoot = mkdtempSync(join(tmpdir(), 'track2b-receipt-'));
        const statusPath = statusFileFor(account, statusRoot);
        mkdirSync(join(statusPath, '..'), { recursive: true });
        writeFileSync(statusPath, JSON.stringify({
            name: account,
            quests: [{ name: 'Sea Slug Quest', state: 'complete' }],
            skills: [],
            inventory: [],
            bank: [],
        }));

        try {
            const carried = makeFakeSession({ questJournalReady: true }).session;
            let openCalls = 0;
            const ctx: RunnerContext = {
                account,
                alt: 'Mightyrod',
                portBase: 0,
                enginePort: 0,
                gatewayPort: 0,
                instance: 'test',
                discrepanciesFile: '',
                root: ROOT,
                stack: {} as never,
                startStack: (async () => ({}) as never) as never,
                stopStack: (async () => {}) as never,
                openBot: (async (name?: string, openOpts?: unknown) => {
                    const key = (name ?? account).toLowerCase();
                    const hook = openHooks.get(key);
                    if (hook) {
                        openHooks.delete(key);
                        try { return await hook(name ?? account, openOpts as never); }
                        finally { openHooks.set(key, hook); }
                    }
                    openCalls++;
                    return makeFakeSession({ questJournalReady: true }).session;
                }) as never,
                openQuest: (async () => { throw new Error('unused'); }) as never,
                settle: (async () => true) as never,
                setHpFloor: () => {},
                helpers: {} as never,
                presetUtil: {} as never,
            };

            const res1 = await runPlanRow(ctx, { row: 'sea-slug', session: carried, onLine: () => {}, statusRoot });
            expect(openCalls).toBe(0);
            expect(res1.session).toBe(carried);

            // Every step skipped and no session carried: the row ends offline, and its receipt reads the status file.
            const res2 = await runPlanRow(ctx, { row: 'sea-slug', onLine: () => {}, statusRoot });
            expect(openCalls).toBe(0);
            expect(res2).toMatchObject({ session: null, offline: true });
            // A caller that needs the session after the row (the practice chain's save snapshot) still gets one login.
            const res3 = await runPlanRow(ctx, { row: 'sea-slug', onLine: () => {}, statusRoot, needSession: true });
            expect(openCalls).toBe(1);
            expect(res3.session).not.toBeNull();

            // A step that needs a level is judged on the session: the status file of a practice world can miss the last row.
            const kitLines: string[] = [], before = process.env[PLAN_ACCOUNT_ENV];
            writeFileSync(statusPath, JSON.stringify({ name: account, quests: [], skills: [{ name: 'Fishing', xp: xpForLevel(80) }], inventory: [{ id: 995, count: 9_000 }], bank: [] }));
            try {
                usePlanAccount('HardRockCafe');
                const { session } = makeFakeSession({ questJournalReady: true, skills: { Fishing: xpForLevel(73) } });
                await runPlanRow(ctx, { row: 'imp-catcher', session: Object.assign(session, { name: account }), onLine: l => kitLines.push(l), statusRoot });
            } finally {
                if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
                else process.env[PLAN_ACCOUNT_ENV] = before;
            }
            expect(kitLines.filter(l => l.includes('FISH_KIT_ONLY')).join()).toContain(`Fishing ${xpForLevel(73)} XP < level 74`);

            // A step that checks owned item counts reads the carried session instead of stale status.json:
            // status holds 10 trout (333), while the live session holds 7 in pack + 2 in bank (9 < 10).
            const troutLines: string[] = [];
            const troutFlag = abortFlagPath(account);
            mkdirSync(dirname(troutFlag), { recursive: true });
            writeFileSync(statusPath, JSON.stringify({
                name: account,
                quests: [],
                skills: [{ name: 'Attack', xp: xpForLevel(99) }],
                inventory: Array.from({ length: 7 }, () => ({ id: 333, name: 'Trout', count: 1 })),
                bank: [{ id: 333, name: 'Trout', count: 3 }],
            }));
            const { session: troutSession } = makeFakeSession({ questJournalReady: false });
            const troutBaseState = troutSession.sdk.getState();
            const troutPack = Array.from({ length: 7 }, (_, slot) => ({ id: 333, name: 'Trout', count: 1, slot }));
            Object.assign(troutSession, {
                name: account,
                bankObservation: () => ({ generation: 1, items: [{ id: 333, name: 'Trout', count: 2 }] }),
            });
            Object.assign(troutSession.sdk, {
                getInventory: () => troutPack,
                getState: () => ({ ...troutBaseState, inventory: troutPack }),
            });
            setEquipmentObserved((troutSession as unknown as { client: object }).client, true);
            try {
                await runPlanRow(ctx, {
                    row: 'qp-troll-chain',
                    session: troutSession,
                    onLine: l => {
                        troutLines.push(l);
                        if (l.startsWith('STAGE_SUPPLY ')) writeFileSync(troutFlag, 'stopped');
                    },
                    statusRoot,
                }).catch(e => {
                    expect((e as Error).message).toContain('LIVE_ANOMALY_ABORT: stopped');
                });
            } finally {
                rmSync(troutFlag, { force: true });
            }
            expect(troutLines.filter(l => l.startsWith('PLAN_ROW_SKIP ') && l.includes('river-trout.ts'))).toEqual([]);
            expect(troutLines.some(l => l.startsWith('STAGE_SUPPLY '))).toBe(true);

            openCalls = 0;
            const startLines: string[] = [];
            const resStart = await runPlanRow(ctx, { row: 'start', onLine: l => startLines.push(l), statusRoot });
            expect(openCalls).toBe(1);
            expect(resStart.session).not.toBeNull();
            expect(startLines.filter(l => l.startsWith('SESSION_HANDOFF '))).toEqual(['SESSION_HANDOFF deferred=1']);
            expect(startLines.filter(l => l.startsWith('LOGOUT '))).toEqual([]);
        } finally {
            rmSync(statusRoot, { recursive: true, force: true });
        }
    });

    test('training step skips fletch-10-unlock on live session progress when status.json lags', async () => {
        const account = 'IronFletchSkipTest';
        const statusRoot = mkdtempSync(join(tmpdir(), 'plan-row-fletch-'));
        const statusPath = statusFileFor(account, statusRoot);
        try {
            mkdirSync(join(statusPath, '..'), { recursive: true });
            writeFileSync(statusPath, JSON.stringify({
                name: account,
                quests: [],
                skills: [{ name: 'Fletching', xp: 0 }],
                inventory: [],
                bank: [],
            }));
            const { session: fletchSession } = makeFakeSession({
                questJournalReady: true,
                skills: { Fletching: xpForLevel(10) },
            });
            Object.assign(fletchSession, { name: account });
            setEquipmentObserved((fletchSession as unknown as { client: object }).client, true);
            let openCalls = 0;
            const ctx: RunnerContext = {
                account,
                alt: 'Mightyrod',
                portBase: 0,
                enginePort: 0,
                gatewayPort: 0,
                instance: 'test',
                discrepanciesFile: '',
                root: ROOT,
                stack: {} as never,
                startStack: (async () => ({}) as never) as never,
                stopStack: (async () => {}) as never,
                openBot: (async () => { openCalls++; return fletchSession; }) as never,
                openQuest: (async () => { throw new Error('unused'); }) as never,
                settle: (async () => true) as never,
                setHpFloor: () => {},
                helpers: {} as never,
                presetUtil: {} as never,
            };
            const fletchLines: string[] = [];
            const resFletch = await runPlanRow(ctx, {
                row: 'fletch-10-unlock',
                session: fletchSession,
                onLine: l => fletchLines.push(l),
                statusRoot,
            });
            expect(openCalls).toBe(0);
            expect(resFletch.session).toBe(fletchSession);
            expect(fletchLines.some(l => l.startsWith('PLAN_ROW_IDLE '))).toBe(true);
            expect(fletchLines.find(l => l.startsWith('PLAN_ROW_DONE '))).toContain('"ran":0,"skipped":2');
        } finally {
            rmSync(statusRoot, { recursive: true, force: true });
        }
    });
});

// Stop test of the Slayer row at 10%, seed 7: the account died alone at the hellhounds and lost its purse. The row read
// the purse in the status file, ran no coin farm, and ended with `Slayer bank lacks fare and supply reserve`.
describe('the first decision of a row after a session with no confirmed logout', () => {
    const CHEESE = { id: 1985, count: 1 }, PURSE = { id: 995, count: 900_000 }, REACHED = 'the step has the session';
    const status = (inventory: { id: number; count: number }[]) => ({
        inventory, quests: [{ name: 'Waterfall Quest', state: 'complete' }], skills: [{ name: 'Thieving', xp: 13_034_431 }],
    });
    /** Plays `row` on a status file and a session with `pack`. It ends at the first step to run: at the start of the step with `stop`, else where the step takes its session. */
    const play = async (row: string, lastLogout: LogoutProof['state'], opts: {
        status: Record<string, unknown>; pack?: { id: number; count: number }[]; carried?: boolean; journal?: boolean; stop?: 'now' | 'login'; /** The error of the first login's step. */ firstEnd?: (s: Session) => string; /** The status file after the first login's step. */ laterStatus?: Record<string, unknown>; ownLogout?: LogoutProof['state'];
    }) => {
        const account = `End${lastLogout.slice(0, 2)}${Date.now().toString(36)}`;
        const statusRoot = mkdtempSync(join(tmpdir(), 'unclean-end-')), statusPath = statusFileFor(account, statusRoot), flag = abortFlagPath(account);
        for (const file of [statusPath, flag]) mkdirSync(join(file, '..'), { recursive: true });
        const save = (saved: Record<string, unknown>) => writeFileSync(statusPath, JSON.stringify({ name: account, bank: [], ...saved }));
        save(opts.status);
        const lines: string[] = [], pack = opts.pack ?? [];
        let logins = 0, asked = 0, crash: string | undefined;
        const open = () => {
            const { session } = makeFakeSession({ questJournalReady: opts.journal }), state = session.sdk.getState()!;
            Object.assign(session, { name: account });
            Object.assign(session.sdk, {
                getInventory: () => pack, getSkillXp: () => null, getState: () => ({ ...state, inventory: pack }),
                getDialog: () => { crash = process.env.QUEST_SWEEP_AFTER_CRASH; if (logins === 1 && opts.laterStatus) save(opts.laterStatus); throw Error(logins === 1 && opts.firstEnd ? opts.firstEnd(session) : REACHED); },
            });
            setEquipmentObserved((session as unknown as { client: object }).client, true);
            return session;
        };
        const ctx = {
            account, alt: 'Mightyrod', root: ROOT, settle: async () => true,
            openBot: async () => {
                logins++;
                if (opts.stop === 'login') writeFileSync(flag, 'stopped');
                return open();
            },
        } as unknown as RunnerContext;
        try {
            if (opts.stop === 'now') writeFileSync(flag, 'stopped');
            const session = opts.carried ? open() : null;
            const result = await runPlanRow(ctx, {
                row, session, onLine: l => lines.push(l), statusRoot, lastLogout: () => (asked++ ? opts.ownLogout ?? lastLogout : lastLogout),
            }).then(r => ({ ...r, error: '' }), e => ({ session: null, offline: false, error: (e as Error).message }));
            return { logins, asked, session, result, crash, said: (tag: string) => lines.filter(l => l.startsWith(`${tag} `)) };
        } finally {
            rmSync(flag, { force: true });
            rmSync(statusRoot, { recursive: true, force: true });
        }
    };

    test('a purse lost in the time alone is farmed again, and a clean end prices the status file with no login', async () => {
        const lost = await play('slayer-99', 'held', { status: status([PURSE]), stop: 'login' });
        expect(lost.logins).toBe(1);
        expect(lost.said('PLAN_ROW_FARM')).toHaveLength(1);
        const clean = await play('slayer-99', 'confirmed', { status: status([PURSE]), stop: 'now' });
        expect(clean).toMatchObject({ logins: 0, result: { error: 'LIVE_ANOMALY_ABORT: stopped' } });
        expect(clean.said('PLAN_ROW_FARM')).toEqual([]);
    }, 20_000);

    test('the first step keeps the login: one login at both ends', async () => {
        for (const end of ['held', 'confirmed'] as const) {
            const r = await play('waterfall', end, { status: status([PURSE]), pack: [PURSE] });
            expect(r.result.error).toContain(REACHED);
            expect(r.logins).toBe(1);
            expect(r.said('PLAN_ROW_UNCLEAN_END')).toHaveLength(end === 'held' ? 1 : 0);
            // The quest sweep of the row reads this (sweep.ts afterCrash). The clean row after it does not keep it.
            expect(r.crash).toBe(end === 'held' ? '1' : undefined);
        }
    }, 20_000);

    test('a row with no step to run logs in only after an unclean end, and a carried session answers itself', async () => {
        const opts = { status: status([PURSE, CHEESE]), pack: [PURSE, CHEESE], journal: true };
        for (const end of ['confirmed', 'none', 'invalid'] as const) {
            expect(await play('waterfall', end, opts)).toMatchObject({ logins: 0, result: { session: null, offline: true } });
        }
        const held = await play('waterfall', 'held', opts);
        expect(held.logins).toBe(1);
        expect(held.result.session).not.toBeNull();
        const carried = await play('waterfall', 'held', { ...opts, carried: true });
        expect(carried).toMatchObject({ logins: 0, asked: 0 });
        expect(carried.result.session).toBe(carried.session);
    }, 20_000);

    // The login of the fake session is at the respawn tile with full Hitpoints and an empty pack.
    test('a death in the time alone counts for the row, and a teleport to Lumbridge before it does not', async () => {
        const before = process.env[PLAN_ACCOUNT_ENV];
        const last = (x: number, z: number) => ({ inventory: [PURSE, CHEESE], quests: [], pos: { x, z, level: 0 }, skills: [{ name: 'Hitpoints', xp: 1154, level: 10, currentLevel: 7 }] });
        const row = (account: string, x: number, z: number) => {
            process.env[PLAN_ACCOUNT_ENV] = account;
            return play('waterfall', 'held', { status: last(x, z), ownLogout: 'confirmed' });
        };
        try {
            const died = await row('NextSafe', 2512, 3466);
            // The row starts again on a new login, with the death counted.
            expect(died.said('PLAN_ROW_DEATH_AGAIN')).toHaveLength(1);
            expect(died.logins).toBe(2);
            expect(died.said('DEATH')).toHaveLength(1);
            expect(JSON.parse(died.said('DEATH')[0]!.slice('DEATH row '.length))).toMatchObject({ at: '2512,3466,0', seen: 'at login', lost: { 995: 900_000, 1985: 1 }, end: 'failed' });
            const home = await row('NextSafe', 3222, 3219);
            expect(home.said('DEATH')).toEqual([]);
            expect(home.logins).toBe(1);
        } finally {
            if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else process.env[PLAN_ACCOUNT_ENV] = before;
        }
    }, 20_000);

    test('an account with few Hitpoints and no food walks to the cabbages after a death only', async () => {
        const low = { status: { inventory: [PURSE], quests: [], pos: { x: 3222, z: 3218, level: 0 }, skills: [{ name: 'Hitpoints', xp: 1154, level: 10, currentLevel: 2 }] }, pack: [PURSE] };
        const steps = async (death?: string) => {
            if (death) process.env[ROW_DEATH_ENV] = death;
            try { return (await play('waterfall', 'confirmed', low)).said('PLAN_ROW_STEP').map(l => /"step":"([^"]*)"/.exec(l)![1]!.slice(0, 45)); } finally { delete process.env[ROW_DEATH_ENV]; }
        };
        expect((await steps())[0]).toBe('scripts/eat-to-full.ts AT=5 BANK=1');
        expect((await steps('scripts/aio-quester.ts sweep waterfall'))[0]).toBe('scripts/aio-skiller.ts foraging spawn 1965 8 ');
    }, 20_000);

    // Replay of qp-fenkenstrain at 43%: the result named the walk that the death ended, and the wires were not made again.
    describe('the next try of a quest after a death that only the login saw', () => {
        const WIRE = 1794, SHARK = 385, food = { id: SHARK, count: 14 };
        const next = async (dead: boolean, quests = ['Jungle Potion'], broke = false) => {
            const before = process.env[PLAN_ACCOUNT_ENV];
            process.env[PLAN_ACCOUNT_ENV] = 'NextSafe';
            const saved = (inventory: { id: number; count: number }[], currentLevel: number) => ({
                inventory, quests: [{ name: 'Jungle Potion', state: 'complete' }], pos: { x: 3222, z: 3218, level: 0 }, skills: [{ name: 'Hitpoints', xp: 1154, level: 10, currentLevel }, ...(broke ? [{ name: 'Thieving', xp: 13_034_431 }] : [])],
            });
            try {
                return await play('shilo-village', 'confirmed', {
                    status: saved([PURSE, food, { id: WIRE, count: 4 }], 10), laterStatus: { ...saved(broke ? [] : [PURSE], broke ? 10 : 2), quests: quests.map(name => ({ name, state: 'complete' })) }, pack: broke ? [] : [PURSE],
                    firstEnd: session => {
                        if (dead) {
                            deathRecords.set(session, deathRecord({ tick: 193, at: { x: 2850, z: 2990, level: 0 }, pack: [{ id: WIRE, count: 4 }], worn: [] }, 'by=unknown taken=99 hits=1', 126));
                            deathRecoveries.set(session, Promise.resolve('done'));
                        }
                        return 'Shilo walk failed: quest corridor stopped/deadline';
                    },
                });
            } finally {
                if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
                else process.env[PLAN_ACCOUNT_ENV] = before;
            }
        };
        const step = (line: string) => JSON.parse(line.slice(line.indexOf('{'))).step as string;

        test('it does not come when the quest was complete before the death', async () => {
            const played = await next(true, ['Jungle Potion', 'Shilo Village']);
            // The row goes on with its next step.
            expect(played.said('PLAN_ROW_STEP').map(l => step(l).slice(0, 38))).toEqual(['scripts/aio-quester.ts sweep zombieque', 'scripts/aio-market.ts ITEMS=^Vial.of.w']);
            expect(played.said('PLAN_ROW_QUEST_DONE').map(step)).toEqual(['scripts/aio-quester.ts sweep zombiequeen']);
            expect(played.said('DEATH').map(l => JSON.parse(l.slice('DEATH row '.length)).end)).toEqual(['passed']);
        }, 20_000);

        test('a quest comes again when its script goes on after the quest', () => {
            const done = (names: string[]) => ({ skills: {}, coins: 0, completeQuests: new Set(names) }) as AccountView;
            const quest = (name: string, text: string) => questOver({ quest: name, text } as RowStep, done([name.toLowerCase()]));
            expect(quest("Witch's Potion", 'scripts/aio-quester.ts cook-job hetty CAP=6000')).toBe(true);
            expect(quest('Monkey Madness', 'scripts/aio-quester.ts mm QUEST_X=1')).toBe(false);
            expect(quest('Rune Mysteries Quest', 'scripts/aio-quester.ts runemysteries')).toBe(false);
            expect(quest('Desert Treasure', 'scripts/aio-quester.ts treasure')).toBe(false);
            expect(questOver({ quest: 'Romeo & Juliet', text: 'scripts/aio-quester.ts sweep rj' } as RowStep, done([]))).toBe(false);
        });

        test('it takes cabbages when the account has no food', async () => {
            const steps = (await next(true)).said('PLAN_ROW_STEP').map(step);
            expect(steps[0]).toBe('scripts/aio-quester.ts sweep zombiequeen');
            expect(steps[1]).toStartWith('scripts/aio-skiller.ts foraging spawn 1965 ');
        }, 20_000);

        test('it brings the supplies of the quest again', async () => {
            const again = (await next(true)).said('PLAN_ROW_SUPPLY_AGAIN');
            expect(again.map(l => JSON.parse(l.slice(l.indexOf('{'))).steps)).toEqual([['scripts/route/bronze-wire.ts 4']]);
            expect((await next(false)).said('PLAN_ROW_SUPPLY_AGAIN')).toEqual([]);
        }, 20_000);

        // Death play qp-mid-late at 31%, seed 7: steel-nails.ts found no coin for its hammer, and the row ended.
        test('it farms the lost coins before the supplies', async () => {
            const r = await next(true, undefined, true), steps = r.said('PLAN_ROW_STEP').map(step);
            expect(r.said('PLAN_ROW_FARM').map(l => JSON.parse(l.slice(l.indexOf('{'))).for)).toContain('coins after a death');
            expect(steps[0]).toBe('scripts/aio-quester.ts sweep zombiequeen');
            expect(steps[1]).toStartWith('scripts/aio-skiller.ts thieving knights TARGET_COINS=');
            expect((await next(true)).said('PLAN_ROW_FARM').some(l => l.includes('coins after a death'))).toBe(false);
        }, 20_000);
    });

    // A new try costs a relog, and the account plays on after the stop (26 ticks in run 52823804497, plan-01-restless-ghost).
    test('a stop file ends the row: no new try, no next step and no new login', async () => {
        const saved = { ...status([PURSE, { id: 1794, count: 4 }, { id: 385, count: 14 }]), quests: [{ name: 'Jungle Potion', state: 'complete' }] };
        const ended = async (end: string, dead = false) => {
            const before = process.env[PLAN_ACCOUNT_ENV];
            process.env[PLAN_ACCOUNT_ENV] = 'NextSafe';
            try {
                return await play('shilo-village', 'confirmed', {
                    status: saved, pack: [PURSE], firstEnd: session => {
                        if (dead) {
                            deathRecords.set(session, deathRecord({ tick: 193, at: { x: 2850, z: 2990, level: 0 }, pack: [], worn: [] }, 'by=unknown taken=99 hits=1', 126));
                            deathRecoveries.set(session, Promise.resolve('done'));
                        }
                        return end;
                    },
                });
            } finally {
                if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
                else process.env[PLAN_ACCOUNT_ENV] = before;
            }
        };
        expect((await ended('no route')).said('PLAN_ROW_STEP_AGAIN')).toHaveLength(1);
        for (const dead of [false, true]) {
            const r = await ended('stop file', dead);
            expect(r.said('PLAN_ROW_STEP')).toHaveLength(1);
            expect(r.said('PLAN_ROW_STEP')[0]).toContain('stop file');
            expect([r.logins, r.said('PLAN_ROW_STEP_AGAIN'), r.said('PLAN_ROW_DEATH_AGAIN')]).toEqual([1, [], []]);
            // An optional step catches a message that starts with PLAN_ROW_STEP_FAILED. The controller finds the stage in it.
            expect(r.result.error).toStartWith('PLAN_ROW_STOPPED plan-25-shilo-village: ');
            expect(failedStageOf(r.result.error)).toBe('plan-25-shilo-village');
            expect(r.said('DEATH')).toHaveLength(dead ? 1 : 0);
        }
    }, 20_000);

    // Hit plays of smith-superheat-shop-99 at tick 100, seeds 7 and 8: the floor stopped the walk to the knights, and the row ended.
    describe('a coin farm whose login escaped at low Hitpoints', () => {
        const FLOOR = 'travel to Ardougne from 3092,3245,0 failed: walk rejected 3 times reply={"reason":"hp_floor","message":"hp floor: the session escapes at low Hitpoints"}';
        const LOBSTER = { id: 379, count: 20 };
        const farmed = async (end: string, coins: number, hp = 99) => {
            const before = process.env[PLAN_ACCOUNT_ENV];
            process.env[PLAN_ACCOUNT_ENV] = 'NextSafe';
            const pack = [{ id: 995, count: 10 }, LOBSTER];
            const saved = (count: number, currentLevel: number) => ({
                ...status([{ id: 995, count }, LOBSTER]), skills: [{ name: 'Thieving', xp: 13_034_431 }, { name: 'Hitpoints', xp: 13_034_431, level: 99, currentLevel }],
            });
            try {
                return await play('smith-superheat-shop-99', 'confirmed', { status: saved(10, 99), laterStatus: saved(coins, hp), pack, firstEnd: () => { pack.splice(0, 1, { id: 995, count: coins }); return end; } });
            } finally {
                if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
                else process.env[PLAN_ACCOUNT_ENV] = before;
            }
        };
        const target = (line: string) => Number(/TARGET_COINS=(\d+)/.exec(line)?.[1] ?? 0);
        const farms = (r: Awaited<ReturnType<typeof farmed>>) => r.said('PLAN_ROW_STEP').filter(l => l.includes('thieving knights'));

        test('it plays once more, and only for the coins that are still short', async () => {
            const r = await farmed(FLOOR, 1_010), played = farms(r);
            expect(played).toHaveLength(2);
            expect(target(played[1]!)).toBe(target(played[0]!) - 1_000);
            expect(r.said('PLAN_ROW_FARM_AGAIN')).toHaveLength(1);
        }, 20_000);

        test('it plays no more when the coins are there', async () => {
            const r = await farmed(FLOOR, 500_000);
            expect(farms(r)).toHaveLength(1);
            expect(r.said('PLAN_ROW_STEP').length).toBeGreaterThan(1);
        }, 20_000);

        test('it heals first', async () => {
            const steps = (await farmed(FLOOR, 1_010, 3)).said('PLAN_ROW_STEP');
            expect(steps[0]).toContain('thieving knights');
            expect(steps[1]).toContain('scripts/eat-to-full.ts AT=50 BANK=1');
        }, 20_000);

        test('any other failure and an attack by a player end the row', async () => {
            expect(farms(await farmed('no knight in reach', 1_010))).toHaveLength(1);
            expect(farms(await farmed('stop=hp-floor hp=3/99 floor=34 maxHit=17 food=0 by=player:Someone escape=walk', 1_010))).toHaveLength(1);
        }, 20_000);
    });

    // Replays of magic-alch-lundail at 70%, seed 8, and of pray-finish at 50%, seed 12: the wait for the contested place hid the
    // death, and the row spent no entry. The result of the bone yard does not name the death.
    test('a death of a step that asks for a logged-out wait counts at the next login', async () => {
        const before = process.env[PLAN_ACCOUNT_ENV];
        process.env[PLAN_ACCOUNT_ENV] = 'NextSafe';
        try {
            const firstEnd = (dead: boolean) => (session: Session) => {
                if (dead) deathRecords.set(session, deathRecord({ tick: 193, at: { x: 2512, z: 3466, level: 0 }, pack: [{ id: 329, count: 20 }], worn: [] }, 'by=unknown taken=99 hits=1', 126));
                return 'contested wait_offline=1';
            };
            const held = { ...status([PURSE]), quests: [] };
            const died = await play('waterfall', 'confirmed', { status: held, pack: [PURSE], firstEnd: firstEnd(true) });
            expect(died.said('PLAN_ROW_WAIT_OFFLINE')).toHaveLength(1);
            expect(JSON.parse(died.said('DEATH')[0]!.slice('DEATH row '.length))).toMatchObject({ at: '2512,3466,0', seen: 'at login' });
            const alive = await play('waterfall', 'confirmed', { status: held, pack: [PURSE], firstEnd: firstEnd(false) });
            expect(alive.said('PLAN_ROW_WAIT_OFFLINE')).toHaveLength(1);
            expect(alive.said('DEATH')).toEqual([]);
        } finally {
            if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else process.env[PLAN_ACCOUNT_ENV] = before;
        }
    }, 20_000);

    // Probe of qp-fenkenstrain at seed 48: the status file held the 50 coins that the step before had paid, so the farm brought 558 coins for a quest that asks for 600.
    test('a step with coins of its own counts them in the session', async () => {
        const before = process.env[PLAN_ACCOUNT_ENV];
        process.env[PLAN_ACCOUNT_ENV] = 'NextSafe';
        try {
            const done = [...new Set(Object.values(LATE_QUEST_STEPS).flatMap(q => q.steps.map(s => s.quest)).filter((q): q is string => !!q && q !== 'The Feud'))];
            const quests = [...done, 'Creature of Fenkenstrain', 'Nature Spirit', 'Haunted Mine', 'In Search of the Myreque', 'Shades of Mort\'ton'].map(name => ({ name, state: 'complete' }));
            const coins = (count: number) => [{ id: 995, count }];
            const r = await play('qp-fenkenstrain', 'confirmed', { status: { ...status(coins(599)), quests }, pack: coins(100), carried: true });
            const farms = r.said('PLAN_ROW_FARM');
            expect(farms).toHaveLength(1);
            expect(farms[0]).toContain('"short":500,');
            expect(farms[0]).toContain('"for":"The Feud"');
        } finally {
            if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else process.env[PLAN_ACCOUNT_ENV] = before;
        }
    }, 20_000);

    test('a row whose first step logs out before its work gets no early login', async () => {
        const r = await play('regicide', 'held', { status: status([PURSE]), stop: 'now' });
        expect(r.logins).toBe(0);
        expect(r.said('PLAN_ROW_UNCLEAN_END')[0]).toContain('"login":false');
    }, 20_000);
});

describe('Track 2B: canShareLiveSession & ensureLiveRouteServiceAndPrewarm', () => {
    test('allows consecutive single-session plan rows and blocks quest-to-combat EatGuard boundary', () => {
        const fm = planStageForRow('fm-30-unlock')!;
        const slug = planStageForRow('sea-slug')!;
        const combat = planStageForRow('ranged-30-unlock')!;
        const hero = planStageForRow('heroes-quest')!;

        expect(canShareLiveSession(fm, slug, { releaseMatches: true, sessionUsedQuest: false })).toBe(true);
        expect(canShareLiveSession(slug, combat, { releaseMatches: true, sessionUsedQuest: true })).toBe(false);
        expect(canShareLiveSession(fm, combat, { releaseMatches: true, sessionUsedQuest: false })).toBe(true);
        // A partner stage carries the main's session: the partner logs in on its own.
        expect(canShareLiveSession(slug, hero, { releaseMatches: true, sessionUsedQuest: false })).toBe(true);
        expect(canShareLiveSession(fm, slug, { releaseMatches: false, sessionUsedQuest: false })).toBe(false);
        expect(canShareLiveSession(fm, slug, { releaseMatches: true, sessionUsedQuest: false, nextHasGap: true })).toBe(false);
        expect(canShareLiveSession(fm, slug, { releaseMatches: true, sessionUsedQuest: false, nextHasStopFile: true })).toBe(false);
    });

    test('ensureLiveRouteServiceAndPrewarm launches missing service and invokes route-prewarm with logs', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'track2b-prewarm-'));
        const logsDir = join(tmpRoot, '.practice', 'ironman-live-run', 'logs');
        mkdirSync(logsDir, { recursive: true });
        writeFileSync(join(logsDir, 'sample.log'), 'WALK\n');

        let launchCount = 0;
        let pollCount = 0;
        let prewarmCalledArgs: string[] = [];
        let prewarmCalledEnv: Record<string, string | undefined> = {};

        try {
            const skippedDisabled = await ensureLiveRouteServiceAndPrewarm({
                root: tmpRoot,
                env: { ROUTE_SERVICE: '0' },
                log: () => {},
            });
            expect(skippedDisabled.skipped).toBe('ROUTE_SERVICE=0');

            const skippedLowRam = await ensureLiveRouteServiceAndPrewarm({
                root: tmpRoot,
                env: {},
                waitServiceMs: 1,
                log: () => {},
                deps: {
                    readServiceInfo: () => null,
                    usableService: () => null,
                    routeServiceRev: () => 'rev1',
                    pathfindingDataKey: () => 'key1',
                    launchService: () => true,
                    checkoutRev: () => 'head1',
                    freeGB: () => 2,
                    sleep: async () => {},
                },
            });
            expect(skippedLowRam.skipped).toBe('low-ram');

            const warmed = await ensureLiveRouteServiceAndPrewarm({
                root: tmpRoot,
                env: {},
                logsDir,
                account: 'HaggisIron',
                rows: ['dragon-slayer', 'fm-30-unlock'],
                log: () => {},
                deps: {
                    readServiceInfo: () => (pollCount > 0 ? { pid: 1, port: 4999, rev: 'rev1', dataKey: 'key1', workers: 1, started: 1 } : null),
                    usableService: (info) => {
                        pollCount++;
                        return info ? info : null;
                    },
                    routeServiceRev: () => 'rev1',
                    pathfindingDataKey: () => 'key1',
                    launchService: () => { launchCount++; return true; },
                    healthCheck: async () => true,
                    checkoutRev: () => 'head1',
                    freeGB: () => 16,
                    sleep: async () => {},
                    runPrewarm: async (args, procEnv) => {
                        prewarmCalledArgs = args;
                        prewarmCalledEnv = procEnv;
                        return 0;
                    },
                },
            });

            expect(launchCount).toBe(1);
            expect(warmed.serviceReady).toBe(true);
            expect(warmed.prewarmed).toBe(true);
            expect(prewarmCalledArgs).toContain('--logs');
            expect(prewarmCalledArgs).toContain(logsDir);
            // The runner runs the tool on every start: the tool skips a prewarm done on this HEAD after the newest log.
            expect(prewarmCalledArgs.slice(prewarmCalledArgs.indexOf('--budget-ms'), prewarmCalledArgs.indexOf('--budget-ms') + 2)).toEqual(['--budget-ms', String(ROUTE_PREWARM_BUDGET_MS)]);
            expect(prewarmCalledArgs.slice(prewarmCalledArgs.indexOf('--min-ms'), prewarmCalledArgs.indexOf('--min-ms') + 2)).toEqual(['--min-ms', '2000']);
            expect(prewarmCalledEnv.ROUTE_SERVICE).toBe('1');
            // Only the account that logs in: live HaggisIron waited two 300 s prewarms of 240 walks, most of them IronKilt's.
            expect(prewarmCalledArgs.slice(prewarmCalledArgs.indexOf('--bot'), prewarmCalledArgs.indexOf('--bot') + 2)).toEqual(['--bot', 'HaggisIron']);
            expect(prewarmCalledArgs.slice(prewarmCalledArgs.indexOf('--rows'), prewarmCalledArgs.indexOf('--rows') + 2)).toEqual(['--rows', 'dragon-slayer,fm-30-unlock']);
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    // Live HaggisIron after `session ended (disconnected)`: each restart ran a 300 s prewarm while the player stood in the
    // world. A last session with no confirmed logout logs in at once; a confirmed logout or no session prewarms.
    test('ensureLiveRouteServiceAndPrewarm skips the prewarm while the account can be in the world', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'prewarm-in-world-'));
        const logsDir = join(tmpRoot, 'logs');
        mkdirSync(logsDir, { recursive: true });
        writeFileSync(join(logsDir, 'sample.log'), 'WALK\n');
        try {
            const run = async (lastLogout: 'confirmed' | 'held' | 'none' | 'invalid') => {
                let prewarms = 0;
                const lines: string[] = [];
                const result = await ensureLiveRouteServiceAndPrewarm({
                    root: tmpRoot, env: {}, logsDir, account: 'HaggisIron', lastLogout: () => lastLogout, log: line => lines.push(line),
                    deps: {
                        readServiceInfo: () => ({ pid: 1, port: 4999, rev: 'rev1', dataKey: 'key1', workers: 1, started: 1 }),
                        usableService: info => info, routeServiceRev: () => 'rev1', pathfindingDataKey: () => 'key1', launchService: () => true,
                        healthCheck: async () => true, checkoutRev: () => 'head1', freeGB: () => 16, sleep: async () => {},
                        runPrewarm: async () => { prewarms++; return 0; },
                    },
                });
                return { result, prewarms, lines };
            };
            const held = await run('held');
            expect(held.result).toEqual({ serviceReady: true, prewarmed: false, skipped: 'in-world' });
            expect(held.prewarms).toBe(0);
            expect(held.lines.join('\n')).toContain('Skipping route-prewarm: the last session has no confirmed logout (held)');
            expect((await run('invalid')).prewarms).toBe(0);
            expect(await run('confirmed')).toMatchObject({ result: { prewarmed: true }, prewarms: 1 });
            expect(await run('none')).toMatchObject({ result: { prewarmed: true }, prewarms: 1 });
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    test('the live runner raises itself above normal priority, and reports a refusal', () => {
        const calls: [number, number][] = [];
        expect(raiseLivePriority((pid, pr) => { calls.push([pid, pr]); }, 4242)).toBe('LIVE_PRIORITY above-normal');
        expect(calls).toEqual([[4242, -7]]);
        expect(raiseLivePriority(() => { throw new Error('EACCES'); }, 1)).toBe('LIVE_PRIORITY unchanged: EACCES');
    });

    test('a stage past twice its planner ticks prints STAGE_OVERRUN; the tick counter adds up across a relog', () => {
        const count = stageTickCounter();
        expect([count(500), count(800), count(40), count(100)]).toEqual([0, 300, 340, 400]);
        // Live FastHaggis: qp-troll-chain took 11,714 ticks in five entries against 5,264 planned, with no line.
        const again = stageTickCounter(4_658);
        expect([again(10), again(6_035)]).toEqual([4_658, 10_683]);
        expect(stageOverrunLine('plan-55-qp-troll-chain', again(6_100), 5_264)).toBe('STAGE_OVERRUN {"stage":"plan-55-qp-troll-chain","ticks":10748,"planned":5264,"ratio":2}');
        // The state file carries the count from one entry to the next.
        const runner = readFileSync(join(import.meta.dir, 'live-runner.ts'), 'utf8');
        expect(runner).toContain('ticks: state.stages[stage.id]?.ticks,');
        expect(runner).toContain('stageTickCounter(record.ticks)');
        expect(stageOverrunLine('plan-52-body-talisman', 2528, 1264)).toBeNull();
        expect(stageOverrunLine('plan-52-body-talisman', 2750, 1264)).toBe('STAGE_OVERRUN {"stage":"plan-52-body-talisman","ticks":2750,"planned":1264,"ratio":2.2}');
        expect(stageOverrunLine('plan-52-body-talisman', 9999, undefined)).toBeNull();
    });

    test('runnerFailureResult prints a release refusal as a RESULT line, so the supervisor ends it release-paused', () => {
        const refusal = Error('no worker progress: active legacy/different release; wait offline for coordinated rollout');
        expect(runnerFailureResult(refusal)).toBe(`RESULT fail ${refusal.message}`);
        expect(failedRunEnd(runnerFailureResult(refusal)!, { died: false, hpFloor: false })).toBe('release-paused');
        expect(runnerFailureResult(Error('PLAN_ROW_STEP_FAILED plan-22-dragon-slayer: x'))).toBeNull();
    });

    test('restoreInProcessEnv keeps WORKER_RELEASE/WORKER_ENTRY across carried sessions and restores them on close', () => {
        const target: Record<string, string | undefined> = {
            WORKER_RELEASE: 'rel-new',
            STALL_TICKS: '1200',
            Q_BURST: '1',
        };
        const prev = new Map<string, string | undefined>([
            ['WORKER_RELEASE', undefined],
            ['WORKER_ENTRY', 'scripts/old.ts'],
            ['STALL_TICKS', '900'],
            ['Q_BURST', undefined],
        ]);

        restoreInProcessEnv(target, prev, true);
        expect(target.WORKER_RELEASE).toBe('rel-new');
        expect('WORKER_ENTRY' in target).toBe(false);
        expect(target.STALL_TICKS).toBe('900');
        expect('Q_BURST' in target).toBe(false);

        restoreInProcessEnv(target, prev, false);
        expect('WORKER_RELEASE' in target).toBe(false);
        expect(target.WORKER_ENTRY).toBe('scripts/old.ts');
    });

    test('ensureLiveRouteServiceAndPrewarm relaunches when existing record fails /health', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'track2b-health-'));
        let launched = 0;
        let currentPort = 54048;
        try {
            const res = await ensureLiveRouteServiceAndPrewarm({
                root: tmpRoot,
                env: { ROUTE_PREWARM: '0' },
                waitServiceMs: 500,
                log: () => {},
                deps: {
                    readServiceInfo: () => ({ pid: 29368, port: currentPort, rev: 'rev1', dataKey: 'key1', workers: 3, started: 1 }),
                    usableService: info => info,
                    routeServiceRev: () => 'rev1',
                    pathfindingDataKey: () => 'key1',
                    launchService: () => { launched++; currentPort = 63391; },
                    healthCheck: async port => port === 63391,
                    sleep: async () => {},
                },
            });
            expect(launched).toBe(1);
            expect(res.serviceReady).toBe(true);
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    test('analyzeLiveStatus scales HP_EMERGENCY to hpMax and triggers only on drop, combat, or hurt increase', () => {
        const base = (tick: number, now: number, max: number, extra: Record<string, unknown> = {}) => ({
            tick,
            pos: { x: 3222, z: 3222, level: 0 },
            hp: { now, max },
            skills: [],
            inventory: [],
            quests: [],
            inputs: { strip: '1', combos: [] },
            ledger: { ticks: tick, idle: 0 },
            ...extra,
        });
        const rFull10 = analyzeLiveStatus(base(25, 10, 10), null);
        expect(rFull10.ok).toBe(true);

        const rDrop7 = analyzeLiveStatus(base(30, 7, 10), rFull10.snapshot);
        expect(rDrop7.ok).toBe(true);

        const rDrop4 = analyzeLiveStatus(base(35, 4, 10), rDrop7.snapshot);
        expect(rDrop4.ok).toBe(true);

        // Steady or regenerating critical HP out of combat does NOT trigger HP_EMERGENCY.
        const rSteady2 = analyzeLiveStatus(base(40, 2, 10), null);
        expect(rSteady2.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(false);
        const rRegen2 = analyzeLiveStatus(base(45, 2, 10), rSteady2.snapshot);
        expect(rRegen2.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(false);

        // Dropping into critical HP fires HP_EMERGENCY.
        const rCrit2Drop = analyzeLiveStatus(base(40, 2, 10), rDrop4.snapshot);
        expect(rCrit2Drop.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(true);
        expect(shouldAbortForAnomalies(rCrit2Drop, 1)).toBe(false);
        expect(shouldAbortForAnomalies(rCrit2Drop, 2)).toBe(true);

        // In combat at critical HP fires HP_EMERGENCY even on first snapshot.
        const rCritCombat = analyzeLiveStatus(base(40, 2, 10, { player: { combat: { inCombat: true } } }), null);
        expect(rCritCombat.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(true);

        // Hurt count increasing at critical HP fires HP_EMERGENCY.
        const rBeforeHurt = analyzeLiveStatus(base(35, 12, 99, { tickStats: { idleBy: { hurt: 1 } } }), null);
        const rAfterHurt = analyzeLiveStatus(base(40, 12, 99, { tickStats: { idleBy: { hurt: 2 } } }), rBeforeHurt.snapshot);
        expect(rAfterHurt.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(true);

        expect(analyzeLiveStatus(base(25, 24, 24), null).ok).toBe(true);

        const rHigh30 = analyzeLiveStatus(base(25, 30, 99), null);
        const rHigh25Drop = analyzeLiveStatus(base(30, 25, 99), rHigh30.snapshot);
        const rHigh20Drop = analyzeLiveStatus(base(35, 20, 99), rHigh25Drop.snapshot);
        expect(rHigh25Drop.ok).toBe(true);
        expect(rHigh20Drop.ok).toBe(true);

        const rHigh12 = analyzeLiveStatus(base(40, 12, 99), rHigh20Drop.snapshot);
        expect(rHigh12.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(true);
        expect(shouldAbortForAnomalies(rHigh12, 1)).toBe(false);
        expect(shouldAbortForAnomalies(rHigh12, 2)).toBe(true);
    });

    test('each practice stage uses the same gameplay profile as the live runner', () => {
        for (const stage of planStages()) {
            const practice = stageGameplay(!!stage.needsAlt, { RANDOM_EVENTS: '0', FLEE_GUARD: '0' }, stage.args?.[1]);
            expect(liveStageEnv(stage, {}, 'test')).toMatchObject(practice);
            expect(practice.IRONMAN_LIVE_STAGE).toBe('1');
            expect(practice.STALL_TICKS).toBe(stage.args?.[1] === 'heroes-quest' ? '7000' : stage.needsAlt ? undefined : '450');
        }
    });

    test('Heroes declares the worker cap before opening either account and keeps it out of other rows', () => {
        const base = { STALL_TICKS: '1800', HERO_CAP: '6500' };
        for (const [row, expected] of [['heroes-quest', '6500'], ['qp-free-early', undefined], ['thieve-knights', '1800']] as const) {
            const stage = planStageForRow(row)!;
            expect(stageProfile(stage, base).STALL_TICKS).toBe(expected);
            expect(liveStageEnv(stage, base, 'test').STALL_TICKS).toBe(expected);
        }
        expect(() => stageProfile(planStageForRow('heroes-quest')!, { HERO_CAP: '0' })).toThrow('HERO_CAP');
    });

    test('liveStageEnv defaults FLEE_GUARD=1 unless explicitly 0 and leaves STALL_TICKS unset on needsAlt stages', () => {
        const normalEnv = liveStageEnv({ needsAlt: false }, { FLEE_GUARD: undefined, STALL_TICKS: undefined }, 'rel-1', 'disc.jsonl');
        expect(normalEnv.FLEE_GUARD).toBe('1');
        expect(normalEnv).toMatchObject(STAGE_GUARDS);
        expect(() => assertStageGuards(normalEnv)).not.toThrow();
        for (const key of Object.keys(STAGE_GUARDS)) {
            expect(() => assertStageGuards({ ...normalEnv, [key]: '0' })).toThrow(key);
        }
        expect(normalEnv.IRONMAN_LIVE_STAGE).toBe('1');
        expect(normalEnv.STALL_TICKS).toBe('450');

        // A worker that gates itself (iron-thief.ts, iron-crabs.ts) must pass the profile check of its login.
        const thief = planStageForRow('thieve-knights')!, liveEnv = liveStageEnv(thief, {}, 'rel-1', 'disc.jsonl');
        const workerEnv = { ...liveEnv }, alone: Record<string, string | undefined> = {};
        // Without a value the stage reads the Iron Man status of the account before its login (markLegacyIronman).
        expect(liveEnv.IRONMAN_ELIGIBLE).toBeUndefined();
        gateSoloWorker(workerEnv); gateSoloWorker(alone);
        expect(alone.IRONMAN_ELIGIBLE).toBe('1');
        expect(() => assertStageProfile(stageProfile(thief, liveEnv), workerEnv, 'iron-thief')).not.toThrow();
        // A script that sets the value by itself fails that check before its login.
        const own = [...new Bun.Glob('iron*.ts').scanSync('scripts')].filter(f => /process\.env\.IRONMAN_ELIGIBLE\s*(\?\?)?=[^=]/.test(readFileSync(`scripts/${f}`, 'utf8')));
        expect(own).toEqual([]);
        const overrideFleeOff = liveStageEnv({ needsAlt: false }, { FLEE_GUARD: '0', STALL_TICKS: '1800' }, 'rel-1', 'disc.jsonl');
        expect(overrideFleeOff.FLEE_GUARD).toBe('0');
        expect(() => assertStageGuards(overrideFleeOff)).toThrow('FLEE_GUARD');
        expect(overrideFleeOff.STALL_TICKS).toBe('1800');

        const altEnv = liveStageEnv({ needsAlt: true }, { STALL_TICKS: '1200' }, 'rel-1', 'disc.jsonl');
        expect(altEnv.STALL_TICKS).toBeUndefined();
    });

    test('canShareLiveSession breaks before child-spawning stages and quest-to-non-quest transitions', () => {
        const knightsCoins = planStageForRow('knight-coins')!;
        const thieveKnights = planStageForRow('thieve-knights')!;
        const fm30 = planStageForRow('fm-30-unlock')!;
        const runePickaxe = planStageForRow('rune-pickaxe')!;
        const seaSlug = planStageForRow('sea-slug')!;
        const bodyTalisman = planStageForRow('body-talisman')!;
        const herbDruids = planStageForRow('herb-druids')!;

        expect(canShareLiveSession(knightsCoins, thieveKnights, { releaseMatches: true, sessionUsedQuest: false })).toBe(false);
        expect(canShareLiveSession(fm30, thieveKnights, { releaseMatches: true, sessionUsedQuest: false })).toBe(false);
        // rune-pickaxe spawns no child (its coins come from coinFarmStep), so it keeps the herb-druids login.
        expect(canShareLiveSession(herbDruids, runePickaxe, { releaseMatches: true, sessionUsedQuest: false })).toBe(true);
        expect(canShareLiveSession(seaSlug, bodyTalisman, { releaseMatches: true, sessionUsedQuest: true })).toBe(false);
        expect(canShareLiveSession(seaSlug, herbDruids, { releaseMatches: true, sessionUsedQuest: true })).toBe(false);
    });

    test('live-watch ignores active 3t strips and combat stagnation while XP advances', () => {
        const s1 = {
            tick: 100,
            pos: { x: 3222, z: 3222, level: 0 },
            hp: { now: 50, max: 50 },
            skills: [{ name: 'Attack', xp: 1000 }],
            inventory: [],
            quests: [],
            inputs: { strip: '212121212121', combos: [{ k: 'interactNpc', n: 10 }] },
            ledger: { ticks: 100, idle: 0 },
        };
        const r1 = analyzeLiveStatus(s1, null);
        const s2 = {
            ...s1,
            tick: 120,
            skills: [{ name: 'Attack', xp: 1200 }],
            inputs: { strip: '2121212121212121', combos: [{ k: 'interactNpc', n: 12 }] },
        };
        const r2 = analyzeLiveStatus(s2, r1.snapshot);
        expect(r2.anomalies.some(a => a.code === 'RUBBER_BAND')).toBe(false);

        const combatReport = {
            ok: false,
            anomalies: [{ code: 'COMBAT_STAGNATION' as const, detail: 'no_inv_or_quest_for=700t box=10' }],
            snapshot: { ...r2.snapshot, tick: 700, progressTick: 690 },
            summaryLine: '[LIVE_ANOMALY] COMBAT_STAGNATION',
        };
        expect(shouldAbortForAnomalies(combatReport, 20)).toBe(false);
    });

    test('ranged-30-unlock uses RANGED_SITE=chickens without local-only RANGED_COMPARE_METHOD', () => {
        const rangedStage = planStageForRow('ranged-30-unlock')!;
        const info = planRowInfo(rangedStage.id)!;
        const stepText = 'steps' in info.spec ? info.spec.steps.map(s => s.text).join('\n') : '';
        expect(stepText).toContain('RANGED_SITE=chickens');
        expect(stepText).toContain('MIN_ARROWS=15');
        for (const st of planStages()) {
            const spec = planRowInfo(st.id)?.spec;
            const text = spec && 'steps' in spec ? spec.steps.map(s => s.text).join('\n') : '';
            expect(text).not.toContain('RANGED_COMPARE_METHOD=');
        }
    });

    test('parseStatusView tracks ownedItems across inv/bank/equipment and rowItemsSatisfied gates item-only rows', () => {
        const view = parseStatusView({
            name: 'IronHaggis',
            skills: [{ name: 'Thieving', xp: 13_034_431 }],
            quests: [],
            inventory: [{ name: 'Coins', count: 5000 }],
            bank: [{ name: 'Rune pickaxe', count: 1 }, { name: 'Body talisman', count: 1 }],
            equipment: [{ name: 'Staff of earth', count: 1 }],
        }, 'IronHaggis')!;
        expect(view.coins).toBe(5000);
        expect(rowItemsSatisfied(['Rune pickaxe'], view)).toBe(true);
        expect(rowItemsSatisfied(['Staff of earth'], view)).toBe(true);
        expect(rowItemsSatisfied(['Fire talisman'], view)).toBe(false);

        const runePickStage = planRowInfo(planStageForRow('rune-pickaxe')!.id)!;
        if (!('steps' in runePickStage.spec)) throw Error('expected steps');
        expect(runePickStage.spec.steps.every(s => !s.quest && !s.trains)).toBe(true);
        expect(rowItemsSatisfied(runePickStage.spec.items, view)).toBe(true);

        const env = liveStageEnv({ needsAlt: false }, {}, 'rel-1', 'disc.jsonl');
        expect(env.SHOP_MEMORY_FILE).toContain('shop-drained.json');
    });
});

test('a same-tick conflict in a fight that still makes progress does not abort the stage (pray-finish giants)', () => {
    const report = (progressTick: number, immediate = false) => ({
        ok: false,
        anomalies: [{ code: 'SAME_TICK_CONFLICT', immediate, detail: 'interactNpc+pickupItem=26(+2)' }],
        snapshot: { tick: 1676, progressTick },
        summaryLine: '',
    }) as unknown as Parameters<typeof shouldAbortForAnomalies>[0];
    // The live abort: progressTick equals tick.
    expect(shouldAbortForAnomalies(report(1676), 2)).toBe(false);
    // No progress for 60 ticks or more: the second conflict aborts.
    expect(shouldAbortForAnomalies(report(1600), 2)).toBe(true);
    // A jump of 3 or more is immediate and aborts at once.
    expect(shouldAbortForAnomalies(report(1676, true), 1)).toBe(true);
});

// A swarm job carries WORKER_ENTRY=<this runner's closure>; the check before each stage must compare the launch release
// the stages run (liveStageEnv drops WORKER_ENTRY too), or every swarm launch stops with 'release source changed'.
test('the release check before a stage drops the swarm job entry and keeps the rest of the environment', () => {
    const base = { WORKER_ENTRY: 'scripts/ironman-live-run/live-runner.ts', WORKER_RELEASE: 'f'.repeat(64), FLEET_SIDE: 'local' };
    const env = releaseCheckEnv(base, 'a'.repeat(64));
    expect(env).toEqual({ WORKER_ENTRY: undefined, WORKER_RELEASE: 'a'.repeat(64), FLEET_SIDE: 'local' });
    expect('WORKER_ENTRY' in env).toBe(true);
    expect(base.WORKER_ENTRY).toBe('scripts/ironman-live-run/live-runner.ts');
    expect(liveStageEnv({ needsAlt: false, extraEnv: {} }, base, 'a'.repeat(64)).WORKER_ENTRY).toBe(env.WORKER_ENTRY);
});
