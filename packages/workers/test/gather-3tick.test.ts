import { expect, test } from 'bun:test';
import { componentId } from '../../core/src/logout';
import type { Session } from '../../core/src/inprocess';
import { Spells } from '../../../vendor/rs-sdk/sdk/spells';
import {
    KNIFE,
    NORMAL_LOGS,
    OAK_LOGS,
    USER_EVENT_CAP,
    WILLOW_LOGS,
    dropSlotsBurst,
    droppableSlotsWithProtectedLog,
    findKnifeResetLog,
    hasKnifeAndLogs,
    knifeCut,
    pickKnifeResetLog,
    protectedLogSlot,
    runWcKnifeCycle,
    type KnifeAction,
} from '../src/gather/knife-reset';
import { runWcLoop } from '../src/gather/woodcutting';
import {
    FISH_KNIFE_RESET,
    FISH_PROFILES,
    buildDelayedKnifeTickActions,
    buildSameKnifeTickActions,
    canCutApproachSpot,
    fishSpotIds,
    fishingApproachSteps,
    pickFishingApproachTile,
    runFishingSession,
    runStagedFishing,
} from '../src/gather/fishing';
import { miningProfiles, runDropMining, runMiningSession } from '../src/gather/mining';
import { runRotationMining, siteRocks } from '../src/gather/mining-rotation';
import {
    STUN_ENCHANT_SPECS,
    isStunMultiplexSupply,
    runGoldfarmKnights,
    runPickpockets,
    runStunMultiplexAction,
    toInstantBankWithdrawRequests,
    type PocketProfile,
} from '../src/gather/thieving';
import type { NormalizedGatherConfig } from '../src/gather/types';

const item = (id: number, slot: number, name = `Item ${id}`, count = 1, ops: { text: string; opIndex: number }[] = []) => ({
    id,
    slot,
    name,
    count,
    optionsWithIndex: ops,
});

function makeConfig(
    overrides: Partial<NormalizedGatherConfig> & { mode?: string; settings?: Readonly<Record<string, string | undefined>> } = {},
): NormalizedGatherConfig {
    const method = overrides.method ?? overrides.mode ?? 'staged';
    return {
        skill: overrides.skill ?? 'fishing',
        method,
        args: overrides.args ?? [],
        env: { ...(overrides.settings ?? {}), ...(overrides.env ?? {}) },
        spot: overrides.spot,
        target: overrides.target,
        deps: overrides.deps,
    };
}

test('protected normal log and 5-per-tick dropSlotsBurst stay within USER_EVENT_CAP', async () => {
    const inv = [
        item(KNIFE, 0, 'Knife'),
        item(NORMAL_LOGS, 1, 'Logs'),
        item(NORMAL_LOGS, 2, 'Logs'),
        ...Array.from({ length: 11 }, (_, idx) => item(1521, idx + 3, 'Oak logs')),
    ];
    expect(hasKnifeAndLogs(inv)).toBe(true);
    expect(protectedLogSlot(inv, true)).toBe(1);
    const slots = droppableSlotsWithProtectedLog(inv, i => /logs/i.test(i.name ?? ''), true);
    expect(slots).not.toContain(0);
    expect(slots).not.toContain(1);
    expect(slots).toContain(2);
    expect(slots).toHaveLength(12);

    const perTick: number[][] = [[]];
    const dropped = await dropSlotsBurst(
        async act => {
            expect(act.type).toBe('dropItem');
            perTick[perTick.length - 1]!.push(act.slot);
        },
        slots,
        {
            step: async () => {
                perTick.push([]);
            },
        },
    );
    expect(dropped).toBe(12);
    expect(perTick.map(b => b.length)).toEqual([5, 5, 2]);
    expect(perTick.every(b => b.length <= USER_EVENT_CAP)).toBe(true);
});

test('runWcKnifeCycle performs 3-tick knife reset with T+1 closeModal and optional bone burying', async () => {
    const sentTicks: { tick: number; acts: KnifeAction[] }[] = [];
    let tick = 0;
    let dialogOpen = false;
    const inv = [
        item(KNIFE, 0, 'Knife'),
        item(NORMAL_LOGS, 1, 'Logs'),
        item(1519, 2, 'Willow logs'),
        item(536, 3, 'Dragon bones', 1, [{ text: 'Bury', opIndex: 1 }]),
    ];

    // 1. Standard cycle when levelled: skips bone bury, closes modal at T+1, drops spare log, protects slot 1.
    const r1 = await runWcKnifeCycle({
        inventory: inv,
        tree: { x: 3085, z: 3235, locId: 1308, optionIndex: 1 },
        make1: 8892,
        dropSlot: 1, // Attempted protected slot must be refused
        bury: { slot: 3, optionIndex: 1 },
        levelled: true,
        isDialogOpen: () => dialogOpen,
        send: async acts => {
            sentTicks.push({ tick, acts });
        },
        waitTicks: async n => {
            tick += n;
            if (tick === 1) dialogOpen = true;
        },
    });
    expect(r1).toEqual({ mode: 'standard', dropped: false, modalClosed: true });
    expect(tick).toBe(3);
    expect(sentTicks[0]).toEqual({
        tick: 0,
        acts: [
            { type: 'useItemOnItem', sourceSlot: 0, targetSlot: 1 },
            { type: 'clickComponent', componentId: 8892 },
            { type: 'interactLoc', x: 3085, z: 3235, locId: 1308, optionIndex: 1 },
            { type: 'closeModal' },
        ],
    });
    expect(sentTicks[1]).toEqual({ tick: 1, acts: [{ type: 'closeModal' }] });

    // 2. Steady cycle with bones + spare non-protected log: buries bone in T, chops at T+2, closes dialog if open.
    sentTicks.length = 0;
    dialogOpen = true;
    const r2 = await runWcKnifeCycle({
        inventory: inv,
        tree: { x: 3085, z: 3235, locId: 1308, optionIndex: 1 },
        make1: 8892,
        dropSlot: 2,
        bury: { slot: 3, optionIndex: 1 },
        levelled: false,
        moved: false,
        isDialogOpen: () => dialogOpen,
        send: async acts => {
            sentTicks.push({ tick, acts });
            if (acts.some(a => a.type === 'closeModal')) dialogOpen = false;
        },
        waitTicks: async n => {
            tick += n;
        },
    });
    expect(r2).toEqual({ mode: 'bury', dropped: true, modalClosed: true });
    expect(tick).toBe(6);
    expect(sentTicks[0]!.acts.map(a => a.type)).toEqual(['dropItem', 'useItemOnItem', 'clickComponent', 'useInventoryItem']);
    expect(sentTicks[1]).toEqual({ tick: 5, acts: [{ type: 'closeModal' }, { type: 'interactLoc', x: 3085, z: 3235, locId: 1308, optionIndex: 1 }] });
});

