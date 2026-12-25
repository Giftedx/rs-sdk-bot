import { expect, spyOn, test } from 'bun:test';
import { installIronmanGroundGate, PUBLIC_GROUND_DECODER_FLAG, REVEAL_LEDGER_FLAG } from '../../core/src/ironman-ground-gate';
import * as ticks from '../../core/src/ticks';
import * as walking from '../../core/src/walk';
import { AHEAD_TICKS, BATCH, LOG_XP, assignBatches, batches, mayDrop, pace, planLine, relightAction } from '../src/bank-artisan/firemaking';
import { DRAYNOR_SITE, firemakingOptions, LOGS, runFiremaking, TINDERBOX, xpForLevel } from '../src/bank-artisan/firemaking';

const total = (plan: number[]) => plan.reduce((n, id) => n + LOG_XP[id]!, 0);

test('the mock-run stock plans logs to 15, oak to 75, then magic, and ends at 99', () => {
    const plan = planLine(0, 99, { [LOGS.normal.id]: 2, [LOGS.oak.id]: 130, [LOGS.magic.id]: 107 });
    expect(plan.slice(0, 2)).toEqual([LOGS.normal.id, LOGS.normal.id]);
    expect(plan[2]).toBe(LOGS.oak.id);
    const firstMagic = plan.indexOf(LOGS.magic.id);
    expect(total(plan.slice(0, firstMagic))).toBeGreaterThanOrEqual(xpForLevel(75));
    expect(total(plan.slice(0, firstMagic - 1))).toBeLessThan(xpForLevel(75));
    expect(total(plan)).toBeGreaterThanOrEqual(xpForLevel(99));
    expect(total(plan.slice(0, -1))).toBeLessThan(xpForLevel(99));
});

test('the planner line (27 logs, 4 oak, 7 willow, 13 maple, 25 yew, 107 magic) uses each tier at its level', () => {
    const stock = { [LOGS.normal.id]: 27, [LOGS.oak.id]: 4, [LOGS.willow.id]: 7, [LOGS.maple.id]: 13, [LOGS.yew.id]: 25, [LOGS.magic.id]: 107 };
    const plan = planLine(0, 99, stock);
    // A tier never comes before its level.
    let xp = 0;
    for (const id of plan) { const tier = Object.values(LOGS).find(t => t.id === id)!; expect(xp).toBeGreaterThanOrEqual(xpForLevel(tier.level)); xp += LOG_XP[id]!; }
    expect(xp).toBeGreaterThanOrEqual(xpForLevel(99));
});

test('a stock with no log the level burns gives an empty plan; a short stock ends early', () => {
    expect(planLine(0, 99, { [LOGS.oak.id]: 50 })).toEqual([]);
    const short = planLine(0, 99, { [LOGS.normal.id]: 3 });
    expect(short).toEqual([LOGS.normal.id, LOGS.normal.id, LOGS.normal.id]);
    expect(planLine(xpForLevel(99), 99, { [LOGS.magic.id]: 5 })).toEqual([]);
});

test('batches are consecutive runs of 28 with their counts; each log drops just in time', () => {
    const plan = [...Array(30).fill(LOGS.oak.id), ...Array(3).fill(LOGS.magic.id)];
    const b = batches(plan);
    expect(b.map(x => [x.from, x.ids.length])).toEqual([[0, BATCH], [BATCH, 5]]);
    expect(b[1]!.counts).toEqual({ [LOGS.oak.id]: 2, [LOGS.magic.id]: 3 });
    // A log is dropped when the runner reaches it within AHEAD_TICKS at its pace, and never before the batch ahead is down.
    expect(AHEAD_TICKS).toBe(220);
    expect(mayDrop(55, 0, 4, true)).toBe(true);
    expect(mayDrop(56, 0, 4, true)).toBe(false);
    expect(mayDrop(27, 0, 8, true)).toBe(true);
    expect(mayDrop(28, 0, 8, true)).toBe(false);
    expect(mayDrop(10, 0, 4, false)).toBe(false);
    expect(pace([])).toBe(8);
    expect(pace([100, 104, 108, 120])).toBe(20 / 3);
});

test('each batch goes to a helper whose bank holds it, in turn where both do', () => {
    const work = batches([...Array(28).fill(1521), ...Array(28).fill(1521), ...Array(10).fill(1513)]);
    expect(assignBatches(work, [{ 1521: 56 }, { 1521: 28, 1513: 10 }])).toEqual([0, 1, 1]);
    expect(assignBatches(work, [{ 1521: 60, 1513: 10 }])).toEqual([0, 0, 0]);
    expect(assignBatches(work, [{ 1521: 30 }, { 1521: 20 }])).toBeUndefined();
});

