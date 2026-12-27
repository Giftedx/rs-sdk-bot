import { expect, test } from 'bun:test';
import { gatherItems, KILL_STALE_TICKS, killTarget } from '../src/gather';
import type { Session } from '../src/inprocess';

// West of the village box of nextKillPack, so a pack move goes to a goblin spawn out of view (gather/execute.ts).
const MAIL = 288, GOBLIN = 299, VILLAGE = { x: 2930, z: 3491 };

type Npc = { id: number; index: number; name: string; x: number; z: number; distance: number; inCombat: boolean; reachable: boolean;
    hp: number | null; lastCombatTick: number | null; targetIndex: number; optionsWithIndex: { text: string; opIndex: number }[] };
const goblin = (index: number, dx: number): Npc => ({ id: GOBLIN, index, name: 'Goblin', x: VILLAGE.x + dx, z: VILLAGE.z, distance: Math.abs(dx),
    inCombat: false, reachable: true, hp: null, lastCombatTick: null, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });

// A Goblin Village fight on a fake session. `script(index, tick)` says what an attack does: the tick the lethal hit
// lands (hp 0), the tick the goblin leaves, and whether goblin mail lands on its tile then. An attack with no script
// is refused after the state showed the target ("I'm already under attack!"): no hit ever lands.
// A pack move (`walkTo`) fails unless `onWalk` is given: then it succeeds and `onWalk` changes the view.
function village(npcs: Npc[], script: (index: number, tick: number) => { lethal: number; leaves: number; mail: boolean } | null, weapon?: number,
    onWalk?: (to: { x: number; z: number }) => void, gameMessages: { text: string; tick: number; type: number }[] = [],
    blocked?: 'rejected' | 'locked') {
    const walks: { x: number; z: number; tick: number }[] = [];
    let tick = 0;
    const inv: { id: number; count: number; slot: number }[] = weapon === undefined ? [] : [{ id: weapon, count: 1, slot: 0 }];
    const equipment: { id: number; count: number }[] = [];
    const equips: { id: number; tick: number }[] = [];
    const ground: { id: number; x: number; z: number; distance: number; reachable: boolean }[] = [];
    const attacks: { index: number; tick: number }[] = [];
    const removals: { index: number; tick: number }[] = [];
    const plans = new Map<number, { lethal: number; leaves: number; mail: boolean }>();
    const state = () => ({
        tick, inventory: inv, nearbyLocs: [], skills: [],
        player: { worldX: VILLAGE.x, worldZ: VILLAGE.z, level: 0, index: 5, combat: blocked === 'locked' && attacks.at(-1)?.index === 1
            ? { targetType: 'npc', targetIndex: 1 } : { targetType: 'none', targetIndex: -1 } },
        nearbyNpcs: npcs, groundItems: ground, gameMessages,
    });
    const session = {
        sdk: { getState: state, getEquipment: () => equipment, getSkill: () => ({ level: 99, baseLevel: 99 }) },
        tick: () => tick,
        direct: async (a: { type: string; x: number; z: number }) => {
            if (a.type !== 'walkTo') return { success: false };
            walks.push({ x: a.x, z: a.z, tick });
            onWalk?.(a);
            return { success: onWalk !== undefined };
        },
        onTick: (fn: () => void) => {
            const timer = setInterval(() => {
                tick++;
                for (const [index, p] of plans) {
                    const n = npcs.find(n => n.index === index);
                    if (n && tick === p.lethal) { n.hp = 0; n.lastCombatTick = tick; n.inCombat = true; }
                    if (n && tick === p.leaves) {
                        npcs.splice(npcs.indexOf(n), 1);
                        removals.push({ index, tick });
                        if (p.mail) ground.push({ id: MAIL, x: n.x, z: n.z, distance: n.distance, reachable: true });
                    }
                }
                fn();
            }, 1);
            return () => clearInterval(timer);
        },
        bot: {
            attack: async (n: Npc) => {
                attacks.push({ index: n.index, tick });
                const p = script(n.index, tick);
                if (p) plans.set(n.index, p);
                if (!p && blocked === 'rejected') return { success: false };
                return { success: true };
            },
            pickupItem: async (item: { id: number; x: number; z: number }) => {
                ground.splice(ground.findIndex(i => i.x === item.x && i.z === item.z), 1);
                inv.push({ id: item.id, count: 1, slot: inv.length });
                return { success: true };
            },
            equipItem: async (item: { id: number }) => {
                equips.push({ id: item.id, tick });
                inv.splice(inv.findIndex(i => i.id === item.id), 1);
                equipment.push({ id: item.id, count: 1 });
                return { success: true };
            },
            dismissBlockingUI: async () => {},
        },
    } as unknown as Session;
    const run = () => gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: MAIL, count: 1, how: 'kill', ...(weapon === undefined ? {} : { weapon }) }], async () => ({ ok: true }));
    return { run, attacks, removals, inv, equipment, equips, walks };
}