test('runWcLoop auto-uses 3-tick knife-reset and 5/tick direct drops while keeping protected normal log', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    const inv = [
        item(1359, 0, 'Rune axe'),
        item(KNIFE, 1, 'Knife'),
        item(NORMAL_LOGS, 2, 'Logs'),
        item(NORMAL_LOGS, 3, 'Logs'),
        item(NORMAL_LOGS, 4, 'Logs'),
        item(NORMAL_LOGS, 5, 'Logs'),
        item(NORMAL_LOGS, 6, 'Logs'),
        item(NORMAL_LOGS, 7, 'Logs'),
    ];
    let xp = 1000;
    let botDropCalls = 0;
    const directs: any[] = [];
    const s: any = {
        name: 'WcAuto',
        ended: new Promise(() => {}),
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        direct: async (a: any) => {
            directs.push({ tick, ...a });
            if (a.type === 'dropItem') {
                const idx = inv.findIndex(i => i.slot === a.slot);
                if (idx >= 0) inv.splice(idx, 1);
            }
            if (a.type === 'interactLoc') xp += 625;
            return { success: true };
        },
        sdk: {
            getSkill: () => ({ name: 'Woodcutting', level: 40, baseLevel: 40, experience: xp }),
            getSkillXp: () => xp,
            getInventory: () => inv,
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: 3220, worldZ: 3230, level: 0 },
                inventory: inv,
                skills: [{ name: 'Woodcutting', level: 40, baseLevel: 40, experience: xp }],
                nearbyLocs: [
                    { id: 1276, name: 'Tree', x: 3221, z: 3230, distance: 1, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] },
                ],
                dialog: { isOpen: false },
            }),
        },
        bot: {
            equipItem: async () => ({ success: true }),
            chopTree: async () => {
                throw Error('should not fall back to bot.chopTree when knife+logs present');
            },
            dropItem: async () => {
                botDropCalls++;
                return { success: true };
            },
        },
    };
    const timer = setInterval(() => {
        tick++;
        for (const l of [...listeners]) l();
    }, 1);
    try {
        const res = await runWcLoop(s as Session, () => false, 200);
        expect(res.ok).toBe(true);
        expect(botDropCalls).toBe(0);
        // Knife + protected log at slot 2 remain untouched across all drops.
        expect(inv.some(i => i.id === KNIFE)).toBe(true);
        expect(inv.some(i => i.id === NORMAL_LOGS && i.slot === 2)).toBe(true);
        expect(inv.filter(i => i.id === NORMAL_LOGS)).toHaveLength(1);
        expect(directs.some(a => a.type === 'useItemOnItem')).toBe(true);
        expect(directs.some(a => a.type === 'dropItem')).toBe(true);
    } finally {
        clearInterval(timer);
    }
});

test('delayed 3-tick fishing dismisses blocking post-level-up dialog before T+2 click so no roll is missed', async () => {
    const profile = FISH_PROFILES.cage;
    let tick = 0;
    let xp = 37224;
    let level = 40;
    let delay = 0;
    let dialogOpen = false;
    let caughtCount = 0;
    const inv = [item(301, 0, 'Lobster pot'), item(KNIFE, 1, 'Knife'), item(NORMAL_LOGS, 2, 'Logs')];
    const rollDialogs: boolean[] = [];

    const cageSpotId = fishSpotIds('cage')[0]!;
    const snapshot = () => ({
        tick,
        player: { worldX: 2838, worldZ: 3432, level: 0, hp: 10, lifeId: 1 },
        skills: [{ name: 'Fishing', level, baseLevel: level, experience: xp }, { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 }],
        inventory: inv.map(i => ({ ...i })),
        nearbyNpcs: [{ index: 12, id: cageSpotId, name: 'Fishing spot', x: 2839, z: 3432, distance: 1, reachable: true, optionsWithIndex: [{ text: profile.label, opIndex: profile.op }] }],
        dialog: { isOpen: dialogOpen },
    });

    const res = await runStagedFishing(
        {
            state: () => snapshot() as any,
            tick: () => tick,
            stopped: () => false,
            interact: async () => ({ success: true }),
            combine: async () => ({ success: true }),
            wait: async pred => pred(),
            step: async () => {
                tick++;
            },
            stand: async () => true,
            send: async acts => {
                expect(acts.length).toBeLessThanOrEqual(USER_EVENT_CAP);
                for (const a of acts) {
                    if (a.type === 'dropItem') {
                        const idx = inv.findIndex(i => i.slot === a.slot);
                        if (idx >= 0) inv.splice(idx, 1);
                    }
                    if (a.type === 'clickComponent') {
                        delay = Math.max(delay, tick + 2);
                    }
                    if (a.type === 'closeModal') {
                        dialogOpen = false;
                    }
                    if (a.type === 'interactNpc') {
                        rollDialogs.push(dialogOpen);
                        if (!dialogOpen && delay === tick) {
                            caughtCount++;
                            xp += 2250;
                            // Simulate a level-up modal staying open into T+2 (e.g. delayed engineQueue / unlock dialog).
                            level++;
                            dialogOpen = true;
                            inv.push(item(profile.products[0]!, 3 + inv.length, 'Raw lobster'));
                        }
                    }
                }
            },
        },
        { method: 'cage', amount: 4, cap: 50, maxAttempts: 10, progressTicks: 40, xpRate: 25, knife: { make1: 8892, drop: true } },
    );

    expect(FISH_KNIFE_RESET.cage).toBe('delayed');
    expect(res.caught).toBe(4);
    expect(res.attempts).toBe(4);
    expect(rollDialogs).toEqual([false, false, false, false]);
    expect(inv.some(i => i.id === KNIFE)).toBe(true);
    expect(inv.some(i => i.id === NORMAL_LOGS)).toBe(true);
});

test('canCutApproachSpot, buildDelayedKnifeTickActions, and buildSameKnifeTickActions enforce USER_EVENT_CAP', () => {
    expect(canCutApproachSpot(0, true, 5, 1)).toBe(false);
    expect(canCutApproachSpot(4, true, 1, 1)).toBe(true);
    expect(canCutApproachSpot(5, true, 1, 1)).toBe(false);
    expect(canCutApproachSpot(2, false, 1, 1)).toBe(true);
    expect(canCutApproachSpot(3, false, 1, 1)).toBe(false);
    expect(canCutApproachSpot(2, true, 0, 1)).toBe(false);

    const cut = knifeCut([item(KNIFE, 1, 'Knife'), item(NORMAL_LOGS, 2, 'Logs')], 8892)!;
    const delayedAdj = buildDelayedKnifeTickActions(cut);
    expect(delayedAdj.map(a => a.type)).toEqual(['useItemOnItem', 'clickComponent']);
    expect(buildDelayedKnifeTickActions(cut, { dialogOpen: true }).map(a => a.type)).toEqual([
        'closeModal',
        'useItemOnItem',
        'clickComponent',
    ]);
    const delayedWalk = buildDelayedKnifeTickActions(cut, { approach: { x: 2840, z: 3432 } });
    expect(delayedWalk.map(a => a.type)).toEqual(['walkTo', 'useItemOnItem', 'clickComponent']);
    expect(delayedWalk.length).toBeLessThanOrEqual(USER_EVENT_CAP);

    const click = { type: 'interactNpc' as const, npcIndex: 5, optionIndex: 1 };
    const drop = { type: 'dropItem' as const, slot: 4 };
    expect(buildSameKnifeTickActions(cut, click, drop, true).map(a => a.type)).toEqual([
        'dropItem',
        'useItemOnItem',
        'clickComponent',
        'interactNpc',
        'closeModal',
    ]);
    // Non-adjacent omits drop so MOVE_OPCLICK + OPNPC fits inside 5 packets.
    expect(buildSameKnifeTickActions(cut, click, drop, false).map(a => a.type)).toEqual([
        'useItemOnItem',
        'clickComponent',
        'interactNpc',
        'closeModal',
    ]);
});