test('a player who stands idle on the dropped log lights it again', () => {
    const at = (animId: number, log: { x: number; z: number } | null) => ({ sdk: { getState: () => ({
        player: { worldX: 3095, worldZ: 3248, level: 0, animId }, groundItems: log ? [{ id: LOGS.normal.id, count: 1, ...log }] : [] }) } }) as any;
    const own = { x: 3095, z: 3248 };
    // The prayer guard's button ended the light action: the log lies under the player, who does nothing.
    expect(relightAction(at(-1, own), LOGS.normal.id)).toEqual({ type: 'interactGroundItem', ...own, itemId: LOGS.normal.id, optionIndex: 4, reason: 'SDK' });
    // While the player lights it, after the fire pushed him off the tile, and with no log on the ground: no click.
    expect(relightAction(at(733, own), LOGS.normal.id)).toBeNull();
    expect(relightAction(at(-1, { x: 3096, z: 3248 }), LOGS.normal.id)).toBeNull();
    expect(relightAction(at(-1, null), LOGS.normal.id)).toBeNull();
});

test('an Iron Man session lights the dropped log again through the ground gate', async () => {
    let tick = 0, lit = -1;
    const listeners = new Set<() => void>(), lines: string[] = [];
    const player = { name: 'gatedfixture', worldX: 3085, worldZ: 3244, level: 0, lifeId: 1, respawnCount: 0, isDead: false, animId: -1 };
    const skill = { name: 'Firemaking', level: 1, baseLevel: 1, experience: 0 };
    const health = { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 };
    const inventory = [{ id: TINDERBOX, count: 1, slot: 0, name: 'Tinderbox' }, { id: LOGS.normal.id, count: 1, slot: 1, name: 'Logs' }];
    const groundItems: { id: number; count: number; x: number; z: number; distance: number; reachable: boolean }[] = [];
    const client: any = {
        collectBotState: () => ({}), membersAccount: false, writeOpcode() {}, flush() {}, out: { p2() {} },
        pickupGroundItem: () => ({ success: true }), spellOnGroundItem: () => ({ success: true }),
        // firemaking.rs2 light_logs_ground: the fire takes the log.
        interactGroundItem() { lit = tick + 1; return { success: true }; },
        executeBotAction(a: any) {
            if (a.type === 'interactGroundItem') return this.interactGroundItem(a.x, a.z, a.itemId, a.optionIndex);
            // light_logs_inv: the log goes to the ground, and a prayer click ends the light at once.
            if (a.type === 'useItemOnItem') groundItems.push(...inventory.splice(1, 1).map(i => ({ id: i.id, count: 1, x: player.worldX, z: player.worldZ, distance: 0, reachable: true })));
            return { success: true };
        },
    };
    installIronmanGroundGate(client, { account: player.name, log: l => lines.push(l) });
    const s: any = {
        name: player.name, client, tick: () => tick, ended: new Promise(() => {}), bankObservation: () => null,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: unknown) => client.executeBotAction(a),
        sdk: {
            getState: () => ({ player, inventory, groundItems, equipment: [], skills: [skill, health], gameMessages: [], nearbyLocs: [], nearbyNpcs: [], nearbyPlayers: [],
                bank: { isOpen: false, items: [] }, dialog: { isOpen: false }, interface: { isOpen: false } }),
            getInventory: () => inventory,
            getSkill: (n: string) => (n === 'Firemaking' ? skill : health),
            getSkillXp: (n: string) => (n === 'Firemaking' ? skill.experience : health.experience),
            sendUseItemOnItem: async (sourceSlot: number, targetSlot: number) => client.executeBotAction({ type: 'useItemOnItem', sourceSlot, targetSlot, reason: 'SDK' }),
        },
        bot: { closeBank: async () => ({ success: true }) },
    };
    const advance = () => {
        if (++tick === lit) {
            groundItems.length = 0;
            Object.assign(skill, { experience: 1000, level: 10, baseLevel: 10 });
        }
        for (const cb of [...listeners]) cb();
    };
    const flags = globalThis as Record<string, unknown>, before = [flags[REVEAL_LEDGER_FLAG], flags[PUBLIC_GROUND_DECODER_FLAG]];
    flags[REVEAL_LEDGER_FLAG] = flags[PUBLIC_GROUND_DECODER_FLAG] = true;
    const spies = [
        spyOn(ticks, 'waitTicks').mockImplementation(async () => { advance(); }),
        spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            for (let i = 0; i < 4; i++) { if (pred(undefined)) return true; advance(); }
            return false;
        }),
        spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
        spyOn(walking, 'walkPath').mockImplementation(async (_d, points) => {
            Object.assign(player, { worldX: points.at(-1)!.x, worldZ: points.at(-1)!.z });
            return { ok: true, ticks: 1 } as any;
        }),
    ];
    try {
        const r = await runFiremaking(s, firemakingOptions({ TARGET_LEVEL: '10', LOG: 'normal', TOOL_BUDGET: '0', PACK_ONLY: '1' }), DRAYNOR_SITE);
        expect(r).toMatchObject({ ok: true, stop: 'target', logsBurnt: 1, failure: '' });
        expect(lines.filter(l => l.startsWith('IRONMAN_GROUND_OP') && l.includes('"kind":"interact"'))).toHaveLength(1);
        expect(tick).toBeLessThan(12);
    } finally {
        for (const spy of spies) spy.mockRestore();
        [flags[REVEAL_LEDGER_FLAG], flags[PUBLIC_GROUND_DECODER_FLAG]] = before;
    }
});