test('a kill gather attacks the next goblin at the lethal hit and still takes the drop that lands after it', async () => {
    // Goblin 1 dies 2 ticks after its attack and leaves 3 ticks later with goblin mail; goblin 2 then dies the same way
    // with no drop.
    const v = village([goblin(1, 1), goblin(2, 2)], (index, t) => ({ lethal: t + 2, leaves: t + 5, mail: index === 1 }));
    expect(await v.run()).toBeNull();
    expect(v.inv.map(i => i.id)).toEqual([MAIL]);
    const first = v.removals.find(r => r.index === 1)!;
    // The second attack goes out before the first goblin leaves: the death animation is not waited out.
    expect(v.attacks.map(a => a.index)).toEqual([1, 2]);
    expect(v.attacks[1]!.tick).toBeLessThan(first.tick);
});

test('a refused attack that showed its target is left after the stale bound, not the 150-tick fight bound', async () => {
    // The first attack on goblin 1 is refused; the second kills it with goblin mail.
    let tries = 0;
    const v = village([goblin(1, 1)], (_index, t) => (++tries === 1 ? null : { lethal: t + 2, leaves: t + 4, mail: true }));
    expect(await v.run()).toBeNull();
    expect(v.inv.map(i => i.id)).toEqual([MAIL]);
    expect(v.attacks).toHaveLength(2);
    expect(v.attacks[1]!.tick - v.attacks[0]!.tick).toBeLessThanOrEqual(KILL_STALE_TICKS + 2);
});

for (const blocked of ['rejected', 'locked'] as const) {
    test(`a ${blocked} attack without movement or hits yields to another free goblin`, async () => {
        const v = village([goblin(1, 2), goblin(2, 3)], (index, t) =>
            index === 2 ? { lethal: t + 2, leaves: t + 4, mail: true } : null, undefined, undefined, [], blocked);
        expect(await v.run()).toBeNull();
        // The first is available again during the second goblin's death animation.
        expect(v.attacks.map(a => a.index)).toEqual([1, 2, 1]);
        expect(v.inv.map(i => i.id)).toEqual([MAIL]);
        expect(v.attacks[1]!.tick - v.attacks[0]!.tick).toBeLessThanOrEqual(KILL_STALE_TICKS + 2);
    });
}

test('a goblin that another player hit first is left at the refusal, and the free one beside it is attacked', async () => {
    // Goblin 1 goes to the other player, whose hits change its health at each look.
    let reads = 0;
    const news: { text: string; tick: number; type: number }[] = [], other = goblin(1, 1);
    const v = village([other, goblin(2, 2)], (index, t) => {
        if (index !== 1) return { lethal: t + 2, leaves: t + 4, mail: true };
        Object.defineProperty(other, 'hp', { get: () => 5 + (++reads % 7) });
        Object.assign(other, { inCombat: true, targetIndex: 32768 + 9 });
        news.push({ text: 'Someone else is fighting that.', tick: t, type: 0 });
        return null;
    }, undefined, undefined, news);
    expect(await v.run()).toBeNull();
    expect(v.attacks.map(a => a.index)).toEqual([1, 2]);
    expect(v.attacks[1]!.tick - v.attacks[0]!.tick).toBeLessThanOrEqual(2);
});