test('knifeFishing cuts while approaching nearby moved spots without calling stand, and falls back when far', async () => {
    const cageSpotId = fishSpotIds('cage')[0]!;
    let tick = 0;
    let xp = 50000;
    let px = 2837;
    const pz = 3432;
    let standCalls = 0;
    const inv = [item(301, 0, 'Lobster pot'), item(KNIFE, 1, 'Knife'), item(NORMAL_LOGS, 2, 'Logs')];
    const sent: string[][] = [];
    let delay = 0;

    const res = await runStagedFishing(
        {
            state: () => ({
                tick,
                player: { worldX: px, worldZ: pz, level: 0, hp: 10, lifeId: 1 },
                skills: [
                    { name: 'Fishing', level: 70, baseLevel: 70, experience: xp },
                    { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                ],
                inventory: inv.map(i => ({ ...i })),
                nearbyNpcs: [{ index: 9, id: cageSpotId, name: 'Fishing spot', x: 2840, z: 3432, distance: 3, reachable: true, optionsWithIndex: [{ text: 'Cage', opIndex: 1 }] }],
                dialog: { isOpen: false },
            }) as any,
            tick: () => tick,
            stopped: () => false,
            interact: async () => ({ success: true }),
            combine: async () => ({ success: true }),
            wait: async pred => pred(),
            step: async () => {
                tick++;
            },
            approachTile: () => (px === 2839 ? null : { x: 2839, z: 3432, steps: 2, runOn: true }),
            stand: async () => {
                standCalls++;
                px = 2839;
                tick++;
                return true;
            },
            send: async acts => {
                sent.push(acts.map(a => a.type));
                for (const a of acts) {
                    if (a.type === 'walkTo') px = a.x;
                    if (a.type === 'clickComponent') delay = Math.max(delay, tick + 2);
                    if (a.type === 'interactNpc' && delay === tick && px === 2839) {
                        xp += 2250;
                        inv.push(item(377, 3, 'Raw lobster'));
                    }
                }
            },
        },
        { method: 'cage', amount: 1, cap: 20, maxAttempts: 5, progressTicks: 20, xpRate: 25, knife: { make1: 8892, drop: true } },
    );

    expect(res.caught).toBe(1);
    expect(standCalls).toBe(0);
    expect(res.ticks).toBe(3);
    expect(sent[0]).toEqual(['walkTo', 'useItemOnItem', 'clickComponent']);
    expect(sent[2]).toEqual(['interactNpc']);

    // When approachTile returns null or out-of-range (>4), falls back cleanly to stand().
    px = 2830;
    xp = 50000;
    inv.length = 3;
    const farRes = await runStagedFishing(
        {
            state: () => ({
                tick,
                player: { worldX: px, worldZ: pz, level: 0, hp: 10, lifeId: 1 },
                skills: [
                    { name: 'Fishing', level: 70, baseLevel: 70, experience: xp },
                    { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                ],
                inventory: inv.map(i => ({ ...i })),
                nearbyNpcs: [{ index: 9, id: cageSpotId, name: 'Fishing spot', x: 2840, z: 3432, distance: 10, reachable: true, optionsWithIndex: [{ text: 'Cage', opIndex: 1 }] }],
                dialog: { isOpen: false },
            }) as any,
            tick: () => tick,
            stopped: () => false,
            interact: async () => ({ success: true }),
            combine: async () => ({ success: true }),
            wait: async pred => pred(),
            step: async () => {
                tick++;
            },
            approachTile: () => (Math.abs(2839 - px) <= 4 ? { x: 2839, z: 3432, steps: 2, runOn: true } : null),
            stand: async () => {
                standCalls++;
                px = 2839;
                tick++;
                return true;
            },
            send: async acts => {
                for (const a of acts) {
                    if (a.type === 'clickComponent') delay = Math.max(delay, tick + 2);
                    if (a.type === 'interactNpc' && delay === tick && px === 2839) {
                        xp += 2250;
                        inv.push(item(377, 3, 'Raw lobster'));
                    }
                }
            },
        },
        { method: 'cage', amount: 1, cap: 20, maxAttempts: 5, progressTicks: 20, xpRate: 25, knife: { make1: 8892, drop: true } },
    );
    expect(farRes.caught).toBe(1);
    expect(standCalls).toBe(1);
});

test('runFishingSession auto-enables 3-tick knife reset when knife+logs are carried and honors FISH_KNIFE=0 opt-out', async () => {
    const flySpotId = fishSpotIds('fly')[0]!;
    const flyProfile = FISH_PROFILES.fly;
    const baseState = (withKnife: boolean) => {
        const inv = withKnife
            ? [item(309, 0, 'Fly fishing rod'), item(314, 1, 'Feather', 50), item(KNIFE, 2, 'Knife'), item(NORMAL_LOGS, 3, 'Logs')]
            : [item(309, 0, 'Fly fishing rod'), item(314, 1, 'Feather', 50)];
        let tick = 0;
        let xp = 1000;
        let delay = 0;
        let rollAt = -1;
        const listeners = new Set<() => void>();
        const sentTypes: string[] = [];
        const s: any = {
            name: 'FishAuto',
            ended: new Promise(() => {}),
            tick: () => tick,
            onTick: (f: () => void) => {
                listeners.add(f);
                return () => listeners.delete(f);
            },
            direct: async (a: any) => {
                sentTypes.push(a.type);
                if (a.type === 'clickComponent') delay = Math.max(delay, tick + 2);
                if (a.type === 'interactNpc') rollAt = Math.max(delay, tick + 2);
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    tick,
                    player: { worldX: 3239, worldZ: 3252, level: 0, hp: 10, maxHp: 10, lifeId: 1 },
                    skills: [
                        { name: 'Fishing', level: 25, baseLevel: 25, experience: xp },
                        { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    nearbyNpcs: [{ index: 7, id: flySpotId, name: 'Fishing spot', x: 3238, z: 3252, distance: 1, reachable: true, optionsWithIndex: [{ text: flyProfile.label, opIndex: flyProfile.op }] }],
                    dialog: { isOpen: false },
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: (name: string) => (name === 'Fishing' ? { name, level: 25, baseLevel: 25, experience: xp } : { name, level: 10, baseLevel: 10, experience: 1154 }),
                sendInteractNpc: async () => {
                    sentTypes.push('sendInteractNpc');
                    rollAt = tick + 2;
                    return { success: true };
                },
                sendUseItemOnItem: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            if (tick === rollAt) {
                xp += 1250;
                inv[1]!.count--;
                inv.push(item(335, inv.length, 'Raw trout'));
            }
            for (const l of [...listeners]) l();
        }, 1);
        return { s, sentTypes, stopTimer: () => clearInterval(timer) };
    };

    // 1. Auto-enabled with knife + logs (no FISH_KNIFE env needed)
    const auto = baseState(true);
    try {
        const res = await runFishingSession(auto.s as Session, makeConfig({ skill: 'fishing', mode: 'staged', args: ['fly', '1', '50'] }), () => false);
        expect(res).toMatchObject({ ok: true });
        expect(auto.sentTypes).toContain('useItemOnItem');
        expect(auto.sentTypes).toContain('clickComponent');
    } finally {
        auto.stopTimer();
    }

    // 2. Opted out via FISH_KNIFE=0 even when knife + logs are carried
    const optOut = baseState(true);
    try {
        const res = await runFishingSession(
            optOut.s as Session,
            makeConfig({ skill: 'fishing', mode: 'staged', args: ['fly', '1', '50'], settings: { FISH_KNIFE: '0' } }),
            () => false,
        );
        expect(res).toMatchObject({ ok: true });
        expect(optOut.sentTypes).not.toContain('useItemOnItem');
        expect(optOut.sentTypes).toContain('sendInteractNpc');
    } finally {
        optOut.stopTimer();
    }
});

test('runDropMining uses 5-per-tick direct drop batches and preserves knife + protected normal log', async () => {
    let tick = 0;
    const inv = [
        item(1275, 0, 'Rune pickaxe'),
        item(KNIFE, 1, 'Knife'),
        item(NORMAL_LOGS, 2, 'Logs'),
        ...Array.from({ length: 24 }, (_, idx) => item(440, idx + 3, 'Iron ore')),
    ];
    let xp = 0;
    const dropBatches: number[][] = [];
    const ironProfile = miningProfiles().find(p => p.name === 'iron_rock_table')!;

    let mined = false;
    const r = await runDropMining(
        {
            state: () => ({
                player: { worldX: 3285, worldZ: 3365, level: 0, hp: 10, lifeId: 1 },
                skills: [
                    { name: 'Mining', level: 50, baseLevel: 50, experience: xp },
                    { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                ],
                inventory: inv.map(i => ({ ...i })),
                equipment: [{ slot: 3, id: 1275, name: 'Rune pickaxe' }],
                nearbyPlayers: [],
                nearbyLocs: mined
                    ? []
                    : [{ id: ironProfile.rocks[0]!, name: 'Rocks', x: 3286, z: 3365, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }],
            }) as any,
            tick: () => tick,
            stop: () => false,
            mine: async () => {
                mined = true;
                return true;
            },
            drop: async () => {
                throw Error('legacy single-drop fallback should not run when send is provided');
            },
            send: async acts => {
                dropBatches.push(acts.map(a => a.slot));
                for (const a of acts) {
                    const idx = inv.findIndex(i => i.slot === a.slot);
                    if (idx >= 0) inv.splice(idx, 1);
                }
                tick++;
            },
            wait: async pred => {
                tick++;
                if (mined && xp === 0) {
                    inv.push(item(440, 26, 'Iron ore'));
                    xp += 350;
                }
                return pred();
            },
            step: async () => {
                tick++;
            },
            clearModal: async () => {},
        },
        ironProfile,
        { maximum: 1, cap: 100, idleTicks: 50, keep: [1275] }, // Intentionally omits 946 & 1511 to test protection invariant
    );

    expect(r.made).toBe(1);
    expect(r.dropped[440]).toBe(24);
    expect(dropBatches.map(b => b.length)).toEqual([5, 5, 5, 5, 4]);
    expect(inv.some(i => i.id === KNIFE)).toBe(true);
    expect(inv.some(i => i.id === NORMAL_LOGS && i.slot === 2)).toBe(true);
});

test('runRotationMining drops up to 5 ores on idle ticks and dismisses blocking modals on rock picks', async () => {
    const ironProfile = miningProfiles().find(p => p.name === 'iron_rock_table')!;
    const rocks = [
        { x: 2602, z: 3233, level: 0 },
        { x: 2603, z: 3232, level: 0 },
    ];
    let tick = 0;
    let xp = 0;
    const inv = [
        item(1275, 0, 'Rune pickaxe'),
        item(KNIFE, 1, 'Knife'),
        item(NORMAL_LOGS, 2, 'Logs'),
        ...Array.from({ length: 5 }, (_, idx) => item(440, idx + 3, 'Iron ore')),
    ];
    let rock0DownUntil = 2; // First rock depleted -> forces wait tick, respawns at tick 2
    let modalOpen = true;
    let rollAt = -1;
    let delay = -10;
    const sentTicks: { tick: number; acts: string[] }[] = [];

    const res = await runRotationMining(
        {
            state: () => {
                const locs: any[] = [];
                if (tick >= rock0DownUntil) locs.push({ id: ironProfile.rocks[0]!, name: 'Rocks', x: 2602, z: 3233, level: 0, distance: 1, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] });
                return {
                    player: { worldX: 2602, worldZ: 3232, level: 0, hp: 10, lifeId: 1 },
                    skills: [
                        { name: 'Mining', level: 50, baseLevel: 50, experience: xp },
                        { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                    ],
                    equipment: [{ slot: 3, id: 1275, name: 'Rune pickaxe' }],
                    inventory: inv.map(i => ({ ...i })),
                    nearbyPlayers: [],
                    nearbyLocs: locs,
                    dialog: { isOpen: modalOpen },
                } as any;
            },
            tick: () => tick,
            stop: () => false,
            mine: async () => true,
            wait: async () => true,
            step: async () => {
                tick++;
                if (tick === rollAt) {
                    inv.push(item(440, 20, 'Iron ore'));
                    xp += 350;
                    rock0DownUntil = tick + 10;
                }
            },
            clearModal: async () => {},
            send: async acts => {
                expect(acts.length).toBeLessThanOrEqual(USER_EVENT_CAP);
                sentTicks.push({ tick, acts: acts.map(a => a.type) });
                for (const a of acts) {
                    if (a.type === 'dropItem') {
                        const idx = inv.findIndex(i => i.slot === a.slot);
                        if (idx >= 0) inv.splice(idx, 1);
                    }
                    if (a.type === 'clickComponent') delay = Math.max(delay, tick + 1 + 2);
                    if (a.type === 'closeModal') modalOpen = false;
                    if (a.type === 'interactLoc') rollAt = Math.max(delay, tick + 1);
                }
            },
        },
        ironProfile,
        { maximum: 1, cap: 20, idleTicks: 20, knife: true, drop: true, make1: 8892, players: 1, rocks, keep: [1275], pick: 'roll' },
        3,
        [],
    );

    expect(res.made).toBe(1);
    // Tick 0: both depleted, modal open -> room = 5 - 1(closeModal) = 4 drops + closeModal
    expect(sentTicks[0]!.acts.filter(t => t === 'dropItem')).toHaveLength(4);
    expect(sentTicks[0]!.acts).toContain('closeModal');
    // Protected kit preserved
    expect(inv.some(i => i.id === KNIFE)).toBe(true);
    expect(inv.some(i => i.id === NORMAL_LOGS && i.slot === 2)).toBe(true);
});

test('runMiningSession drop mode auto-enables knife rotation when knife+logs are carried on multi-rock cluster', async () => {
    const profile = miningProfiles().find(p => p.name === 'iron_rock_table')!;
    const zooRocks = siteRocks(profile, { x: 2602, z: 3232, level: 0 }, 8);
    expect(zooRocks.length).toBeGreaterThanOrEqual(2);
    let tick = 0;
    let xp = 0;
    let rollAt = -1;
    let delay = -10;
    const inv = [item(1275, 0, 'Rune pickaxe'), item(KNIFE, 1, 'Knife'), item(NORMAL_LOGS, 2, 'Logs')];
    const directs: any[] = [];
    const s: any = {
        name: 'MineAuto',
        ended: new Promise(() => {}),
        tick: () => tick,
        direct: async (a: any) => {
            directs.push(a);
            if (a.type === 'clickComponent') delay = Math.max(delay, tick + 1 + 2);
            if (a.type === 'interactLoc') rollAt = Math.max(delay, tick + 1);
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: { worldX: zooRocks[0]!.x, worldZ: zooRocks[0]!.z - 1, level: 0, hp: 10, lifeId: 1 },
                skills: [
                    { name: 'Mining', level: 50, baseLevel: 50, experience: xp },
                    { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                ],
                inventory: inv.map(i => ({ ...i })),
                equipment: [{ slot: 3, id: 1275, name: 'Rune pickaxe' }],
                nearbyPlayers: [],
                nearbyLocs: zooRocks.slice(0, 3).map(r => ({
                    id: profile.rocks[0]!,
                    name: 'Rocks',
                    x: r.x,
                    z: r.z,
                    level: 0,
                    distance: 1,
                    optionsWithIndex: [{ text: 'Mine', opIndex: 1 }],
                })),
            }),
            getInventory: () => inv.map(i => ({ ...i })),
            getEquipment: () => [{ slot: 3, id: 1275, name: 'Rune pickaxe' }],
            getSkill: (name: string) => (name === 'Mining' ? { name, level: 50, baseLevel: 50, experience: xp } : { name, level: 10, baseLevel: 10 }),
            sendInteractLoc: async () => ({ success: true }),
            sendDropItem: async () => ({ success: true }),
            sendCloseModal: async () => ({ success: true }),
        },
        onTick: (fn: () => void) => {
            const id = setInterval(() => {
                tick++;
                if (tick === rollAt) {
                    xp += 350;
                    inv.push(item(440, 3, 'Iron ore'));
                }
                fn();
            }, 1);
            return () => clearInterval(id);
        },
    };
    const res = await runMiningSession(
        s as Session,
        makeConfig({ skill: 'mining', mode: 'drop', spot: 'iron_rock_table', target: { count: 1, capTicks: 40 } }),
        () => false,
    );
    expect(res).toMatchObject({ ok: true });
    expect(directs.some(a => a.type === 'useItemOnItem' && a.sourceSlot === 1 && a.targetSlot === 2)).toBe(true);
    expect(directs.some(a => a.type === 'clickComponent')).toBe(true);
});

test('runStunMultiplexAction dispatches eat, high-alch (>=5t), enchant (>=3t), bury (>=2t), and 0-delay fletch (>=1t)', async () => {
    let tick = 0;
    let hp = 15;
    let eaten = 0;
    const dispatched: any[] = [];
    const inv = [
        item(995, 0, 'Coins', 500),
        item(561, 1, 'Nature rune', 10),
        item(554, 2, 'Fire rune', 50),
        item(564, 3, 'Cosmic rune', 10),
        item(555, 4, 'Water rune', 10),
        item(1163, 5, 'Rune full helm', 1), // Explicit alch target
        item(1637, 6, 'Sapphire ring', 1), // Lvl 1 enchant
        item(536, 7, 'Dragon bones', 1, [{ text: 'Bury', opIndex: 1 }]),
        item(53, 8, 'Headless arrow', 15),
        item(41, 9, 'Steel arrowtips', 15),
    ];

    expect(isStunMultiplexSupply(item(536, 7, 'Dragon bones'), new Set([1163]))).toBe(true);
    expect(isStunMultiplexSupply(item(1163, 5, 'Rune full helm'), new Set([1163]))).toBe(true);
    expect(isStunMultiplexSupply(item(53, 8, 'Headless arrow'))).toBe(true);
    expect(isStunMultiplexSupply(item(1637, 6, 'Sapphire ring'))).toBe(true);

    const listeners = new Set<() => void>();
    const s: any = {
        ended: new Promise(() => {}),
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        direct: async (a: any) => {
            dispatched.push({ tick, ...a });
            if (a.type === 'spellOnItem' && a.spellComponent === Spells.HIGH_ALCHEMY) {
                const idx = inv.findIndex(i => i.slot === a.slot);
                if (idx >= 0) inv.splice(idx, 1);
            } else if (a.type === 'spellOnItem' && a.spellComponent === STUN_ENCHANT_SPECS[1637]!.spell) {
                const idx = inv.findIndex(i => i.slot === a.slot);
                if (idx >= 0) inv.splice(idx, 1);
            } else if (a.type === 'useInventoryItem') {
                const idx = inv.findIndex(i => i.slot === a.slot);
                if (idx >= 0) inv.splice(idx, 1);
            } else if (a.type === 'useItemOnItem') {
                const idx = inv.findIndex(i => i.slot === a.targetSlot);
                if (idx >= 0) inv.splice(idx, 1);
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({ dialog: { isOpen: false }, modalOpen: false }),
            getInventory: () => inv,
            getEquipment: () => [],
            getSkill: (name: string) => ({ name, level: 80, baseLevel: 80 }),
        },
    };
    const timer = setInterval(() => {
        tick++;
        for (const l of [...listeners]) l();
    }, 1);

    try {
        const opts = {
            stunUntil: 20,
            hp: () => hp,
            eatAt: () => 20,
            hasFood: () => true,
            eat: async () => {
                eaten++;
                hp = 35;
            },
            extraAlchIds: new Set([1163]),
            stop: () => false,
        };
        expect(await runStunMultiplexAction(s as Session, opts)).toBe('eat');
        expect(eaten).toBe(1);

        // remaining >= 5 -> high alch
        expect(await runStunMultiplexAction(s as Session, opts)).toBe('alch');
        // remaining >= 3 -> enchant sapphire ring
        expect(await runStunMultiplexAction(s as Session, opts)).toBe('enchant');
        // remaining >= 2 -> bury dragon bones
        expect(await runStunMultiplexAction(s as Session, opts)).toBe('bury');
        // Test 1-tick edge: when remaining === 1, skips bury/enchant/alch and runs 0-delay fletch!
        tick = 19;
        expect(await runStunMultiplexAction(s as Session, opts)).toBe('fletch');
        expect(dispatched.map(d => d.type)).toEqual(['spellOnItem', 'spellOnItem', 'useInventoryItem', 'useItemOnItem']);

        // Boundary check: p_delay(3) alch needs >=5t and p_delay(1) enchant needs >=3t.
        inv.push(
            item(1163, 5, 'Rune full helm', 1),
            item(1637, 6, 'Sapphire ring', 1),
            item(536, 7, 'Dragon bones', 1, [{ text: 'Bury', opIndex: 1 }]),
            item(53, 8, 'Headless arrow', 15),
            item(41, 9, 'Steel arrowtips', 15),
        );
        tick = 18; // remaining === 2: skips alch (5t) and enchant (3t), buries (2t)
        expect(await runStunMultiplexAction(s as Session, opts)).toBe('bury');
        // Remove bury option check by stripping bones & enchant ring, then test remaining === 4 skips alch (5t) and fletches.
        const ringIdx = inv.findIndex(i => i.id === 1637);
        if (ringIdx >= 0) inv.splice(ringIdx, 1);
        tick = 16; // remaining === 4 < 5
        expect(await runStunMultiplexAction(s as Session, opts)).toBe('fletch');
    } finally {
        clearInterval(timer);
    }
});

test('runPickpockets waits exact p.stunTicks without +2 overhead and respects reactive completion', async () => {
    let tick = 0;
    let xp = 0;
    let hp = 30;
    let calls = 0;
    let lastAttempt = 0;
    let damageAt = 0;
    let stunUntil = -1;
    let secondAttempt = 0;
    let pendingFailAt = -1;
    const messages: { text: string; tick: number; observationId: number }[] = [];
    let rev = 0;
    const inv = [item(995, 0, 'Coins', 0)];
    const profile: PocketProfile = {
        name: 'man',
        npcs: [1],
        level: 1,
        xp: 8,
        stunTicks: 8,
        damage: 1,
        pocket: "man's pocket",
        loot: [{ id: 995, min: 3, max: 3 }],
        source: 'test',
        line: 1,
    };
    const listeners = new Set<() => void>();
    const s: any = {
        ended: new Promise(() => {}),
        tick: () => tick,
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        sdk: {
            getInventory: () => inv,
            getSkill: (name: string) => ({ level: name === 'Hitpoints' ? hp : 99 }),
            getSkillXp: () => xp,
            getState: () => ({
                player: { lifeId: 1, worldX: 3200, worldZ: 3200, level: 0, combat: { inCombat: false } },
                inventory: inv,
                gameMessages: messages,
                nearbyNpcs: [{ id: 1, index: 4, distance: 1, inCombat: false, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
            }),
            sendInteractNpc: async () => {
                calls++;
                const serverTick = tick + 1; // Client OpNpc dispatched at tick executes on server map_clock = tick + 1.
                if (serverTick < stunUntil) return { success: true }; // Rev-289 pickpocket.rs2: if (%stunned > map_clock) return;
                if (calls === 1) {
                    lastAttempt = tick;
                    pendingFailAt = tick;
                } else {
                    secondAttempt = tick;
                    xp += 8;
                    inv[0]!.count += 3;
                    messages.push({ text: "You pick the man's pocket.", tick, observationId: ++rev });
                }
                return { success: true };
            },
        },
        bot: { dismissBlockingUI: async () => {} },
    };
    const timer = setInterval(() => {
        tick++;
        // Model rev-289 thieving.rs2: p_delay(0) -> fail mes (T+1), then two p_delay(0) ticks before damage + %stunned (T+3).
        if (pendingFailAt >= 0 && tick === pendingFailAt + 1) {
            messages.push({ text: "You fail to pick the man's pocket.", tick, observationId: ++rev });
        }
        if (pendingFailAt >= 0 && tick === pendingFailAt + 3) {
            hp -= 1;
            damageAt = tick;
            stunUntil = tick + profile.stunTicks;
            messages.push({ text: "You've been stunned!", tick, observationId: ++rev });
        }
        for (const l of [...listeners]) l();
    }, 1);
    try {
        const res = await runPickpockets(s as Session, profile, {
            successes: 1,
            attempts: 5,
            maxNoProgress: 3,
            cap: 30,
            xpRate: 1,
            hpFloor: 10,
            eatAt: 15,
            food: 315,
            foodReserve: 0,
            members: true,
        });
        expect(res.ok).toBe(true);
        expect(res.failures).toBe(1);
        expect(res.successes).toBe(1);
        expect(damageAt - lastAttempt).toBe(3);
        expect(secondAttempt - damageAt).toBe(profile.stunTicks - 1);
        expect(secondAttempt + 1 - damageAt).toBe(profile.stunTicks);
        expect(secondAttempt - lastAttempt).toBe(3 + profile.stunTicks - 1);
    } finally {
        clearInterval(timer);
    }
});

test('toInstantBankWithdrawRequests decomposes counts into instant 10/5/1/-1 batches and runGoldfarmKnights uses fast banking', async () => {
    expect(toInstantBankWithdrawRequests(385, 22, 100)).toEqual([
        { id: 385, amount: 10 },
        { id: 385, amount: 10 },
        { id: 385, amount: 1 },
        { id: 385, amount: 1 },
    ]);
    expect(toInstantBankWithdrawRequests(385, 10, 10)).toEqual([{ id: 385, amount: -1 }]);

    let tick = 0;
    const inv: any[] = [item(995, 0, 'Coins', 500)];
    const bank: any[] = [item(385, 0, 'Shark', 50)];
    let bankOpen = true;
    const fastOps: string[] = [];
    const listeners = new Set<() => void>();
    let ended = false;
    const s: any = {
        name: 'GoldfarmFast',
        ended: new Promise(() => {}),
        tick: () => tick,
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        direct: async (a: any) => {
            fastOps.push(a.type);
            if (a.type === 'bankDeposit') {
                const idx = inv.findIndex(i => i.slot === a.slot);
                if (idx >= 0) {
                    const dropped = inv.splice(idx, 1)[0];
                    bank.push(item(dropped.id, bank.length, dropped.name, dropped.count));
                }
            } else if (a.type === 'bankWithdraw') {
                const b = bank.find(i => i.slot === a.slot);
                if (b && b.count > 0) {
                    const take = Math.min(a.amount === -1 ? b.count : a.amount, b.count);
                    b.count -= take;
                    for (let k = 0; k < take && inv.length < 28; k++) inv.push(item(b.id, inv.length, b.name, 1));
                }
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                tick,
                player: { worldX: 2655, worldZ: 3283, level: 0, hp: 99, maxHp: 99, lifeId: 1 },
                skills: [
                    { name: 'Thieving', level: 99, baseLevel: 99, experience: 13_034_431 },
                    { name: 'Hitpoints', level: 99, baseLevel: 99, experience: 13_034_431 },
                ],
                inventory: inv,
                equipment: [],
                bank: { isOpen: bankOpen, items: bank },
                nearbyNpcs: [{ index: 9, name: 'Knight of Ardougne', x: 2654, z: 3283, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
            }),
            getInventory: () => inv,
            getSkill: (name: string) => ({ level: name === 'Thieving' || name === 'Hitpoints' ? 99 : 1, baseLevel: 99 }),
            findBankItem: (re: RegExp) => bank.find(i => re.test(i.name) && i.count > 0),
        },
        bot: {
            openBank: async () => ({ success: true }),
            closeBank: async () => {
                bankOpen = false;
                return { success: true };
            },
            walkTo: async () => ({ success: true }),
        },
    };
    const timer = setInterval(() => {
        tick++;
        for (const l of [...listeners]) l();
        if (tick >= 4) ended = true;
    }, 1);
    try {
        await runGoldfarmKnights(
            s as Session,
            makeConfig({ skill: 'thieving', mode: 'goldfarm-knights', settings: { TICKS: '4', BANK_AT: '100' } }),
            () => ended,
        );
        expect(fastOps).toContain('bankDeposit');
        expect(fastOps).toContain('bankWithdraw');
    } finally {
        clearInterval(timer);
    }
});

test('fishingApproachSteps expands sparse corner waypoints instead of counting corners', () => {
    // 10-tile straight walk returns 1 corner waypoint from findLongPath, which must count as 10 steps.
    expect(fishingApproachSteps({ x: 2835, z: 3432 }, { x: 2845, z: 3432 }, [{ x: 2845, z: 3432 }])).toBe(10);
    // Bent 2-corner path: 3 tiles east + 2 tiles north = 5 steps.
    expect(fishingApproachSteps({ x: 3239, z: 3250 }, { x: 3242, z: 3252 }, [{ x: 3242, z: 3250 }, { x: 3242, z: 3252 }])).toBe(5);
    expect(fishingApproachSteps({ x: 2837, z: 3432 }, { x: 2840, z: 3432 }, [{ x: 2840, z: 3432 }])).toBe(3);
    expect(fishingApproachSteps({ x: 2837, z: 3432 }, { x: 2840, z: 3434 })).toBe(3);
});

test('pickFishingApproachTile picks shortest expanded-step cardinal tile and reads run toggle state', () => {
    const fakeSession = (runEnergy: number, var173: number) =>
        ({
            sdk: {
                getState: () => ({ player: { worldX: 3241, worldZ: 3250, level: 0, runEnergy } }),
                findPath: (tx: number, tz: number) => {
                    // Spot at (3239, 3251): east tile (3240, 3251) is closest by Chebyshev (1) but detours 5 steps around fence;
                    // south tile (3239, 3250) is 2 straight steps west.
                    if (tx === 3240 && tz === 3251) {
                        return {
                            success: true,
                            reachedDestination: true,
                            waypoints: [
                                { x: 3242, z: 3250 },
                                { x: 3242, z: 3252 },
                                { x: 3240, z: 3252 },
                                { x: 3240, z: 3251 },
                            ],
                        };
                    }
                    if (tx === 3239 && tz === 3250) {
                        return { success: true, reachedDestination: true, waypoints: [{ x: 3239, z: 3250 }] };
                    }
                    return { success: false, reachedDestination: false, waypoints: [] };
                },
            },
            client: { var: { 173: var173 } },
        }) as unknown as Session;

    expect(pickFishingApproachTile(fakeSession(100, 1), { x: 3239, z: 3251 }, () => false)).toEqual({
        x: 3239,
        z: 3250,
        steps: 2,
        runOn: true,
    });
    expect(pickFishingApproachTile(fakeSession(5, 1), { x: 3239, z: 3251 }, () => false)).toEqual({
        x: 3239,
        z: 3250,
        steps: 2,
        runOn: false,
    });
    expect(pickFishingApproachTile(fakeSession(100, 0), { x: 3239, z: 3251 }, () => false)).toEqual({
        x: 3239,
        z: 3250,
        steps: 2,
        runOn: false,
    });
});

test('pickFishingApproachTile asks for no path to a blocked tile beside the spot', () => {
    const asked: string[] = [];
    const s = {
        sdk: {
            getState: () => ({ player: { worldX: 2857, worldZ: 2972, level: 0, runEnergy: 100 } }),
            findPath: (x: number, z: number) => { asked.push(`${x},${z}`); return { success: true, reachedDestination: true, waypoints: [{ x, z }] }; },
        },
        client: { var: { 173: 1 } },
    } as unknown as Session;
    const water = (_level: number, x: number, z: number) => !(x === 2841 && z === 2970);
    expect(pickFishingApproachTile(s, { x: 2841, z: 2971 }, water)).toMatchObject({ x: 2841, z: 2970 });
    expect(asked).toEqual(['2841,2970']);
    expect(pickFishingApproachTile(s, { x: 2841, z: 2971 }, () => true)).toBeNull();
    expect(asked).toHaveLength(1);
});

test('findKnifeResetLog and runMiningSession support willow/oak reset logs when Fletching level allows', async () => {
    expect(pickKnifeResetLog([{ id: WILLOW_LOGS, count: 5 }], 34)).toBeUndefined();
    expect(pickKnifeResetLog([{ id: OAK_LOGS, count: 2 }, { id: WILLOW_LOGS, count: 5 }], 35)).toEqual({
        id: OAK_LOGS,
        fletchLevel: 20,
        menu: 'skill_multi2:make1_a',
    });
    expect(findKnifeResetLog([item(KNIFE, 1), item(WILLOW_LOGS, 2)], 35)).toEqual({
        id: WILLOW_LOGS,
        fletchLevel: 35,
        menu: 'skill_multi2:make1_a',
    });
    expect(findKnifeResetLog([item(KNIFE, 1), item(WILLOW_LOGS, 2), item(NORMAL_LOGS, 3)], 99)).toEqual({
        id: NORMAL_LOGS,
        fletchLevel: 1,
        menu: 'skill_multi3:make1_a',
    });

    const profile = miningProfiles().find(p => p.name === 'iron_rock_table')!;
    const zooRocks = siteRocks(profile, { x: 2602, z: 3232, level: 0 }, 8);
    let tick = 0;
    let xp = 0;
    let rollAt = -1;
    let delay = -10;
    const inv = [item(1275, 0, 'Rune pickaxe'), item(KNIFE, 1, 'Knife'), item(WILLOW_LOGS, 2, 'Willow logs')];
    const directs: any[] = [];
    const s: any = {
        name: 'MineWillow',
        ended: new Promise(() => {}),
        tick: () => tick,
        direct: async (a: any) => {
            directs.push(a);
            if (a.type === 'clickComponent') delay = Math.max(delay, tick + 1 + 2);
            if (a.type === 'interactLoc') rollAt = Math.max(delay, tick + 1);
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: { worldX: zooRocks[0]!.x, worldZ: zooRocks[0]!.z - 1, level: 0, hp: 10, lifeId: 1 },
                skills: [
                    { name: 'Mining', level: 50, baseLevel: 50, experience: xp },
                    { name: 'Fletching', level: 35, baseLevel: 35, experience: 22406 },
                    { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                ],
                inventory: inv.map(i => ({ ...i })),
                equipment: [{ slot: 3, id: 1275, name: 'Rune pickaxe' }],
                nearbyPlayers: [],
                nearbyLocs: zooRocks.slice(0, 3).map(r => ({
                    id: profile.rocks[0]!,
                    name: 'Rocks',
                    x: r.x,
                    z: r.z,
                    level: 0,
                    reachable: true,
                    distance: 1,
                    optionsWithIndex: [{ text: 'Mine', opIndex: 1 }],
                })),
            }),
            getInventory: () => inv.map(i => ({ ...i })),
            getEquipment: () => [{ slot: 3, id: 1275, name: 'Rune pickaxe' }],
            getSkill: (name: string) =>
                name === 'Mining'
                    ? { name: 'Mining', level: 50, baseLevel: 50, experience: xp }
                    : name === 'Fletching'
                      ? { name: 'Fletching', level: 35, baseLevel: 35, experience: 22406 }
                      : undefined,
            getSkillXp: () => xp,
            sendInteractLoc: async () => ({ success: true }),
            sendDropItem: async () => ({ success: true }),
            sendCloseModal: async () => ({ success: true }),
        },
        onTick: (fn: () => void) => {
            const id = setInterval(() => {
                tick++;
                if (tick === rollAt) {
                    inv.push(item(440, 10 + inv.length, 'Iron ore'));
                    xp += 350;
                    rollAt = -1;
                }
                fn();
            }, 1);
            return () => clearInterval(id);
        },
        bot: { closeBank: async () => undefined },
    };
    const res = await runMiningSession(
        s,
        {
            skill: 'mining',
            method: 'at-site',
            args: ['iron_rock_table', '1', '20'],
            env: { MINING_ROTATE: '1', MINING_DROP: '0', MINING_KNIFE: '1', IDLE_TICKS: '10' },
        },
        () => false,
    );
    expect(res.ok).toBe(true);
    expect(directs.some(a => a.type === 'useItemOnItem' && a.sourceSlot === 1 && a.targetSlot === 2)).toBe(true);
    expect(directs.some(a => a.type === 'clickComponent' && a.componentId === componentId('skill_multi2:make1_a'))).toBe(true);
});
test('two side gems close a banked iron trip early with both gems retained and only ore credited', async () => {
    const p = miningProfiles().find(p => p.name === 'iron_rock_table')!;
    const rocks = [{ x:2602, z:3233, level:0 }];
    let tick = 0;
    const inventory = [item(KNIFE, 0, 'Knife'), item(NORMAL_LOGS, 1, 'Logs')];
    const out = await runRotationMining({
        tick: () => tick, stop: () => false,
        mine: async () => { throw Error('unexpected single mine'); },
        wait: async () => { throw Error('unexpected wait'); },
        state: () => ({
            player: {worldX:2602, worldZ:3232, level:0, hp:10, lifeId:1},
            skills: [{name:'Mining', level:50, experience:Math.min(tick,24)*350}, {name:'Hitpoints', level:10}],
            equipment: [{slot:3,id:1265}], inventory: [...inventory], nearbyLocs: [], nearbyPlayers: [],
        } as any),
        step: async () => {
            tick++;
            inventory.push(tick <= 24 ? item(440, tick+1, 'Iron ore') : item(1619, tick+1, 'Uncut ruby'));
        },
        send: async actions => { expect(actions.some(a => a.type === 'dropItem')).toBe(false); },
    }, p, {maximum:25, cap:40, idleTicks:20, knife:false, drop:false, bankWhenFull:true, make1:8892, rocks}, 3, [1619]);
    expect(out).toMatchObject({made:24,sideGems:2,outputs:{440:24,1619:2}});
    expect(inventory.length).toBe(28);
});

// Live IronKilt at the Shilo gem rocks: a rival stood inside the 7-rock cluster, and the rotation skipped every rock
// beside him. With contest on, a rock beside a player is still mined, after the free rocks.
test('runRotationMining with contest mines a rock that another player stands beside', async () => {
    const p = miningProfiles().find(p => p.name === 'iron_rock_table')!;
    const rock = { x: 2602, z: 3233, level: 0 };
    const run = async (contest: boolean | undefined) => {
        let tick = 0;
        const sent: any[] = [];
        await runRotationMining({
            tick: () => tick, stop: () => false,
            mine: async () => { throw Error('unexpected single mine'); },
            wait: async () => { throw Error('unexpected wait'); },
            state: () => ({
                player: { worldX: 2602, worldZ: 3232, level: 0, hp: 10, lifeId: 1 },
                skills: [{ name: 'Mining', level: 50, experience: 0 }, { name: 'Hitpoints', level: 10 }],
                equipment: [{ slot: 3, id: 1265 }], inventory: [],
                nearbyLocs: [{ id: p.rocks[0]!, name: 'Rocks', x: rock.x, z: rock.z, level: 0, distance: 1, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }],
                nearbyPlayers: [{ name: 'Qu3st', x: 2603, z: 3233, worldX: 2603, worldZ: 3233 }],
            } as any),
            step: async () => { tick++; },
            send: async actions => { sent.push(...actions); },
        }, p, { maximum: 1, cap: 6, idleTicks: 4, knife: false, drop: false, make1: 8892, rocks: [rock], contest }, 3, [])
            .catch((e: Error) => { if (!/no useful ore progress|tick cap/.test(e.message)) throw e; });
        return sent.filter(a => a.type === 'interactLoc').length;
    };
    expect(await run(false)).toBe(0);
    expect(await run(true)).toBeGreaterThan(0);
    // The default mines it too: live MoreHaggis plan-20 waited at the zoo iron rocks while two rivals stood by the rocks
    // that were up.
    expect(await run(undefined)).toBeGreaterThan(0);
});

test('runRotationMining defers knife pre-arm until within 2 run-ticks of a distant rock so action_delay lands on arrival', async () => {
    const p = miningProfiles().find(pr => pr.name === 'iron_rock_table')!;
    const rock = { x: 2602, z: 3233, level: 0 };
    const standZ = 3232;
    let tick = 0;
    let z = 3225; // 7 tiles south of standZ -> ticksTo = ceil(7/2) = 4 run-ticks
    let xp = 0;
    let moving = false;
    let arrivedAt = -1;
    let serverDelay = -10;
    const inv = [item(KNIFE, 0, 'Knife'), item(NORMAL_LOGS, 1, 'Logs')];
    const sent: { tick: number; acts: string[] }[] = [];

    const out = await runRotationMining(
        {
            tick: () => tick,
            stop: () => false,
            mine: async () => { throw Error('unexpected single mine'); },
            wait: async () => { throw Error('unexpected wait'); },
            state: () => ({
                player: { worldX: 2602, worldZ: z, level: 0, hp: 10, lifeId: 1 },
                skills: [
                    { name: 'Mining', level: 99, baseLevel: 99, experience: xp },
                    { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                ],
                equipment: [{ slot: 3, id: 1265, name: 'Bronze pickaxe' }], // mining_rate = 8
                inventory: inv.map(i => ({ ...i })),
                nearbyLocs: [{ id: p.rocks[0]!, name: 'Rocks', x: rock.x, z: rock.z, level: 0, distance: Math.abs(rock.z - z), optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }],
                nearbyPlayers: [],
            } as any),
            send: async actions => {
                expect(actions.length).toBeLessThanOrEqual(USER_EVENT_CAP);
                sent.push({ tick, acts: actions.map(a => a.type) });
                const execTick = tick + 1;
                if (actions.some(a => a.type === 'clickComponent')) {
                    serverDelay = serverDelay < execTick ? execTick + 2 : serverDelay;
                }
                if (actions.some(a => a.type === 'interactLoc')) moving = true;
            },
            step: async () => {
                tick++;
                if (moving && z < standZ) {
                    z = Math.min(standZ, z + 2);
                    if (z === standZ) arrivedAt = tick;
                } else if (moving && z === standZ && tick > arrivedAt) {
                    // Exact mining.rs2:76-85: if %action_delay < map_clock, reset to map_clock + 8 (bronze pickaxe stall);
                    // if %action_delay === map_clock, roll immediately.
                    if (serverDelay < tick) {
                        serverDelay = tick + 8;
                    } else if (serverDelay === tick) {
                        inv.push(item(440, 2, 'Iron ore'));
                        xp += 350;
                        moving = false;
                    }
                }
            },
        },
        p,
        { maximum: 1, cap: 20, idleTicks: 15, knife: true, drop: false, make1: 8892, rocks: [rock] },
        8,
        [],
    );

    expect(out.made).toBe(1);
    expect(out.knifeCuts).toBe(1);
    // Departure tick (ticksTo=4) must not fire knife prematurely.
    expect(sent[0]).toEqual({ tick: 0, acts: ['interactLoc'] });
    // Mid-run at z=3229 (3 steps left, ticksTo=2), pre-arms knife + re-sends interactLoc so delay lands on op tick 5.
    // The close behind them clears only the queued cut (Player.ts closeModal), not the walk or the click.
    expect(sent[1]).toEqual({ tick: 2, acts: ['useItemOnItem', 'clickComponent', 'interactLoc', 'closeModal'] });
    // Mined on op tick 5 (arrived tick 4, op tick 5), avoiding the 8-tick Bronze Pickaxe stall (tick 13).
    expect(out.ticks).toBeLessThanOrEqual(6);
});