test('a kill gather fights back the goblin that attacks the player before a nearer free one', async () => {
    const v = village([goblin(1, 1), { ...goblin(2, 3), inCombat: true, targetIndex: 32768 + 5 }], (_index, t) => ({ lethal: t + 2, leaves: t + 4, mail: true }));
    expect(await v.run()).toBeNull();
    expect(v.attacks[0]!.index).toBe(2);
});

test('the goblin that fights the player is the next target, even in combat and farther; a dying one is not', () => {
    const near = goblin(1, 1), attacker = { ...goblin(2, 3), inCombat: true, targetIndex: 32768 + 5 };
    const dying = { ...goblin(3, 2), inCombat: true, targetIndex: 32768 + 5, hp: 0, lastCombatTick: 100 };
    const st = { tick: 101, player: { index: 5 }, nearbyNpcs: [near, attacker, dying] };
    expect(killTarget(st, [GOBLIN], 5)?.index).toBe(2);
    expect(killTarget(st, [GOBLIN], 6)).toBeUndefined();
    expect(killTarget({ ...st, nearbyNpcs: [near] }, [GOBLIN], 5)).toBeUndefined();
});

test('a melee kill wields its weapon from the pack before the first attack', async () => {
    const EXCALIBUR = 35;
    const v = village([goblin(1, 1)], (_index, t) => ({ lethal: t + 2, leaves: t + 4, mail: true }), EXCALIBUR);
    expect(await v.run()).toBeNull();
    expect(v.equipment.map(i => i.id)).toEqual([EXCALIBUR]);
    expect(v.equips).toHaveLength(1);
    expect(v.equips[0]!.tick).toBeLessThanOrEqual(v.attacks[0]!.tick);
    expect(v.inv.map(i => i.id)).toEqual([MAIL]);
});

test('a melee kill with no weapon fights bare-handed and equips nothing', async () => {
    const v = village([goblin(1, 1)], (_index, t) => ({ lethal: t + 2, leaves: t + 4, mail: true }));
    expect(await v.run()).toBeNull();
    expect(v.equips).toHaveLength(0);
});

test('an empty view after a kill walks to the next pack and kills there, not waiting at the old one', async () => {
    // Goblin 1 dies with no drop and leaves the view empty. The walk to the next pack shows goblin 2, which drops the mail.
    const npcs = [goblin(1, 1)];
    const v = village(npcs, (index, t) => ({ lethal: t + 2, leaves: t + 3, mail: index === 2 }), undefined, () => { npcs.push(goblin(2, 1)); });
    expect(await v.run()).toBeNull();
    expect(v.walks.length).toBe(1);
    expect(v.inv.map(i => i.id)).toEqual([MAIL]);
    expect(v.attacks.map(a => a.index)).toEqual([1, 2]);
    // The walk leaves with the empty view, not after a respawn wait.
    expect(v.walks[0]!.tick - v.removals.find(r => r.index === 1)!.tick).toBeLessThanOrEqual(2);
});

test('no pack move while the killed goblin is dying: its drop lands first and is taken', async () => {
    // The kill counts at the lethal hit (tick 2). The mail lands when the goblin leaves (tick 5).
    const npcs = [goblin(1, 1)];
    const v = village(npcs, (_index, t) => ({ lethal: t + 2, leaves: t + 5, mail: true }), undefined, () => {});
    expect(await v.run()).toBeNull();
    expect(v.inv.map(i => i.id)).toEqual([MAIL]);
    expect(v.walks).toEqual([]);
});
