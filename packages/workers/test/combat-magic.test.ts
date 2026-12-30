import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loadPathfinding } from '../../core/src/pathcache';
import { waitUntil } from '../../core/src/ticks';
import { xpForLevel } from '../../planner/src/curve';
import { CollisionType } from '../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder';
import { initPathfinding, isTileWalkable } from '../../../vendor/rs-sdk/sdk/pathfinding';
import * as rsmod from '../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder';
import {
    validatePreflightResult,
    validateRateEstimate,
    validateRunOutcome,
    type WorkerAccountView,
    type WorkerWorldView,
} from '../src/contracts';
import {
    AIR,
    BODY,
    CAST_RANGE,
    COMBAT_SITES,
    EARTH,
    MIND,
    QUIET_STOP,
    SPLASH_SITES,
    LoweredTargets,
    siteSpells,
    SPLASH_SPELLS,
    SPLASH_TILE,
    TELEPORTS,
    WATER,
    bankedSplashSpells,
    castReaches,
    combatEstimate,
    combatMagicRecipe,
    combatPreflight,
    combatWorkerModule,
    freeRunesFromEquipment,
    incomingFarmerProfile,
    magicStopRequested,
    nativeNpcSpell,
    npcCastEffect,
    packSpell,
    pickSplashTarget,
    prepareSplashStaffAtBank,
    runCombatModuleSession,
    runNpcMagic,
    runSplash,
    selectMagicTarget,
    splashBatchDone,
    splashDebuffSpells,
    splashPlan,
    splashSite,
    splashSpell,
    teleportShortfall,
    withCombatPrayer,
    withIncomingProtection,
    type CombatSession,
} from '../src/combat';
import { planOwnRuneCurseEssence, runOwnRuneCurse } from '../src/combat/magic-own-curse';
import { RUNE_BANK_XP_RATE } from '../src/runecraft/bank-craft';

const SPLASH_TO = 66;
const SPLASH_KIT = { 'body rune': 150, 'earth rune': 425, 'water rune': 300 } as const;

beforeAll(async () => {
    await loadPathfinding();
}, 120_000);

// --- NPC magic tests ---

test('native standard strike/bolt/blast/wave and six debuffs resolve exact costs', () => {
    for (const el of ['wind', 'water', 'earth', 'fire']) {
        for (const tier of ['strike', 'bolt', 'blast', 'wave']) {
            expect(nativeNpcSpell(el + '_' + tier).level).toBeGreaterThan(0);
        }
    }
    for (const name of ['confuse', 'weaken', 'curse', 'vulnerability', 'enfeeble', 'stun', 'bind', 'snare', 'entangle']) {
        expect(nativeNpcSpell(name).debuff).toBe(true);
    }
    expect(nativeNpcSpell('stun').runes[566]).toBe(1);
    expect(() => nativeNpcSpell('ice_barrage')).toThrow();
});

test('NPC magic exact rune debit and XP receipt rejects unexplained input loss', () => {
    const costs = { 555: 3, 557: 2, 566: 1 };
    const b = { 555: 6, 557: 4, 566: 2, 995: 99 };
    const a = { 555: 3, 557: 2, 566: 1, 995: 99 };
    expect(npcCastEffect(costs, b, a, 0, 90)).toBe('cast');
    expect(npcCastEffect(costs, b, b, 0, 0)).toBe('none');
    expect(npcCastEffect(costs, b, { ...a, 995: 98 }, 0, 90)).toBe('invalid');
    expect(npcCastEffect(costs, b, a, 0, 0)).toBe('invalid');
});

test('NPC selection excludes exhausted and foreign targets, permits own combat', () => {
    const n: any = { id: 1, index: 3, hp: 3, inCombat: false, reachable: true, distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    expect(selectMagicTarget([n], 1, new Set(), 2)?.index).toBe(3);
    expect(selectMagicTarget([n], 1, new Set([3]), 2)).toBeUndefined();
    expect(selectMagicTarget([{ ...n, inCombat: true, targetIndex: 32770 }], 1, new Set(), 2)?.index).toBe(3);
    expect(selectMagicTarget([{ ...n, inCombat: true, targetIndex: 32771 }], 1, new Set(), 2)).toBeUndefined();
});

test('NPC magic rejects an unbounded request before reading session', async () => {
    await expect(runNpcMagic({} as any, nativeNpcSpell('stun'), { npc: 1, casts: 1001, cap: 20 })).rejects.toThrow('invalid');
});

test('NPC staged runner executes debit, XP and serial alch combo with finite completion', async () => {
    const spell = nativeNpcSpell('confuse');
    let tick = 0;
    let xp = 0;
    const calls: string[] = [];
    const combo = combatMagicRecipe('high-alch', 'bronze_dagger');
    const stock: Record<number, number> = {};
    for (const [id, n] of [...Object.entries(spell.runes), ...Object.entries(combo.inputs)]) {
        stock[Number(id)] = (stock[Number(id)] ?? 0) + n;
    }
    const inventory = () => Object.entries(stock).filter(([, n]) => n > 0).map(([id, count], slot) => ({ id: Number(id), count, slot }));
    const p = { worldX: 3200, worldZ: 3200, lifeId: 1, level: 0, isDead: false };
    const target: any = { id: 1, index: 2, hp: 3, inCombat: false, reachable: true, distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    const listeners = new Set<() => void>();
    const s: any = {
        tick: () => tick,
        ended: new Promise(() => {}),
        client: { selfSlot: 3, var: Array(109).fill(0) },
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        sdk: {
            getState: () => ({ player: p, inventory: inventory(), equipment: [], nearbyNpcs: [target] }),
            getInventory: inventory,
            getEquipment: () => [],
            getSkillXp: (name: string) => (name === 'Magic' ? xp : 0),
            getSkill: () => ({ level: 99 }),
        },
        bot: { dismissBlockingUI: async () => {} },
        direct: async (a: any) => {
            calls.push(a.type);
            const costs = a.type === 'spellOnNpc' ? spell.runes : combo.inputs;
            for (const [id, n] of Object.entries(costs)) stock[Number(id)]! -= n;
            if (a.type === 'spellOnItem') stock[combo.product] = (stock[combo.product] ?? 0) + combo.output;
            xp += 50;
            return { success: true };
        },
    };
    const timer = setInterval(() => {
        tick++;
        for (const f of listeners) f();
    }, 1);
    try {
        const r = await runNpcMagic(s, spell, { npc: 1, casts: 1, cap: 100, combo });
        expect(r.ok).toBe(true);
        expect(r.combos).toBe(1);
        expect(calls).toEqual(['spellOnNpc', 'spellOnItem']);
    } finally {
        clearInterval(timer);
    }
});

test('NPC magic waits targetWait ticks for a respawn; with no wait it stops at once', async () => {
    const spell = nativeNpcSpell('wind_strike');
    const run = async (targetWait?: number) => {
        let tick = 0;
        let xp = 0;
        const stock: Record<number, number> = {};
        for (const [id, n] of Object.entries(spell.runes)) stock[Number(id)] = n;
        const inventory = () => Object.entries(stock).filter(([, n]) => n > 0).map(([id, count], slot) => ({ id: Number(id), count, slot }));
        const p = { worldX: 3200, worldZ: 3200, lifeId: 1, level: 0, isDead: false };
        const target: any = { id: 1, index: 2, hp: 3, inCombat: false, reachable: true, distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const listeners = new Set<() => void>();
        const s: any = {
            tick: () => tick,
            ended: new Promise(() => {}),
            client: { selfSlot: 3, var: Array(109).fill(0) },
            onTick: (f: () => void) => {
                listeners.add(f);
                return () => listeners.delete(f);
            },
            sdk: {
                // The cow respawns at tick 5.
                getState: () => ({ player: p, inventory: inventory(), equipment: [], nearbyNpcs: tick >= 5 ? [target] : [] }),
                getInventory: inventory,
                getEquipment: () => [],
                getSkillXp: (name: string) => (name === 'Magic' ? xp : 0),
                getSkill: () => ({ level: 99 }),
            },
            bot: { dismissBlockingUI: async () => {} },
            direct: async () => {
                for (const [id, n] of Object.entries(spell.runes)) stock[Number(id)]! -= n;
                xp += 50;
                return { success: true };
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const f of listeners) f();
        }, 1);
        try {
            return await runNpcMagic(s, spell, { npc: 1, casts: 1, cap: 100, ...(targetWait ? { targetWait } : {}) });
        } finally {
            clearInterval(timer);
        }
    };
    const waited = await run(20);
    expect(waited.ok).toBe(true);
    expect(waited.casts).toBe(1);
    const none = await run();
    expect(none.casts).toBe(0);
    expect(none.stop).toBe('no eligible target');
});

test('finite NPC magic refuses native repeating autocast or unknown mode before any action', async () => {
    let actions = 0;
    const vars = Array(109).fill(0);
    vars[108] = 3;
    const s: any = { client: { selfSlot: 3, var: vars }, sdk: { getState: () => ({ player: { lifeId: 1 } }), getSkill: () => ({ level: 99 }) }, direct: async () => { actions++; } };
    await expect(runNpcMagic(s, nativeNpcSpell('wind_strike'), { npc: 1, casts: 1, cap: 100 })).rejects.toThrow('disable native autocast');
    expect(actions).toBe(0);
    delete s.client.var;
    await expect(runNpcMagic(s, nativeNpcSpell('wind_strike'), { npc: 1, casts: 1, cap: 100 })).rejects.toThrow('autocast mode unknown');
    expect(actions).toBe(0);
});

test('all thirty real player spells resolve exact native component, level, membership, costs and worn item', () => {
    const names = [
        ...['wind', 'water', 'earth', 'fire'].flatMap(e => ['strike', 'bolt', 'blast', 'wave'].map(t => e + '_' + t)),
        ...['confuse', 'weaken', 'curse', 'vulnerability', 'enfeeble', 'stun', 'bind', 'snare', 'entangle', 'crumble_undead', 'saradomin_strike', 'claws_of_guthix', 'flames_of_zamorak', 'iban_blast'],
    ];
    expect(names).toHaveLength(30);
    const db = readFileSync('vendor/rs-sdk/server/content/scripts/skill_combat/configs/magic/magic_combat_spells.dbrow', 'utf8');
    const items = new Map(
        readFileSync('vendor/rs-sdk/server/content/pack/obj.pack', 'utf8')
            .split(/\r?\n/)
            .flatMap(l => {
                const m = l.match(/^(\d+)=(.+)$/);
                return m ? ([[m[2]!, Number(m[1])] as const]) : [];
            }),
    );
    for (const name of names) {
        const spell = nativeNpcSpell(name);
        const body = db.split('[magic_spell_' + name + ']')[1]!.split('\n[')[0]!;
        const field = (key: string) => body.match(new RegExp('^data=' + key + ',(.+)$', 'm'))?.[1]?.trim();
        const runes = field('runesrequired')!.split(',');
        const expected: Record<number, number> = {};
        for (let i = 0; i < runes.length; i += 2) if (runes[i] !== 'null') expected[items.get(runes[i]!)!] = Number(runes[i + 1]);
        expect(spell.component).toBe(field('spellcom')!);
        expect(spell.level).toBe(Number(field('levelrequired')));
        expect(spell.members).toBe(field('members') === 'true');
        expect(spell.runes).toEqual(expected);
        expect(spell.requiredWorn).toBe(field('wornrequired') ? items.get(field('wornrequired')!) : undefined);
    }
    expect(nativeNpcSpell('crumble_undead')).toMatchObject({ level: 39, members: false, runes: { 562: 1, 556: 2, 557: 2 } });
    for (const [name, id] of [['saradomin_strike', 2415], ['claws_of_guthix', 2416], ['flames_of_zamorak', 2417], ['iban_blast', 1409]] as const) {
        expect(nativeNpcSpell(name).requiredWorn).toBe(id);
    }
    for (const name of ['skeleton_mage', 'skeleton_mage_attack', 'nezikchened', 'saradomin_strike_npc', 'claws_of_guthix_npc', 'flames_of_zamorak_npc', 'ice_barrage']) {
        expect(() => nativeNpcSpell(name)).toThrow('unsupported');
    }
});

test('required staves and member scope reject before any UI or paid spell action', async () => {
    let actions = 0;
    const s: any = {
        sdk: {
            getEquipment: () => [{ slot: 3, id: 1381 }],
            getState: () => {
                actions++;
                throw Error('should not inspect player');
            },
        },
        bot: {
            dismissBlockingUI: async () => {
                actions++;
            },
        },
        direct: async () => {
            actions++;
        },
    };
    for (const name of ['saradomin_strike', 'claws_of_guthix', 'flames_of_zamorak', 'iban_blast']) {
        const spell = nativeNpcSpell(name);
        await expect(runNpcMagic(s, spell, { npc: 1, casts: 1, cap: 30, members: true })).rejects.toThrow('requires worn staff');
        await expect(runNpcMagic({} as any, spell, { npc: 1, casts: 1, cap: 30 })).rejects.toThrow('member NPC spell');
    }
    s.sdk.getEquipment = () => [{ slot: 0, id: 1409 }];
    await expect(runNpcMagic(s, nativeNpcSpell('iban_blast'), { npc: 1, casts: 1, cap: 30, members: true })).rejects.toThrow('requires worn staff');
    expect(actions).toBe(0);
});

test('shared CLI global stop prevents a paid staged NPC cast', async () => {
    let actions = 0;
    const s: any = {
        tick: () => 0,
        ended: new Promise(() => {}),
        client: { selfSlot: 1, var: Array(109).fill(0) },
        sdk: {
            getInventory: () => [],
            getEquipment: () => [],
            getSkill: () => ({ level: 99 }),
            getSkillXp: () => 0,
            getState: () => ({ player: { lifeId: 1, level: 0, worldX: 3197, worldZ: 3353 }, nearbyNpcs: [] }),
        },
        direct: async () => {
            actions++;
            return { success: true };
        },
    };
    const stop = () => magicStopRequested('owned', false, path => path === '.practice/stop-all', '');
    const r = await runNpcMagic(s, nativeNpcSpell('wind_strike'), { npc: 41, casts: 1, cap: 50, stop });
    expect(r.ok).toBe(false);
    expect(r.casts).toBe(0);
    expect(actions).toBe(0);
});

async function hpFloorFixture(floor: number | undefined, change: 'hit' | 'below' | 'life' | 'respawn' | 'move' = 'hit') {
    let tick = 0;
    let xp = 0;
    let hp = 99;
    let actions = 0;
    let done = false;
    const listeners = new Set<() => void>();
    const player = { lifeId: 1, respawnCount: 0, isDead: false, level: 0, worldX: 3197, worldZ: 3353 };
    const inventory = [{ id: 556, count: 10 }, { id: 558, count: 10 }];
    const s: any = {
        client: { selfSlot: 1, var: Array(109).fill(0) },
        ended: new Promise(() => {}),
        tick: () => tick,
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        bot: { dismissBlockingUI: async () => {} },
        sdk: {
            getState: () => ({ player, nearbyNpcs: [{ id: 41, index: 7, hp: 10, reachable: true, inCombat: false, distance: 1, optionsWithIndex: [{ text: 'Attack' }] }] }),
            getInventory: () => inventory,
            getEquipment: () => [],
            getSkill: (name: string) => ({ level: name === 'Hitpoints' ? hp : 99 }),
            getSkillXp: (name: string) => (name === 'Magic' ? xp : 0),
        },
        direct: async () => {
            actions++;
            inventory.forEach(i => i.count--);
            xp += 5;
            if (actions === 1) {
                if (change === 'hit') hp = 95;
                if (change === 'below') hp = 89;
                if (change === 'life') player.lifeId = 2;
                if (change === 'respawn') player.respawnCount = 1;
                if (change === 'move') player.worldX += 11;
            }
            return { success: true };
        },
    };
    const pending = runNpcMagic(s, nativeNpcSpell('wind_strike'), { npc: 41, casts: 2, cap: 80, ...(floor === undefined ? {} : { hpFloor: floor }) }).then(r => {
        done = true;
        return r;
    });
    for (let n = 0; n < 85 && !done; n++) {
        tick++;
        for (const f of [...listeners]) f();
        for (let k = 0; k < 12; k++) await Promise.resolve();
    }
    return { result: await pending, actions };
}

test('NPC magic keeps strict initial HP by default and permits only a declared bounded floor', async () => {
    const strict = await hpFloorFixture(undefined);
    expect(strict.result.ok).toBe(false);
    expect(strict.actions).toBe(1);
    const bounded = await hpFloorFixture(90);
    expect(bounded.result.ok).toBe(true);
    expect(bounded.actions).toBe(2);
    const below = await hpFloorFixture(90, 'below');
    expect(below.result.ok).toBe(false);
    expect(below.actions).toBe(1);
});

test('scalar initial life, respawn and position prevent a second paid action after mutable cached state changes', async () => {
    for (const change of ['life', 'respawn', 'move'] as const) {
        const r = await hpFloorFixture(90, change);
        expect(r.result.ok).toBe(false);
        expect(r.actions).toBe(1);
    }
});

test('declared HP floor rejects unknown, fractional, too low and above initial HP before paid input', async () => {
    for (const floor of [NaN, 9, 90.5, 100]) {
        await expect(hpFloorFixture(floor)).rejects.toThrow('HP floor');
    }
});

test('explicit environmental ledger reconciles only actual stock outside rune cost and preserves default exactness', () => {
    const costs = { 556: 1, 558: 1 };
    const b = { 556: 5, 558: 5, 379: 8 };
    const rot = { 556: 5, 558: 5, 379: 7, 2959: 1 };
    const paid = { 556: 4, 558: 4, 379: 7, 2959: 1 };
    const env = { 379: -1, 2959: 1 };
    expect(npcCastEffect(costs, b, rot, 0, 0, env)).toBe('none');
    expect(npcCastEffect(costs, b, paid, 0, 5, env)).toBe('cast');
    expect(npcCastEffect(costs, b, paid, 0, 5)).toBe('invalid');
    expect(npcCastEffect(costs, b, { ...paid, 995: 1 }, 0, 5, env)).toBe('invalid');
    expect(npcCastEffect(costs, b, paid, 0, 5, { ...env, 556: -1 })).toBe('invalid');
    expect(npcCastEffect(costs, b, rot, 0, 5, env)).toBe('invalid');
});

async function environmentFixture(paid: boolean) {
    let tick = 0;
    let xp = 0;
    let actions = 0;
    let known = 0;
    const listeners = new Set<() => void>();
    const inventory: any[] = [{ id: 556, count: 5 }, { id: 558, count: 5 }, { id: 379, count: 8 }];
    const player = { lifeId: 1, respawnCount: 0, isDead: false, level: 0, worldX: 3200, worldZ: 3200 };
    const s: any = {
        client: { selfSlot: 1, var: Array(109).fill(0) },
        ended: new Promise(() => {}),
        tick: () => tick,
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        bot: { dismissBlockingUI: async () => {} },
        sdk: {
            getState: () => ({ player, nearbyNpcs: [{ id: 41, index: 7, hp: 10, reachable: true, inCombat: false, distance: 1, optionsWithIndex: [{ text: 'Attack' }] }] }),
            getInventory: () => inventory,
            getEquipment: () => [],
            getSkill: () => ({ level: 99 }),
            getSkillXp: (name: string) => (name === 'Magic' ? xp : 0),
        },
        direct: async () => {
            actions++;
            inventory[2].count--;
            inventory.push({ id: 2959, count: 1 });
            known++;
            return { success: true };
        },
    };
    let done = false;
    const pending = runNpcMagic(s, nativeNpcSpell('wind_strike'), {
        npc: 41,
        casts: 1,
        cap: 50,
        environmentDelta: (): Record<number, number> => (known ? { 379: -known, 2959: known } : {}),
    }).then(r => {
        done = true;
        return r;
    });
    for (let n = 0; n < 55 && !done; n++) {
        tick++;
        if (paid && tick === 4) {
            inventory[0].count--;
            inventory[1].count--;
            xp = 5;
        }
        for (const cb of [...listeners]) cb();
        for (let i = 0; i < 12; i++) await Promise.resolve();
    }
    return { r: await pending, actions };
}

test('actual NPC consumer waits through environmental-only publication for one original cast, never redispatches if absent', async () => {
    const paid = await environmentFixture(true);
    expect(paid.r.ok).toBe(true);
    expect(paid.actions).toBe(1);
    expect(paid.r.environmentReceipts[0]?.delta).toEqual({ 379: -1, 2959: 1 });
    const missing = await environmentFixture(false);
    expect(missing.r.ok).toBe(false);
    expect(missing.actions).toBe(1);
    expect(missing.r.failure).toContain('no repeated input');
});

test('passive continuation option leaves strict defaults and all foreign/dead/reach filters intact', () => {
    const n: any = { id: 132, index: 2003, hp: 6, inCombat: true, targetIndex: -1, reachable: true, distance: 1, optionsWithIndex: [{ text: 'Attack' }] };
    expect(selectMagicTarget([n], 132, new Set(), 1)).toBeUndefined();
    expect(selectMagicTarget([n], 132, new Set(), 1, () => true)).toBe(n);
    for (const bad of [{ ...n, targetIndex: 32770 }, { ...n, hp: 0 }, { ...n, reachable: false }, { ...n, id: 128 }]) {
        expect(selectMagicTarget([bad], 132, new Set(), 1, () => true)).toBeUndefined();
    }
    expect(selectMagicTarget([n], 132, new Set([2003]), 1, () => true)).toBeUndefined();
});

// --- Splash training tests ---

test('a level casts the best stat spell it has, and Wind Strike under Confuse', () => {
    expect(splashSpell(1).component).toBe('magic:wind_strike');
    expect(splashSpell(3).component).toBe('magic:confuse');
    expect(splashSpell(11).component).toBe('magic:weaken');
    expect(splashSpell(18).component).toBe('magic:weaken');
    expect(splashSpell(19).component).toBe('magic:curse');
    expect(splashSpell(99).component).toBe('magic:curse');
    expect(SPLASH_SPELLS.map(s => [s.level, s.xp])).toEqual([[19, 725], [11, 525], [3, 325], [1, 137]]);
});

test('teleport XP is in server units, so the rune shortfall covers only the casts the target needs', () => {
    expect(TELEPORTS.map(t => [t.name, t.xp])).toEqual([['camelot', 1387.5], ['falador', 1200], ['lumbridge', 1025], ['varrock', 875]]);
    const varrock = TELEPORTS.find(t => t.name === 'varrock')!;
    const xp = xpForLevel(30);
    const casts = Math.ceil((xpForLevel(31) - xp) / 875);
    const none = { air: 0, mind: 0, earth: 0, water: 0, fire: 0, law: 0 };
    const missing = teleportShortfall(xp, 31, 1000, varrock, varrock.costs, { ...none, law: 200 });
    expect(missing.law).toBe(0);
    for (const k of ['air', 'fire'] as const) expect(missing[k]).toBe(casts * varrock.costs[k]);
});

test('the plan counts casts spell by spell up this server level curve, and their runes', () => {
    expect(splashPlan(xpForLevel(21), 66)).toEqual({ casts: 135, runes: { [BODY]: 135, [WATER]: 270, [EARTH]: 405, [MIND]: 0, [AIR]: 0 } });
    const fresh = splashPlan(0, 66);
    expect(fresh.casts).toBe(144);
    expect(fresh.runes).toEqual({ [BODY]: 142, [WATER]: 290, [EARTH]: 420, [MIND]: 2, [AIR]: 2 });
    expect(splashPlan(xpForLevel(66) - 725, 66).casts).toBe(1);
    expect(splashPlan(xpForLevel(66), 66)).toEqual({ casts: 0, runes: { [BODY]: 0, [WATER]: 0, [EARTH]: 0, [MIND]: 0, [AIR]: 0 } });
});

test('splash kit covers the plan from every level under the target', () => {
    for (let from = 1; from < SPLASH_TO; from++) {
        for (const past of [0, 100, 300]) {
            const { runes } = splashPlan(xpForLevel(from) + past, SPLASH_TO);
            expect(runes[BODY]!).toBeLessThanOrEqual(SPLASH_KIT['body rune']);
            expect(runes[WATER]!).toBeLessThanOrEqual(SPLASH_KIT['water rune']);
            expect(runes[EARTH]!).toBeLessThanOrEqual(SPLASH_KIT['earth rune']);
            expect(runes[MIND]!).toBeLessThanOrEqual(2);
        }
    }
});

test('no cow can stand beside the fence tile, and a cast from it reaches the field', () => {
    initPathfinding();
    const key = (x: number, z: number) => `${x},${z}`;
    const seen = new Set([key(2660, 3344)]);
    const queue: [number, number][] = [[2660, 3344]];
    while (queue.length) {
        const [x, z] = queue.shift()!;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
            const nx = x + dx;
            const nz = z + dz;
            if (nx < 2640 || nx > 2690 || nz < 3325 || nz > 3370 || seen.has(key(nx, nz)) || !rsmod.canTravel(0, x, z, dx, dz, 2, 0, CollisionType.NORMAL)) continue;
            seen.add(key(nx, nz));
            queue.push([nx, nz]);
        }
    }
    const cows = [...seen].map(k => k.split(',').map(Number) as [number, number]);
    expect(cows.length).toBeGreaterThan(300);
    const gap = (sw: [number, number]) => Math.max(sw[0] - SPLASH_TILE.x, SPLASH_TILE.x - (sw[0] + 1), sw[1] - SPLASH_TILE.z, SPLASH_TILE.z - (sw[1] + 1), 0);
    expect(Math.min(...cows.map(gap))).toBe(2);
    const spawns: [number, number][] = [[2657, 3341], [2658, 3351], [2660, 3344], [2664, 3341], [2664, 3348], [2664, 3352], [2666, 3344], [2670, 3348], [2671, 3342], [2672, 3354]];
    expect(spawns.filter(([x, z]) => castReaches(SPLASH_TILE, { x, z })).length).toBeGreaterThanOrEqual(6);
    expect(castReaches(SPLASH_TILE, { x: 2664, z: 3341 })).toBe(true);
    expect(castReaches(SPLASH_TILE, { x: 2664, z: SPLASH_TILE.z + CAST_RANGE + 1 })).toBe(false);
});

test('a run that gained a level and then ran out of runes, ticks or cows is a finished batch, not a failed band', () => {
    for (const stop of ['supplies', 'cap', QUIET_STOP]) {
        expect(splashBatchDone(stop, 1)).toBe(true);
        expect(splashBatchDone(stop, 0)).toBe(false);
    }
    expect(QUIET_STOP).toBe('no cast in 300 ticks');
    for (const stop of ['lost hitpoints at the fence (98 of 99)', 'stopped', 'session ended', '']) {
        expect(splashBatchDone(stop, 5)).toBe(false);
    }
});

test('the coop site casts from the starter pack: the best spell the pack pays for, then Wind Strike', () => {
    const starter = [{ id: AIR, count: 25 }, { id: MIND, count: 15 }, { id: WATER, count: 6 }, { id: EARTH, count: 4 }, { id: BODY, count: 2 }];
    expect(packSpell(1, starter).component).toBe('magic:wind_strike');
    expect(packSpell(3, starter).component).toBe('magic:confuse');
    expect(packSpell(3, starter.filter(i => i.id !== BODY)).component).toBe('magic:wind_strike');
    expect(packSpell(3, []).component).toBe('magic:confuse');
    expect(splashSite().bank).toBe(true);
    expect(splashSite('coop')).toMatchObject({ bank: false, size: 1, hpFloor: 5 });
    expect(splashSite('coop').target({ id: 41, name: 'Chicken' })).toBe(true);
    expect(splashSite('coop').target({ id: 81, name: 'Cow' })).toBe(false);
    // The Lundail trip leaves the runes in the pack: no bank, and each cow takes the three lowering spells in turn.
    expect(splashSite('ardougne-pack')).toMatchObject({ tile: splashSite().tile, bank: false, debuffs: true });
    const pack = [{ id: BODY, count: 9 }, { id: WATER, count: 30 }, { id: EARTH, count: 30 }];
    expect(siteSpells(splashSite('ardougne-pack'), 19, pack).map(x => x.component)).toEqual(['magic:curse', 'magic:weaken', 'magic:confuse']);
    expect(siteSpells(splashSite('ardougne-pack'), 1, starter).map(x => x.component)).toEqual(['magic:wind_strike']);
    expect(siteSpells(splashSite('ardougne-pack'), 19, [])).toEqual([]);
    expect(siteSpells(splashSite('coop'), 19, pack).map(x => x.component)).toEqual(['magic:curse']);
    expect(() => splashSite('varrock')).toThrow('SPLASH_SITE');
});

test('pickSplashTarget lowers a fresh cow before it tries one that a spell probably still holds', () => {
    const spells = splashDebuffSpells(65, [{ id: BODY, count: 10 }, { id: WATER, count: 30 }, { id: EARTH, count: 30 }]);
    const [curse, weaken, confuse] = spells;
    expect(spells.map(s => s.component)).toEqual(['magic:curse', 'magic:weaken', 'magic:confuse']);
    const cows = [{ index: 1, distance: 3 }, { index: 2, distance: 5 }], held = new LoweredTargets();
    const pick = (tick: number) => pickSplashTarget(cows, spells, held, tick);
    expect(pick(100)).toEqual({ target: cows[0]!, spell: curse! });
    held.lowered(1, 'magic:curse', 100);
    expect(pick(105)).toEqual({ target: cows[1]!, spell: curse! });
    held.lowered(2, 'magic:curse', 105);
    // A Curse 25 ticks after the last one works one time in four. A Weaken on a cow that has none always works.
    expect(pick(125)).toEqual({ target: cows[0]!, spell: weaken! });
    held.lowered(1, 'magic:weaken', 125);
    held.lowered(2, 'magic:weaken', 126);
    expect(pick(128)).toEqual({ target: cows[0]!, spell: confuse! });
    held.missed(1, 128);
    expect(pick(129)).toEqual({ target: cows[1]!, spell: confuse! });
});

test('a cow gets all its stats back at one tick, so a cast or a refusal tells about the other spells too', () => {
    const held = new LoweredTargets();
    held.lowered(1, 'magic:curse', 100);
    held.lowered(1, 'magic:weaken', 110);
    expect(held.ready(1, 'magic:curse', 150)).toBe(0.5);
    held.refused(1, 'magic:curse', 150);
    expect(held.ready(1, 'magic:curse', 150)).toBe(0);
    expect(held.ready(1, 'magic:weaken', 150)).toBe(0);
    expect(held.ready(1, 'magic:curse', 175)).toBe(0.5);
    expect(held.ready(1, 'magic:curse', 200)).toBe(1);
    held.lowered(1, 'magic:curse', 180);
    expect(held.ready(1, 'magic:weaken', 180)).toBe(1);
    expect(held.ready(1, 'magic:curse', 180)).toBe(0);
});

test('the coop tile is open floor that sees most of the coop within reach', () => {
    initPathfinding();
    const { tile } = SPLASH_SITES.coop!;
    expect(isTileWalkable(0, tile.x, tile.z)).toBe(true);
    let seen = 0;
    let open = 0;
    for (let x = 3223; x <= 3236; x++) {
        for (let z = 3293; z <= 3303; z++) {
            if (!isTileWalkable(0, x, z)) continue;
            open++;
            if (castReaches(tile, { x, z }, CAST_RANGE, 1)) seen++;
        }
    }
    expect(seen).toBeGreaterThanOrEqual(100);
    expect(seen).toBeLessThanOrEqual(open);
});

test('elemental staff in slot 3 eliminates its rune from splashPlan and splashDebuffSpells', () => {
    const free = freeRunesFromEquipment([{ id: 1385, slot: 3 }]);
    expect([...free]).toEqual([EARTH]);
    expect(splashPlan(xpForLevel(21), 66, free)).toEqual({
        casts: 135,
        runes: { [BODY]: 135, [WATER]: 270, [EARTH]: 0, [MIND]: 0, [AIR]: 0 },
    });
    expect(splashDebuffSpells(21, [{ id: BODY, count: 1 }, { id: WATER, count: 2 }], free).map(s => s.component)).toEqual(['magic:curse']);
});

test('prepareSplashStaffAtBank equips best covering bank staff or buys Staff of earth from Zaff', async () => {
    let bankOpen = true;
    let shopOpen = false;
    let gen = 1;
    let tick = 0;
    const inv: any[] = [];
    const eq: any[] = [];
    const bank: any[] = [{ id: 995, name: 'Coins', count: 2500, slot: 0 }, { id: 1381, name: 'Staff of air', count: 1, slot: 1 }];
    const shopItems = [{ id: 1385, name: 'Staff of earth', count: 2, buyPrice: 1500, slot: 0 }];
    const walks: string[] = [];
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({ inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank }, shop: { isOpen: shopOpen, shopItems } }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => ({ level: n === 'Magic' ? 21 : 1, baseLevel: n === 'Magic' ? 21 : 1 }),
        },
        bot: {
            openBank: async () => {
                bankOpen = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                bankOpen = false;
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                const row = bank.find(r => r.id === item.id);
                row.count -= n;
                if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                inv.push({ id: item.id, name: item.name, count: n });
                gen++;
                return { success: true };
            },
            depositItem: async (item: any) => {
                const idx = inv.findIndex(r => r.id === item.id);
                const [removed] = inv.splice(idx, 1);
                const row = bank.find(r => r.id === removed.id);
                if (row) row.count += removed.count;
                else bank.push({ ...removed });
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => {
                bankOpen = false;
                const old = eq.splice(0, eq.length);
                for (const o of old) inv.push({ id: o.id, name: o.name, count: o.count });
                const idx = inv.findIndex(r => r.id === item.id);
                const [removed] = inv.splice(idx, 1);
                eq.push({ ...removed, slot: 3 });
                return { success: true };
            },
            openShop: async () => {
                shopOpen = true;
                return { success: true };
            },
            buyFromShop: async (row: any, n: number) => {
                row.count -= n;
                inv.find(i => i.id === 995).count -= row.buyPrice * n;
                inv.push({ id: row.id, name: row.id === 1385 ? 'Staff of earth' : 'Item', count: n });
                return { success: true };
            },
            closeShop: async () => {
                shopOpen = false;
                return { success: true };
            },
        },
    };
    try {
        const res = await prepareSplashStaffAtBank(s, {
            xp: xpForLevel(21),
            target: 66,
            bankSpot: { x: 3185, z: 3436 },
            allowZaffShop: true,
            stop: () => false,
            walkTo: async spot => {
                walks.push(`${spot.x},${spot.z}`);
                return true;
            },
        });
        expect(res.activeId).toBe(1385);
        expect(res.bought).toBe(1385);
        expect([...res.freeRunes]).toEqual([EARTH]);
        expect(walks).toEqual(['3203,3433', '3185,3436']);
        expect(eq[0]?.id).toBe(1385);
        expect(bank.find(i => i.id === 995)?.count).toBe(1000);
        expect(inv).toHaveLength(0);
    } finally {
        clearInterval(timer);
    }
});

function bankedSplashFixture(magic: number, bank: any[], start = { worldX: 3185, worldZ: 3436 }) {
    let tick = 0;
    let bankOpen = false;
    let shopOpen = false;
    let gen = 1;
    let closedAtBankCount = 0;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 2);
    const player = { ...start, level: 0 };
    const inv: any[] = [];
    const eq: any[] = [];
    const shopItems = [{ id: 1385, name: 'Staff of earth', count: 2, buyPrice: 1500, slot: 0 }];
    const walks: string[] = [];
    const withdraws: { id: number; n: number; worldX: number }[] = [];
    let invAtCombatStart: { id: number; count: number }[] = [];
    let bankAtCombatStart: { id: number; count: number }[] = [];

    const s: any = {
        tick: () => tick,
        ended: new Promise<void>(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        direct: async () => ({ success: true }),
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({
                tick,
                player,
                inventory: inv,
                equipment: eq,
                bank: { isOpen: bankOpen, items: bank },
                shop: { isOpen: shopOpen, shopItems },
                nearbyNpcs: [],
                nearbyLocs: [],
                nearbyPlayers: [],
                gameMessages: [],
            }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => {
                if (n === 'Magic') return { level: magic, baseLevel: magic };
                if (n === 'Hitpoints') return { level: 10, baseLevel: 10 };
                return { level: 1, baseLevel: 1 };
            },
            getSkillXp: (n: string) => (n === 'Magic' ? xpForLevel(magic) : 0),
        },
        bot: {
            openBank: async () => {
                bankOpen = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                bankOpen = false;
                if (player.worldX === 2619 && closedAtBankCount === 0) {
                    closedAtBankCount++;
                    invAtCombatStart = inv.map(i => ({ id: i.id, count: i.count }));
                    bankAtCombatStart = bank.map(i => ({ id: i.id, count: i.count }));
                }
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                withdraws.push({ id: item.id, n, worldX: player.worldX });
                const row = bank.find(r => r.id === item.id);
                row.count -= n;
                if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                inv.push({ id: item.id, name: item.name, count: n, slot: inv.length });
                gen++;
                return { success: true };
            },
            depositItem: async (item: any, n: number) => {
                const idx = inv.findIndex(r => r.id === item.id);
                const cur = inv[idx];
                const amt = n === -1 ? cur.count : n;
                cur.count -= amt;
                if (cur.count <= 0) inv.splice(idx, 1);
                const row = bank.find(r => r.id === item.id);
                if (row) row.count += amt;
                else bank.push({ id: item.id, name: item.name, count: amt, slot: bank.length });
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => {
                bankOpen = false;
                const old = eq.splice(0, eq.length);
                for (const o of old) inv.push({ id: o.id, name: o.name, count: o.count });
                const idx = inv.findIndex(r => r.id === item.id);
                const [removed] = inv.splice(idx, 1);
                eq.push({ ...removed, slot: 3 });
                return { success: true };
            },
            openShop: async () => {
                shopOpen = true;
                return { success: true };
            },
            buyFromShop: async (row: any, n: number) => {
                row.count -= n;
                inv.find(i => i.id === 995).count -= row.buyPrice * n;
                inv.push({ id: row.id, name: row.name, count: n, slot: inv.length });
                return { success: true };
            },
            closeShop: async () => {
                shopOpen = false;
                return { success: true };
            },
        },
    };

    const walkTo = async (spot: { x: number; z: number }) => {
        walks.push(`${spot.x},${spot.z}`);
        player.worldX = spot.x;
        player.worldZ = spot.z;
        return true;
    };
    return { s, eq, bank, walks, withdraws, walkTo, closed: () => closedAtBankCount > 0, atStart: () => ({ inv: invAtCombatStart, bank: bankAtCombatStart }), end: () => clearInterval(timer) };
}

test('runSplash captures east-side start before walking to Ardougne, buys Zaff Staff of earth, equips it, and withdraws 0 Earth runes', async () => {
    const f = bankedSplashFixture(21, [
        { id: 995, name: 'Coins', count: 2500, slot: 0 },
        { id: BODY, name: 'Body rune', count: 135, slot: 1 },
        { id: WATER, name: 'Water rune', count: 270, slot: 2 },
        { id: EARTH, name: 'Earth rune', count: 405, slot: 3 },
    ]);
    try {
        const res = await runSplash(f.s, { target: 66, cap: 500, stop: f.closed, walkTo: f.walkTo });
        expect(res.stop).toBe('stopped');
        expect(f.walks).toEqual(['3203,3433', '3185,3436', '2619,3332']);
        expect(f.eq[0]?.id).toBe(1385);
        expect(f.atStart().inv.find(i => i.id === BODY)?.count).toBe(135);
        expect(f.atStart().inv.find(i => i.id === WATER)?.count).toBe(270);
        expect(f.atStart().inv.find(i => i.id === EARTH)).toBeUndefined();
        expect(f.atStart().bank.find(i => i.id === EARTH)?.count).toBe(405);
        expect(f.withdraws.some(w => w.id === EARTH)).toBe(false);
        expect(f.bank.find(i => i.id === 995)?.count).toBe(1000);
    } finally {
        f.end();
    }
});

test('a banked run under Magic 3 casts Wind Strike with its mind and air runes; with none it stops for supplies', async () => {
    const kit = () => [
        { id: MIND, name: 'Mind rune', count: 2, slot: 0 },
        { id: AIR, name: 'Air rune', count: 2, slot: 1 },
        { id: BODY, name: 'Body rune', count: 10, slot: 2 },
        { id: WATER, name: 'Water rune', count: 30, slot: 3 },
        { id: EARTH, name: 'Earth rune', count: 30, slot: 4 },
    ];
    const f = bankedSplashFixture(1, kit(), { worldX: 2619, worldZ: 3332 });
    try {
        const res = await runSplash(f.s, { target: 66, cap: 500, stop: f.closed, walkTo: f.walkTo });
        expect(f.atStart().inv.find(i => i.id === MIND)?.count).toBe(2);
        expect(f.atStart().inv.find(i => i.id === AIR)?.count).toBe(2);
        expect(res.stop).toBe('stopped');
    } finally {
        f.end();
    }
    const none = bankedSplashFixture(1, kit().filter(i => i.id !== MIND), { worldX: 2619, worldZ: 3332 });
    try {
        expect((await runSplash(none.s, { target: 66, cap: 500, stop: none.closed, walkTo: none.walkTo })).stop).toBe('supplies');
    } finally {
        none.end();
    }
    expect(bankedSplashSpells(1, [{ id: MIND, count: 2 }, { id: AIR, count: 2 }]).map(s => s.component)).toEqual(['magic:wind_strike']);
    expect(bankedSplashSpells(2, [{ id: MIND, count: 1 }])).toEqual([]);
    expect(bankedSplashSpells(3, [{ id: MIND, count: 2 }, { id: AIR, count: 2 }])).toEqual([]);
    expect(bankedSplashSpells(11, [{ id: BODY, count: 1 }, { id: WATER, count: 3 }, { id: EARTH, count: 3 }, { id: MIND, count: 2 }, { id: AIR, count: 2 }]).map(s => s.component)).toEqual([
        'magic:weaken',
        'magic:confuse',
    ]);
});

// --- Prayer flicking and incoming protection tests ---

function prayerFixture() {
    let tick = 0;
    let timer = 0;
    let toggles = 0;
    let lost = false;
    let nativeActive = false;
    let loseFrom = Infinity;
    let workerAttacks = 0;
    let resumes = 0;
    let resumeMode = 'normal';
    const listeners = new Set<() => void>();
    const prayers = { activePrayers: Array(15).fill(false), prayerPoints: 99, prayerLevel: 99 };
    const player = { lifeId: 1, respawnCount: 0, isDead: false, level: 0, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } };
    const npc = { kind: 'npc', index: 7, id: 81, x: 1, z: 1, distance: 1, reachable: true, hp: 8, maxHp: 8, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    const state = { player, prayers, nearbyPlayers: [] as any[], nearbyNpcs: [npc], combatEvents: [] as any[] };
    const engage = () => {
        player.combat = { inCombat: true, targetType: 'npc', targetIndex: 7 };
        npc.inCombat = true;
        npc.targetIndex = 32769;
    };
    const s: any = {
        name: 'owned',
        client: { selfSlot: 1 },
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        ended: new Promise(() => {}),
        bot: {
            attack: async (n: any) => {
                expect(n.id).toBe(81);
                expect(n.index).toBe(7);
                workerAttacks++;
                engage();
                return { success: true };
            },
        },
        sdk: {
            getState: () => state,
            getPrayerState: () => prayers,
            isPrayerActive: (i: number) => prayers.activePrayers[i],
            getSkill: () => ({ level: 99 }),
            sendInteractNpc: async (index: number, op: number) => {
                expect([index, op]).toEqual([7, 2]);
                resumes++;
                if (resumeMode !== 'unknown') engage();
                return { success: resumeMode === 'normal', message: 'injected lost response' };
            },
            sendTogglePrayer: async (i: number) => {
                toggles++;
                player.combat = { inCombat: false, targetType: 'none', targetIndex: -1 };
                nativeActive = !nativeActive;
                timer = nativeActive ? 5 : 0;
                if (lost || toggles >= loseFrom) return { success: false, message: 'lost response, publication unavailable' };
                prayers.activePrayers[i] = !prayers.activePrayers[i];
                if (prayers.activePrayers[i]) timer = 5;
                else timer = 0;
                return { success: !lost, message: lost ? 'lost response' : 'sent' };
            },
        },
    };
    const step = async () => {
        tick++;
        if (timer > 0 && --timer === 0) {
            if (!lost && toggles < loseFrom) prayers.prayerPoints--;
            timer = 5;
        }
        state.combatEvents = player.combat.targetType === 'npc' && tick % 4 === 0 ? [{ tick, observationId: tick, type: 'damage_dealt', sourceType: 'player', targetType: 'npc', targetIndex: 7, damage: 0 }] : [];
        for (const cb of listeners) cb();
        for (let n = 0; n < 12; n++) await Promise.resolve();
    };
    return {
        s,
        state,
        prayers,
        step,
        toggles: () => toggles,
        workerAttacks: () => workerAttacks,
        resumes: () => resumes,
        resumeMode: (mode: string) => {
            resumeMode = mode;
        },
        lose: () => {
            lost = true;
        },
        loseAfter: (n: number) => {
            loseFrom = n;
        },
        nativeActive: () => nativeActive,
    };
}
const prayerOptions = { prayer: 10, cap: 100, hpFloor: 40 };

test('native five-tick drain model distinguishes finite resets from holding during actual owned combat observations', async () => {
    for (const mode of ['flick', 'hold'] as const) {
        const f = prayerFixture();
        const r = await withCombatPrayer(f.s, { ...prayerOptions, mode }, async stop => {
            await f.s.bot.attack(f.state.nearbyNpcs[0]);
            for (let n = 0; n < 24 && !stop(); n++) await f.step();
            return { banked: true };
        });
        expect(r.ok).toBe(true);
        expect(r.restored).toBe(true);
        expect(r.result?.banked).toBe(true);
        expect(r.attacksObserved).toBe(6);
        expect(r.attacksWithPrayerObserved).toBeGreaterThan(0);
        expect(r.attackResumptions).toBeGreaterThan(0);
        expect(f.workerAttacks()).toBe(1);
        expect(f.prayers.activePrayers.some(Boolean)).toBe(false);
        if (mode === 'flick') {
            expect(r.spent).toBe(0);
            expect(r.cycles).toBeGreaterThan(0);
        } else {
            expect(r.spent).toBeGreaterThan(0);
        }
    }
});

test('lagged lost activation or lost reset OFF cannot authorize another toggle or claim restoration', async () => {
    for (const loseAt of [1, 2]) {
        const f = prayerFixture();
        f.loseAfter(loseAt);
        const clock = setInterval(() => {
            void f.step();
        }, 1);
        try {
            const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
                await f.s.bot.attack(f.state.nearbyNpcs[0]);
                for (let n = 0; n < 30 && !stop(); n++) await f.step();
                expect(stop()).toBe(true);
            });
            expect(r.ok).toBe(false);
            expect(r.failure).toContain('uncertain');
            expect(r.prayerStateUncertain).toBe(true);
            expect(r.restored).toBe(false);
            expect(f.toggles()).toBe(loseAt);
            expect(f.nativeActive()).toBe(loseAt === 1);
        } finally {
            clearInterval(clock);
        }
    }
});

test('a mutable player replacement cannot receive prayer cleanup intended for the original life', async () => {
    const f = prayerFixture();
    const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
        await f.s.bot.attack(f.state.nearbyNpcs[0]);
        await f.step();
        expect(f.toggles()).toBe(1);
        f.state.player.lifeId = 2;
        await f.step();
        expect(stop()).toBe(true);
    });
    expect(r.ok).toBe(false);
    expect(r.restored).toBe(false);
    expect(f.toggles()).toBe(1);
});

test('a rejected post-dispatch observation cannot turn the cached OFF state into restored proof', async () => {
    const f = prayerFixture();
    let nativeOn = false;
    let dispatches = 0;
    f.s.sdk.sendTogglePrayer = async () => {
        dispatches++;
        nativeOn = true;
        f.s.sdk.getState = () => {
            throw Error('injected observation failure');
        };
        return { success: true };
    };
    const result = await withCombatPrayer(f.s, prayerOptions, async () => {
        await f.s.bot.attack(f.state.nearbyNpcs[0]);
        await f.step();
    });
    expect(result.ok).toBe(false);
    expect(result.restored).toBe(false);
    expect(result.prayerStateUncertain).toBe(true);
    expect(dispatches).toBe(1);
    expect(nativeOn).toBe(true);
    expect(result.failure).toContain('observation failure');
});

test('foreign combat and operator stop halt the existing consumer and restore the original all-off state', async () => {
    for (const foreign of [true, false]) {
        const f = prayerFixture();
        let halted = false;
        const r = await withCombatPrayer(f.s, { ...prayerOptions, stop: () => halted }, async stop => {
            await f.s.bot.attack(f.state.nearbyNpcs[0]);
            await f.step();
            if (foreign) f.state.nearbyPlayers.push({ x: 1, z: 1 });
            else halted = true;
            await f.step();
            expect(stop()).toBe(true);
        });
        expect(r.ok).toBe(false);
        expect(r.restored).toBe(true);
        expect(f.prayers.activePrayers.some(Boolean)).toBe(false);
    }
});

test('missing prayer state, conflicting prayers and invalid offensive choices fail before the consumer', async () => {
    const f = prayerFixture();
    let ran = false;
    await expect(
        withCombatPrayer(f.s, { ...prayerOptions, prayer: 14 }, async () => {
            ran = true;
        }),
    ).rejects.toThrow('offensive');
    f.prayers.activePrayers[1] = true;
    await expect(
        withCombatPrayer(f.s, prayerOptions, async () => {
            ran = true;
        }),
    ).rejects.toThrow('all prayers off');
    expect(ran).toBe(false);
    expect(f.toggles()).toBe(0);
});

test('lost successful resume reply reconciles one same-cow dispatch after observed prayer ON', async () => {
    const f = prayerFixture();
    const original = f.s.bot.attack;
    f.resumeMode('lost-reply');
    const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
        await f.s.bot.attack(f.state.nearbyNpcs[0]);
        for (let n = 0; n < 24 && !stop(); n++) await f.step();
        return { banked: true };
    });
    expect(r.ok).toBe(true);
    expect(r.attackStateUncertain).toBe(false);
    expect(f.workerAttacks()).toBe(1);
    expect(f.resumes()).toBe(r.attackResumptions);
    expect(f.s.bot.attack).toBe(original);
});

test('unknown resume outcome stops after one packet and restores known owned prayer state', async () => {
    const f = prayerFixture();
    const original = f.s.bot.attack;
    f.resumeMode('unknown');
    const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
        await f.s.bot.attack(f.state.nearbyNpcs[0]);
        for (let n = 0; n < 24 && !stop(); n++) await f.step();
        expect(stop()).toBe(true);
        return { banked: true };
    });
    expect(r.ok).toBe(false);
    expect(r.attackStateUncertain).toBe(true);
    expect(r.failure).toContain('unconfirmed');
    expect(f.resumes()).toBe(1);
    expect(f.workerAttacks()).toBe(1);
    expect(r.restored).toBe(true);
    expect(f.s.bot.attack).toBe(original);
});

test('prayer activation cannot resume a replaced, foreign, distant, dead or wrong-life bound cow', async () => {
    for (const mode of ['id', 'index', 'private-owner', 'peer', 'distance', 'dead', 'life']) {
        const f = prayerFixture();
        const toggle = f.s.sdk.sendTogglePrayer;
        f.s.sdk.sendTogglePrayer = async (i: number) => {
            const r = await toggle(i);
            if (f.prayers.activePrayers[i]) {
                if (mode === 'id') f.state.nearbyNpcs[0]!.id = 82;
                if (mode === 'index') f.state.nearbyNpcs[0]!.index = 8;
                if (mode === 'private-owner') f.state.nearbyNpcs[0]!.targetIndex = 32770;
                if (mode === 'peer') f.state.nearbyPlayers.push({ x: 11, z: 1 });
                if (mode === 'distance') f.state.nearbyNpcs[0]!.distance = 3;
                if (mode === 'dead') f.state.nearbyNpcs[0]!.hp = 0;
                if (mode === 'life') f.state.player.lifeId = 2;
            }
            return r;
        };
        const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
            await f.s.bot.attack(f.state.nearbyNpcs[0]);
            for (let n = 0; n < 10 && !stop(); n++) await f.step();
        });
        expect(r.ok).toBe(false);
        expect(f.workerAttacks()).toBe(1);
        expect(f.resumes()).toBe(0);
    }
});

test('only the existing accepted cow input is bound and method ownership is restored', async () => {
    const f = prayerFixture();
    let inputs = 0;
    const rejected = async () => {
        inputs++;
        return { success: false, message: 'unknown dispatch' };
    };
    f.s.bot.attack = rejected;
    const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
        await f.s.bot.attack(f.state.nearbyNpcs[0]);
        expect(stop()).toBe(true);
        await f.step();
    });
    expect(r.ok).toBe(false);
    expect(inputs).toBe(1);
    expect(f.toggles()).toBe(0);
    expect(f.resumes()).toBe(0);
    expect(f.s.bot.attack).toBe(rejected);
});

test('another input owner cannot receive same-cow retargets or be overwritten on cleanup', async () => {
    const f = prayerFixture();
    const toggle = f.s.sdk.sendTogglePrayer;
    const other = async () => ({ success: false });
    f.s.sdk.sendTogglePrayer = async (i: number) => {
        const r = await toggle(i);
        if (f.prayers.activePrayers[i]) f.s.bot.attack = other;
        return r;
    };
    const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
        await f.s.bot.attack(f.state.nearbyNpcs[0]);
        for (let n = 0; n < 10 && !stop(); n++) await f.step();
    });
    expect(r.ok).toBe(false);
    expect(f.resumes()).toBe(0);
    expect(f.s.bot.attack).toBe(other);
});

test('input ownership change before prayer activation produces no prayer or resume packets', async () => {
    const f = prayerFixture();
    const other = async () => ({ success: false });
    const r = await withCombatPrayer(f.s, prayerOptions, async stop => {
        await f.s.bot.attack(f.state.nearbyNpcs[0]);
        f.s.bot.attack = other;
        await f.step();
        expect(stop()).toBe(true);
    });
    expect(r.ok).toBe(false);
    expect(f.toggles()).toBe(0);
    expect(f.resumes()).toBe(0);
    expect(f.s.bot.attack).toBe(other);
});

function incomingFixture() {
    let tick = 0;
    let xp = 0;
    let health = 99;
    let toggles = 0;
    let casts = 0;
    let mode = '';
    let unknown = false;
    const listeners = new Set<() => void>();
    const prayers = { activePrayers: Array(15).fill(false), prayerPoints: 99, prayerLevel: 99 };
    const player: any = { name: 'Owned', worldX: 1, worldZ: 1, level: 0, lifeId: 1, respawnCount: 0, isDead: false, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } };
    const npc: any = { id: 7, index: 7, name: 'Farmer', x: 2, z: 1, distance: 1, reachable: true, hp: 12, maxHp: 12, inCombat: false, targetIndex: -1, animId: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    const inventory: any[] = [{ id: 558, count: 10, slot: 0 }];
    const native = { type: { id: 7 } };
    const client: any = { var: Object.assign([], { 108: 0 }), selfSlot: 1, npc: { 7: native }, executeBotAction: () => ({ success: true }) };
    const state: any = { player, prayers, nearbyNpcs: [npc], nearbyPlayers: [], gameMessages: [], combatEvents: [], dialog: { isOpen: false }, interface: { isOpen: false }, bank: { isOpen: false } };
    const s: any = {
        name: 'Owned',
        client,
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        sdk: {
            getState: () => state,
            getStateAge: () => 0,
            getPrayerState: () => prayers,
            isPrayerActive: (i: number) => prayers.activePrayers[i],
            getInventory: () => inventory,
            getEquipment: () => [{ id: 1381, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
            getSkill: () => ({ level: health, baseLevel: 99 }),
            getSkillXp: (name: string) => (name === 'Magic' ? xp : 0),
            sendTogglePrayer: async (i: number) => {
                toggles++;
                if (mode === 'owner') client.executeBotAction = () => ({ success: false });
                if (mode === 'life') player.lifeId++;
                if (mode === 'peer') state.nearbyPlayers = [{ name: 'Foreign' }];
                if (mode === 'unknown') {
                    unknown = true;
                    return { success: false };
                }
                prayers.activePrayers[i] = !prayers.activePrayers[i];
                player.combat.targetType = 'none';
                return { success: true };
            },
        },
        direct: async (a: any) => {
            if (a.type === 'spellOnNpc') {
                if (!prayers.activePrayers[14]) throw Error('paid before protection');
                casts++;
                if (mode === 'castUnknown') return { success: true };
                inventory[0].count--;
                xp += 5.5;
                player.combat = { inCombat: true, targetType: 'npc', targetIndex: 7 };
                npc.inCombat = true;
                npc.targetIndex = 32769;
            }
            return { success: true };
        },
    };
    const step = () => {
        tick++;
        if (npc.inCombat && tick % 6 === 0) {
            npc.animId = 433;
            if (!prayers.activePrayers[14]) health--;
        } else {
            npc.animId = -1;
        }
        for (const cb of [...listeners]) cb();
    };
    return {
        s,
        player,
        npc,
        client,
        prayers,
        inventory,
        step,
        tick: () => tick,
        casts: () => casts,
        toggles: () => toggles,
        unknown: () => unknown,
        mode: (m: string) => {
            mode = m;
        },
    };
}
const incomingOptions = { cap: 100, hpFloor: 70, spell: 'wind_strike' };

test('incoming native profile is explicit Farmer7/rate6/attack433/melee14 rather than inventing cow rate', () => {
    expect(incomingFarmerProfile()).toMatchObject({ npc: 7, rate: 6, anim: 433, prayer: 14, lead: 2 });
});

test('actual runNpcMagic gets initial protection before paid cast and finite conservative incoming resets', async () => {
    const f = incomingFixture();
    const timer = setInterval(f.step, 1);
    try {
        const r = await withIncomingProtection(f.s, incomingOptions, async (owned, stop, finish) => {
            const m = await runNpcMagic(owned, nativeNpcSpell('wind_strike'), { npc: 7, casts: 3, cap: 80, members: true, stop });
            finish();
            return m;
        });
        expect(r.ok).toBe(true);
        expect(r.result?.casts).toBe(3);
        expect(f.casts()).toBe(3);
        expect(f.inventory[0].count).toBe(7);
        expect(r.attacksObserved).toBeGreaterThan(0);
        expect(r.attacksProtected).toBe(r.attacksObserved);
        expect(r.cycles).toBeGreaterThan(0);
        expect(r.restored).toBe(true);
        expect(f.prayers.activePrayers.some(Boolean)).toBe(false);
    } finally {
        clearInterval(timer);
    }
});

test('initial protection lost life/executor/peer or unknown toggle forbids first worker paid cast', async () => {
    for (const mode of ['owner', 'life', 'peer', 'unknown']) {
        const f = incomingFixture();
        f.mode(mode);
        const timer = setInterval(f.step, 1);
        try {
            const r = await withIncomingProtection(f.s, incomingOptions, owned =>
                runNpcMagic(owned, nativeNpcSpell('wind_strike'), { npc: 7, casts: 1, cap: 20, members: true }),
            );
            expect(r.ok).toBe(false);
            expect(f.casts()).toBe(0);
            expect(f.toggles()).toBeLessThanOrEqual(mode === 'peer' ? 2 : 1);
            if (mode === 'unknown') expect(r.prayerStateUncertain).toBe(true);
        } finally {
            clearInterval(timer);
        }
    }
});

test('unconfirmed prior paid-worker input never authorizes a second cast or retired success', async () => {
    const f = incomingFixture();
    f.mode('castUnknown');
    const timer = setInterval(f.step, 1);
    try {
        const r = await withIncomingProtection(f.s, incomingOptions, async (owned, _stop, finish) => {
            await owned.direct({ type: 'spellOnNpc', npcIndex: 7, spellComponent: 1152 } as any);
            finish();
        });
        expect(r.ok).toBe(false);
        expect(f.casts()).toBe(1);
        expect(r.failure).toContain('unconfirmed');
    } finally {
        clearInterval(timer);
    }
});

test('new private owner or reused bound NPC after first paid receipt stops without another spell', async () => {
    for (const change of ['foreign', 'reuse', 'life']) {
        const f = incomingFixture();
        const timer = setInterval(() => {
            f.step();
            if (f.tick() === 5) {
                if (change === 'foreign') f.npc.targetIndex = 32770;
                if (change === 'reuse') f.client.npc[7] = { type: { id: 7 } };
                if (change === 'life') f.player.lifeId++;
            }
        }, 1);
        try {
            const r = await withIncomingProtection(f.s, incomingOptions, (owned, stop) =>
                runNpcMagic(owned, nativeNpcSpell('wind_strike'), { npc: 7, casts: 3, cap: 80, members: true, stop }),
            );
            expect(r.ok).toBe(false);
            expect(f.casts()).toBe(1);
            expect(f.inventory[0].count).toBe(9);
        } finally {
            clearInterval(timer);
        }
    }
});

test('lost OFF publication permits no repeated prayer or following paid cast', async () => {
    const f = incomingFixture();
    const toggle = f.s.sdk.sendTogglePrayer;
    f.s.sdk.sendTogglePrayer = async (i: number) => {
        if (f.toggles() === 1) f.mode('unknown');
        return toggle(i);
    };
    const timer = setInterval(f.step, 1);
    try {
        const r = await withIncomingProtection(f.s, incomingOptions, (owned, stop) =>
            runNpcMagic(owned, nativeNpcSpell('wind_strike'), { npc: 7, casts: 3, cap: 80, members: true, stop }),
        );
        expect(r.ok).toBe(false);
        expect(r.prayerStateUncertain).toBe(true);
        expect(f.toggles()).toBe(2);
        // 5t/cast fires casts 1 and 2 (ticks 0 and 5) before Farmer's tick-6 attack triggers the lost OFF toggle; cast 3 is blocked.
        expect(f.casts()).toBe(2);
    } finally {
        clearInterval(timer);
    }
});

// --- Combat WorkerModule integration tests for magic & prayer modes ---

describe('combatWorkerModule magic and prayer modes', () => {
    const emptyWorld: WorkerWorldView = { at: Date.now(), side: 'local', server: 'localhost:8888', accounts: {} };
    const makeAcct = (overrides: Partial<WorkerAccountView> = {}): WorkerAccountView => ({
        name: 'MagicTester',
        side: 'local',
        protectedClock: false,
        skills: { Magic: { level: 55, xp: 170_000 }, Hitpoints: { level: 50, xp: 105_000 }, Prayer: { level: 43, xp: 55_000 } },
        quests: {},
        inventory: {},
        equipment: {},
        bank: { items: {}, observedAt: Date.now(), trusted: true },
        pos: { x: 3253, z: 3420, level: 0 },
        ...overrides,
    });

    test('preflight and estimate cover magic-order, magic-npc, magic-splash, magic-splash-coop, and prayer-flick', () => {
        const acct = makeAcct();
        for (const mode of ['magic-order', 'magic-npc', 'magic-splash', 'magic-splash-coop', 'prayer-flick'] as const) {
            expect(COMBAT_SITES[mode]).toBeDefined();
            const pre = combatPreflight(acct, { mode }, emptyWorld);
            expect(() => validatePreflightResult(pre)).not.toThrow();
            expect(pre.ok).toBe(true);
            const est = combatEstimate(acct, { mode }, emptyWorld);
            expect(() => validateRateEstimate(est)).not.toThrow();
        }
        const f2pBlocked = combatPreflight(acct, { mode: 'magic-splash', members: false }, emptyWorld);
        expect(f2pBlocked.ok).toBe(false);
        const lowPrayer = combatPreflight(makeAcct({ skills: { Magic: { level: 10, xp: 1200 }, Hitpoints: { level: 10, xp: 1154 }, Prayer: { level: 0, xp: 0 } } }), { mode: 'prayer-flick' }, emptyWorld);
        expect(lowPrayer.ok).toBe(false);
    });

    test('runCombatModuleSession dispatches magic-npc cleanly and validates RunOutcome', async () => {
        let tick = 0;
        let xp = 0;
        const listeners = new Set<() => void>();
        const stock: Record<number, number> = { 556: 5, 558: 5 };
        const inventory = () => Object.entries(stock).filter(([, n]) => n > 0).map(([id, count], slot) => ({ id: Number(id), count, slot }));
        const player = { worldX: 3229, worldZ: 3298, lifeId: 1, respawnCount: 0, level: 0, isDead: false };
        const chicken: any = { id: 41, index: 7, hp: 3, inCombat: false, reachable: true, distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const session = {
            name: 'ModuleNpcMagic',
            tick: () => tick,
            onTick: (cb: () => void) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
            },
            ended: new Promise<void>(() => {}),
            client: { selfSlot: 1, var: Array(109).fill(0) },
            sdk: {
                getState: () => ({ player, inventory: inventory(), equipment: [], nearbyNpcs: [chicken], nearbyPlayers: [], combatEvents: [] }),
                getInventory: inventory,
                getEquipment: () => [],
                getSkill: () => ({ level: 50, baseLevel: 50 }),
                getSkillXp: (n: string) => (n === 'Magic' ? xp : 0),
            },
            bot: { dismissBlockingUI: async () => {} },
            direct: async () => {
                stock[556]!--;
                stock[558]!--;
                xp += 55;
                return { success: true };
            },
        } as unknown as CombatSession;
        const timer = setInterval(() => {
            tick++;
            for (const fn of [...listeners]) fn();
        }, 1);
        try {
            const outcome = await runCombatModuleSession(session, { mode: 'magic-npc', args: ['wind_strike', '41', '2', '100'] });
            expect(() => validateRunOutcome(outcome)).not.toThrow();
            expect(outcome.kind).toBe('target_met');
            expect(outcome.activityId).toBe('combat:magic-npc');
            if (outcome.kind === 'target_met') {
                expect(outcome.unitsCompleted).toBe(2);
                expect(outcome.xpGained?.Magic).toBe(110);
            }
        } finally {
            clearInterval(timer);
        }
    });

    test('runCombatModuleSession classifies splash supply exhaustion as missing_supply', async () => {
        const session = {
            name: 'ModuleSplashShort',
            tick: () => 0,
            onTick: () => () => {},
            ended: new Promise<void>(() => {}),
            bankObservation: () => null,
            sdk: {
                getState: () => ({
                    player: { worldX: 3229, worldZ: 3292, level: 0 },
                    inventory: [],
                    equipment: [],
                    nearbyNpcs: [],
                    nearbyLocs: [],
                    nearbyPlayers: [],
                    gameMessages: [],
                }),
                getInventory: () => [],
                getEquipment: () => [],
                getSkill: (n: string) => ({ level: n === 'Hitpoints' ? 10 : 1, baseLevel: n === 'Hitpoints' ? 10 : 1 }),
                getSkillXp: (n: string) => (n === 'Magic' ? 0 : 1154),
            },
        } as unknown as CombatSession;
        const outcome = await combatWorkerModule.run(session, { mode: 'magic-splash-coop', targetLevel: 8, capTicks: 100 });
        expect(() => validateRunOutcome(outcome)).not.toThrow();
        expect(outcome.kind).toBe('missing_supply');
        expect(outcome.activityId).toBe('combat:magic-splash-coop');
    });
});

test('the coop site takes Wind Strike runes from a bank in reach when the pack has none', async () => {
    const coop = SPLASH_SITES.coop!;
    const bank = () => [
        { id: MIND, name: 'Mind rune', count: 40, slot: 0 },
        { id: AIR, name: 'Air rune', count: 40, slot: 1 },
    ];
    const f = bankedSplashFixture(1, bank(), { worldX: coop.tile.x, worldZ: coop.tile.z });
    const close = f.s.bot.closeBank;
    let staged = false;
    f.s.bot.closeBank = async () => { staged = true; return close(); };
    try {
        // Magic 1, an empty pack and the coop site: without bank staging the run stops at once on supplies.
        const res = await runSplash(f.s, { target: 19, cap: 500, site: coop, stop: () => staged, walkTo: f.walkTo });
        expect(res.stop).not.toBe('supplies');
        expect(f.withdraws.map(w => w.id).sort()).toEqual([AIR, MIND].sort());
        expect(f.s.sdk.getInventory().find((i: { id: number }) => i.id === MIND)?.count).toBeGreaterThan(0);
    } finally {
        f.end();
    }
    const empty = bankedSplashFixture(1, [], { worldX: coop.tile.x, worldZ: coop.tile.z });
    try {
        expect((await runSplash(empty.s, { target: 19, cap: 500, site: coop, stop: () => false, walkTo: empty.walkTo })).stop).toBe('supplies');
        expect(empty.withdraws).toEqual([]);
    } finally {
        empty.end();
    }
});

test('planOwnRuneCurseEssence stages Water->46->Body->Water and counts exact air<5 essence', () => {
    const p66 = planOwnRuneCurseEssence({
        magicXp: xpForLevel(31),
        targetLevel: 66,
        rcXp: 0,
        ownedBody: 0,
        ownedWater: 0,
        ownedEssence: 0,
        magicLevel: 31,
    });
    expect(p66.site).toBe('aubury');
    expect(p66.phases[0]?.altar).toBe('air');
    expect(p66.phases.some(p => p.altar === 'water')).toBe(true);
    expect(p66.phases.some(p => p.altar === 'body')).toBe(true);
    expect(p66.waterNeeded).toBe(p66.bodyNeeded * 2);

    const p99 = planOwnRuneCurseEssence({
        magicXp: xpForLevel(66),
        targetLevel: 99,
        rcXp: xpForLevel(35),
        ownedBody: 0,
        ownedWater: 0,
        ownedEssence: 0,
        magicLevel: 66,
    });
    expect(p99.site).toBe('distentor');
    // At RC 35 -> 99: Water stages first until RC 46, then Body at 2x pushes past 57, then Water at 4x.
    expect(p99.phases.map(p => p.altar)).toEqual(['water', 'body', 'water']);
    expect(p99.totalEssenceNeeded).toBeLessThan(1450);

    const p66Unarmored = planOwnRuneCurseEssence({
        magicXp: xpForLevel(31),
        targetLevel: 66,
        rcXp: 0,
        ownedBody: 0,
        ownedWater: 0,
        ownedEssence: 0,
        magicLevel: 31,
        unarmored: true,
    });
    expect(p66Unarmored.bodyNeeded).toBeGreaterThan(p66.bodyNeeded);
    expect(p66Unarmored.waterNeeded).toBeGreaterThan(p66.waterNeeded);
});

test('planOwnRuneCurseEssence trains Runecraft 20 before Body when owned Water skips the Water stage', () => {
    const plan = planOwnRuneCurseEssence({
        magicXp: xpForLevel(31),
        targetLevel: 66,
        rcXp: xpForLevel(5),
        ownedBody: 0,
        ownedWater: 100_000,
        ownedEssence: 0,
        magicLevel: 31,
    });
    expect(plan.waterShort).toBe(0);
    expect(plan.bodyShort).toBeGreaterThan(0);
    const bodyAt = plan.phases.findIndex(p => p.altar === 'body');
    expect(bodyAt).toBeGreaterThan(0);
    const xpEach: Record<string, number> = { air: 5, mind: 5.5, water: 6, body: 7.5 };
    const xpBeforeBody = plan.phases.slice(0, bodyAt).reduce((n, p) => n + p.essence * (xpEach[p.altar] ?? 0) * RUNE_BANK_XP_RATE, xpForLevel(5));
    expect(xpBeforeBody).toBeGreaterThanOrEqual(xpForLevel(20));
    expect(plan.phases[bodyAt - 1]).toMatchObject({ altar: 'water', targetLevel: 20 });
});

test('runOwnRuneCurse keeps allowZaffShop=false when Staff of earth is owned and crafts+equips -65 splash armor', async () => {
    let tick = 0;
    let magicLevel = 66;
    let mXp = xpForLevel(66);
    let rcLevel = 35;
    let rXp = xpForLevel(35);
    let gen = 0;
    let open = false;
    const inv: any[] = [];
    const eq: any[] = [];
    const bank: any[] = [
        { id: 1385, name: 'Staff of earth', count: 1 },
        { id: 1275, name: 'Rune pickaxe', count: 1 },
        { id: 1444, name: 'Water talisman', count: 1 },
        { id: 1446, name: 'Body talisman', count: 1 },
        { id: 2351, name: 'Iron bar', count: 13 },
        { id: 1751, name: 'Blue dragonhide', count: 1 },
        { id: 995, name: 'Coins', count: 200 },
    ];
    const seen: string[] = [];
    let splashZaffOpt: boolean | undefined;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => { tick++; for (const f of listeners) f(); }, 1);
    const s: any = {
        name: 'own-curse-mock',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
        bankObservation: () => (open ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({ player: { worldX: 2613, worldZ: 3092, level: 0, lifeId: 1 }, bank: { isOpen: open, items: bank }, inventory: inv, equipment: eq }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => n === 'Magic'
                ? { baseLevel: magicLevel, level: magicLevel, experience: mXp }
                : n === 'Runecraft'
                    ? { baseLevel: rcLevel, level: rcLevel, experience: rXp }
                    : n === 'Smithing'
                        ? { baseLevel: 35, level: 35, experience: 10000 }
                        : n === 'Crafting'
                            ? { baseLevel: 66, level: 66, experience: 50000 }
                            : { baseLevel: 50, level: 50, experience: 20000 },
            getSkillXp: (n: string) => n === 'Magic' ? mXp : n === 'Runecraft' ? rXp : 10000,
        },
        bot: {
            openBank: async () => { open = true; gen++; return { success: true }; },
            closeBank: async () => { open = false; return { success: true }; },
            withdrawItem: async (item: any, n: number) => {
                const row = bank.find(r => r.id === item.id);
                if (!row || row.count < n) return { success: false };
                row.count -= n;
                inv.push({ id: row.id, name: row.name, count: n, slot: inv.length });
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => {
                const idx = inv.indexOf(item);
                if (idx >= 0) inv.splice(idx, 1);
                eq.push({ id: item.id, name: item.name, count: 1, slot: eq.length });
                return { success: true };
            },
            unequipItem: async (item: any) => {
                const idx = eq.indexOf(item);
                if (idx >= 0) eq.splice(idx, 1);
                inv.push({ id: item.id, name: item.name, count: 1, slot: inv.length });
                return { success: true };
            },
            depositItem: async (item: any) => {
                const idx = inv.indexOf(item);
                if (idx >= 0) inv.splice(idx, 1);
                return { success: true };
            },
        },
    };
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20000,
            deps: {
                shelfEmpty: () => false,
                travel: async (_s, to) => { seen.push(`travel:${to.x},${to.z}`); return { ok: true }; },
                gatherEssence: async (_s, o) => {
                    seen.push(`gather:${o.site}:${o.maxTrips}:${o.bankAt}`);
                    const m = (o.maxTrips ?? 1) * o.bankAt;
                    const row = bank.find(r => r.id === 1436);
                    if (row) row.count += m; else bank.push({ id: 1436, name: 'Rune essence', count: m });
                    return { ok: true, totalMined: m, totalBanked: m, held: 0, trips: o.maxTrips ?? 1, died: false, failure: '' };
                },
                craftBank: async (_s, _t, o) => {
                    seen.push(`craft:${o?.altar}:${o?.essenceTarget ?? '-'}`);
                    return { ok: true, level: rcLevel = 65, consumed: o?.essenceTarget ?? 10, crafted: 100, trips: 1, xp: 1000 };
                },
                smithBatch: async (_s, o) => {
                    seen.push(`smith:${o.product}`);
                    bank.push({ id: o.product, name: 'Iron', count: 1 });
                    return { ok: true } as any;
                },
                craftDhide: async () => {
                    seen.push('craft-vambs');
                    bank.push({ id: 2487, name: 'Blue d\'hide vamb', count: 1 });
                    return { ok: true, produced: 1, ticks: 5, summary: 'ok' };
                },
                splash: async (_s, o) => {
                    splashZaffOpt = o.allowZaffShop;
                    magicLevel = 99;
                    mXp = xpForLevel(99);
                    return { ok: true, level: 99, gained: 33, xp: mXp - xpForLevel(66), casts: 1239, refused: 0, missed: 0, waited: 0, stop: '', quiet: '', hpMin: 50, ticks: 6500 };
                },
            },
        });
        expect(res.ok).toBe(true);
        expect(splashZaffOpt).toBe(false);
        expect(seen).toContain('smith:1153');
        expect(seen).toContain('smith:1115');
        expect(seen).toContain('craft-vambs');
        expect(eq.map(i => i.id).sort((a, b) => a - b)).toEqual([1067, 1115, 1153, 1191, 2487]);
    } finally {
        clearInterval(timer);
    }
});

test('runOwnRuneCurse alchs banked Iron platebodies with Nature runes + Staff of fire before RC and routes Air altar via nearestBankForAltar', async () => {
    let tick = 0;
    let magicLevel = 93;
    let mXp = xpForLevel(93);
    let rcLevel = 1;
    let gen = 0;
    let open = false;
    const inv: any[] = [];
    const eq: any[] = [];
    const bank: any[] = [
        { id: 1385, name: 'Staff of earth', count: 1, slot: 0 },
        { id: 1387, name: 'Staff of fire', count: 1, slot: 1 },
        { id: 1275, name: 'Rune pickaxe', count: 1, slot: 2 },
        { id: 1438, name: 'Air talisman', count: 1, slot: 3 },
        { id: 1444, name: 'Water talisman', count: 1, slot: 4 },
        { id: 1446, name: 'Body talisman', count: 1, slot: 5 },
        { id: 561, name: 'Nature rune', count: 4, slot: 6 },
        { id: 1115, name: 'Iron platebody', count: 6, slot: 7 },
        { id: 1153, name: 'Iron full helm', count: 1, slot: 8 },
        { id: 1191, name: 'Iron kiteshield', count: 1, slot: 9 },
        { id: 1067, name: 'Iron platelegs', count: 1, slot: 10 },
        { id: 2487, name: 'Blue d\'hide vamb', count: 1, slot: 11 },
    ];
    let alchCasts = 0;
    let alchSawNoted = false;
    const travels: Array<{ x: number; z: number }> = [];
    const listeners = new Set<() => void>();
    const timer = setInterval(() => { tick++; for (const f of listeners) f(); }, 1);
    const addInv = (id: number, name: string, count: number) => {
        const existing = inv.find(i => i.id === id);
        if (existing) existing.count += count;
        else inv.push({ id, name, count, slot: inv.length });
    };
    const removeBank = (id: number, n: number) => {
        const row = bank.find(r => r.id === id);
        if (!row || row.count < n) return null;
        row.count -= n;
        if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
        return row;
    };
    const s: any = {
        name: 'own-curse-alch-mock',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
        bankObservation: () => (open ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({ player: { worldX: 2655, worldZ: 3283, level: 0, lifeId: 1, animId: -1 }, bank: { isOpen: open, items: bank }, inventory: inv, equipment: eq }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => n === 'Magic'
                ? { baseLevel: magicLevel, level: magicLevel, experience: mXp }
                : n === 'Runecraft'
                    ? { baseLevel: rcLevel, level: rcLevel, experience: 0 }
                    : { baseLevel: 99, level: 99, experience: 13_034_431 },
            getSkillXp: (n: string) => n === 'Magic' ? mXp : 0,
        },
        direct: async (act: any) => {
            if (act.type === 'withdrawBankItem' || act.type === 'withdraw') {
                const row = removeBank(act.id, act.amount);
                if (row) addInv(row.id, row.name, act.amount);
                gen++;
                return { success: true };
            }
            if (act.type === 'depositBankItem' || act.type === 'deposit') {
                const idx = inv.findIndex(i => i.id === act.id);
                if (idx >= 0) {
                    const [it] = inv.splice(idx, 1);
                    const row = bank.find(r => r.id === it.id);
                    if (row) row.count += it.count;
                    else bank.push({ id: it.id, name: it.name, count: it.count, slot: bank.length });
                    gen++;
                }
                return { success: true };
            }
            if (act.type === 'spellOnItem') {
                const slotItem = inv.find(i => i.slot === act.slot);
                const nat = inv.find(i => i.id === 561);
                if (!slotItem || !nat || nat.count < 1 || !eq.some(e => e.id === 1387)) return { success: false };
                if (slotItem.id === 1116) alchSawNoted = true;
                slotItem.count--;
                if (slotItem.count <= 0) inv.splice(inv.indexOf(slotItem), 1);
                nat.count--;
                if (nat.count <= 0) inv.splice(inv.indexOf(nat), 1);
                addInv(995, 'Coins', 336);
                mXp += 65 * 25;
                if (mXp >= xpForLevel(99)) magicLevel = 99;
                alchCasts++;
                return { success: true };
            }
            return { success: true };
        },
        bot: {
            openBank: async () => { open = true; gen++; return { success: true }; },
            closeBank: async () => { open = false; return { success: true }; },
            withdrawItem: async (target: any, n: number, opts?: { asNote?: boolean }) => {
                const id = typeof target === 'number' ? target : target.id;
                const row = removeBank(id, n);
                if (!row) return { success: false };
                addInv(opts?.asNote && id === 1115 ? 1116 : row.id, row.name, n);
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => {
                const idx = inv.indexOf(item);
                if (idx >= 0) inv.splice(idx, 1);
                eq.push({ id: item.id, name: item.name, count: 1, slot: 3 });
                return { success: true };
            },
            unequipItem: async (item: any) => {
                const idx = eq.indexOf(item);
                if (idx >= 0) eq.splice(idx, 1);
                addInv(item.id, item.name, 1);
                return { success: true };
            },
            depositItem: async (item: any) => {
                const idx = inv.indexOf(item);
                if (idx >= 0) {
                    const [it] = inv.splice(idx, 1);
                    const row = bank.find(r => r.id === it.id);
                    if (row) row.count += it.count;
                    else bank.push({ id: it.id, name: it.name, count: it.count, slot: bank.length });
                    gen++;
                }
                return { success: true };
            },
        },
    };
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20000,
            xpRate: 25,
            deps: {
                travel: async (_s, to) => { travels.push({ x: to.x, z: to.z }); return { ok: true }; },
                gatherEssence: async (_s, o) => {
                    const m = (o.maxTrips ?? 1) * o.bankAt;
                    const row = bank.find(r => r.id === 1436);
                    if (row) row.count += m; else bank.push({ id: 1436, name: 'Rune essence', count: m, slot: bank.length });
                    return { ok: true, totalMined: m, totalBanked: m, held: 0, trips: o.maxTrips ?? 1, died: false, failure: '' };
                },
                craftBank: async (_s, _t, o) => {
                    return { ok: true, level: rcLevel = 65, consumed: o?.essenceTarget ?? 10, crafted: 100, trips: 1, xp: 1000 };
                },
                splash: async () => {
                    magicLevel = 99;
                    mXp = xpForLevel(99);
                    return { ok: true, level: 99, gained: 6, xp: 1000, casts: 10, refused: 0, missed: 0, waited: 0, stop: '', quiet: '', hpMin: 99, ticks: 50 };
                },
            },
        });
        expect(res.ok).toBe(true);
        expect(alchCasts).toBe(4);
        expect(alchSawNoted).toBe(true);
        expect(bank.find(r => r.id === 1115)?.count).toBe(1);
        expect(eq.some(r => r.id === 1115)).toBe(true);
        // Air altar should route via Falador East (3013, 3355) before Water altar routes via Draynor (3092, 3243).
        expect(travels.find(t => (t.x === 3013 && t.z === 3355) || (t.x === 3092 && t.z === 3243))).toEqual({ x: 3013, z: 3355 });
    } finally {
        clearInterval(timer);
    }
});

test('runOwnRuneCurse crafts Al Kharid Ring of dueling(8) to teleport to Castle Wars and banks Ring(7) with splash armor', async () => {
    let tick = 0;
    let gen = 0;
    let open = false;
    let magicLevel = 93;
    let mXp = xpForLevel(93);
    let inv: any[] = [];
    const eq: any[] = [];
    const bank: any[] = [
        { id: 1385, name: 'Staff of earth', count: 1 },
        { id: 1153, name: 'Iron full helm', count: 1 },
        { id: 1191, name: 'Iron kiteshield', count: 1 },
        { id: 1067, name: 'Iron platelegs', count: 1 },
        { id: 1115, name: 'Iron platebody', count: 1 },
        { id: 1751, name: 'Blue dragonhide', count: 1 },
        { id: 995, name: 'Coins', count: 1000 },
        { id: 555, name: 'Water rune', count: 1000 },
        { id: 559, name: 'Body rune', count: 500 },
        { id: 2357, name: 'Gold bar', count: 1 },
        { id: 1592, name: 'Ring mould', count: 1 },
        { id: 1621, name: 'Uncut emerald', count: 1 },
        { id: 1755, name: 'Chisel', count: 1 },
        { id: 564, name: 'Cosmic rune', count: 1 },
        { id: 556, name: 'Air rune', count: 10 },
    ].map((row, slot) => ({ ...row, slot }));
    const player = { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1 };
    const dialog: any = { isOpen: false, isWaiting: false, options: [] };
    const iface: any = { isOpen: false };
    const state = {
        player,
        bank: { isOpen: false, items: bank },
        dialog,
        interface: iface,
        modalOpen: false,
        nearbyLocs: [{ id: 2643, name: 'Furnace', x: 3275, z: 3186, level: 0, distance: 1, reachable: true }],
        inventory: inv,
        equipment: eq,
    };
    const reindexInv = () => inv.forEach((it, idx) => { it.slot = idx; });
    const addInv = (id: number, name: string, count = 1) => {
        const stackable = id === 556 || id === 564 || id === 995 || id === 555 || id === 559;
        if (stackable) {
            const ex = inv.find(i => i.id === id);
            if (ex) { ex.count += count; return; }
        }
        for (let k = 0; k < (stackable ? 1 : count); k++) inv.push({ id, name, count: stackable ? count : 1, slot: inv.length, optionsWithIndex: id === 2552 ? [{ text: 'Rub', opIndex: 4 }] : [] });
        reindexInv();
    };
    const consumeInv = (id: number, count = 1) => {
        const it = inv.find(i => i.id === id);
        if (!it) return;
        it.count -= count;
        if (it.count <= 0) inv = inv.filter(x => x !== it);
        state.inventory = inv;
        reindexInv();
    };
    const addBank = (id: number, name: string, count = 1) => {
        const row = bank.find(r => r.id === id);
        if (row) row.count += count; else bank.push({ id, name, count, slot: bank.length });
    };
    const travels: { x: number; z: number }[] = [];
    const listeners = new Set<() => void>();
    const timer = setInterval(() => { tick++; for (const f of listeners) f(); }, 1);
    const s: any = {
        name: 'own-curse-dueling-mock',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
        bankObservation: () => (open ? { generation: gen, items: bank } : null),
        direct: async (act: any) => {
            if (act.type === 'bankDeposit') {
                const it = inv.find(i => i.slot === act.slot);
                if (it) {
                    const n = act.amount === -1 ? it.count : Math.min(it.count, act.amount);
                    consumeInv(it.id, n);
                    addBank(it.id, it.name, n);
                    gen++;
                }
            } else if (act.type === 'bankWithdraw') {
                const row = bank.find(r => r.slot === act.slot) ?? bank[act.slot];
                const amt = row ? (act.amount === -1 ? row.count : act.amount) : 0;
                if (row && amt > 0 && row.count >= amt) {
                    row.count -= amt;
                    addInv(row.id, row.name, amt);
                    gen++;
                }
            } else if (act.type === 'bankClose' || act.type === 'closeModal') {
                open = false;
                state.bank.isOpen = false;
            } else if (act.type === 'equipItem') {
                const it = inv.find(i => i.slot === act.slot);
                if (it) {
                    consumeInv(it.id, 1);
                    eq.push({ id: it.id, name: it.name, slot: eq.length, count: 1 });
                }
            } else if (act.type === 'spellOnItem') {
                consumeInv(1639, 1);
                consumeInv(564, 1);
                consumeInv(556, 3);
                addInv(2552, 'Ring of dueling(8)', 1);
            } else if (act.type === 'useInventoryItem') {
                dialog.isOpen = true;
                dialog.isWaiting = false;
                dialog.options = [{ index: 1, text: 'Castle Wars Arena' }];
            }
            return { success: true };
        },
        sdk: {
            getState: () => state,
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => n === 'Magic'
                ? { baseLevel: magicLevel, level: magicLevel, experience: mXp }
                : n === 'Crafting'
                    ? { baseLevel: 99, level: 99, experience: 1013000 }
                    : { baseLevel: 65, level: 65, experience: 100000 },
            getSkillXp: (n: string) => n === 'Magic' ? mXp : 100000,
            sendUseItemOnItem: async () => { consumeInv(1621, 1); addInv(1605, 'Emerald', 1); return { success: true }; },
            sendUseItemOnLoc: async () => { iface.isOpen = true; return { success: true }; },
            sendClickComponentWithOption: async () => { iface.isOpen = false; consumeInv(2357, 1); consumeInv(1605, 1); addInv(1639, 'Emerald ring', 1); return { success: true }; },
            clickDialogByText: async () => {
                dialog.isOpen = false;
                consumeInv(2552, 1);
                addInv(2554, 'Ring of dueling(7)', 1);
                player.worldX = 2440;
                player.worldZ = 3090;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => { open = true; state.bank.isOpen = true; gen++; return { success: true }; },
            closeBank: async () => { open = false; state.bank.isOpen = false; return { success: true }; },
            dismissBlockingUI: async () => { dialog.isOpen = false; iface.isOpen = false; return { success: true }; },
            withdrawItem: async (item: any, count: number) => {
                const row = bank.find(r => r.id === (typeof item === 'number' ? item : item.id));
                if (row && row.count >= count) { row.count -= count; addInv(row.id, row.name, count); gen++; }
                return { success: true };
            },
            depositItem: async (item: any) => {
                consumeInv(item.id, item.count);
                addBank(item.id, item.name, item.count);
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => { consumeInv(item.id, 1); eq.push({ id: item.id, name: item.name, slot: eq.length, count: 1 }); return { success: true }; },
        },
    };
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 5000,
            xpRate: 25,
            deps: {
                shelfEmpty: () => false,
                travel: async (_s, to) => { travels.push({ x: to.x, z: to.z }); player.worldX = to.x; player.worldZ = to.z; return { ok: true }; },
                craftDhide: async () => {
                    player.worldX = 3269;
                    player.worldZ = 3167;
                    addBank(2487, 'Dragon vambraces', 1);
                    return { ok: true, produced: 1, ticks: 20, summary: 'made 1' };
                },
                splash: async () => {
                    magicLevel = 99;
                    mXp = xpForLevel(99);
                    return { ok: true, level: 99, gained: 6, xp: 300000, casts: 400, refused: 0, missed: 0, waited: 0, stop: '', quiet: '', hpMin: 99, ticks: 200 };
                },
            },
        });
        expect(res.ok).toBe(true);
        // Should craft Ring of dueling at Al Kharid Furnace, teleport to Castle Wars Arena (2440, 3090),
        // and withdraw splash armor + bank Ring(7) at Castle Wars chest without visiting Draynor (3092, 3243).
        expect(travels).toContainEqual({ x: 3275, z: 3186 });
        expect(travels).not.toContainEqual({ x: 3092, z: 3243 });
        expect(player.worldX).toBe(2440);
        expect(player.worldZ).toBe(3090);
        expect(bank.find(r => r.id === 2554)?.count).toBe(1);
        expect(eq.some(r => r.id === 2487)).toBe(true);
    } finally {
        clearInterval(timer);
    }
});

test('runOwnRuneCurse smiths multiple Iron splash pieces in a single Varrock West anvil trip via direct packets', async () => {
    let tick = 0;
    let gen = 1;
    let magicLevel = 99;
    let mXp = xpForLevel(99);
    const inv: any[] = [];
    const eq: any[] = [];
    const bank: any[] = [
        { id: 2347, name: 'Hammer', count: 1, slot: 0 },
        { id: 2351, name: 'Iron bar', count: 8, slot: 1 },
        { id: 2487, name: 'Blue d\'hide vamb', count: 1, slot: 2 },
        { id: 1385, name: 'Staff of earth', count: 1, slot: 3 },
        { id: 559, name: 'Body rune', count: 200, slot: 4 },
        { id: 555, name: 'Water rune', count: 600, slot: 5 },
    ];
    const state = {
        player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0 },
        bank: { isOpen: false, items: bank },
        dialog: { isOpen: false, isWaiting: false, options: [] },
        interface: { isOpen: false, interfaceId: -1 },
        modalOpen: false,
        nearbyNpcs: [{ index: 1, id: 494, name: 'Banker', x: 3186, z: 3436, tileX: 3186, tileZ: 3436, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Bank', opIndex: 3 }] }],
        nearbyLocs: [{ id: 2783, name: 'Anvil', x: 3188, z: 3426, level: 0, distance: 10, reachable: true }],
    };
    const listeners = new Set<() => void>();
    const timer = setInterval(() => { tick++; for (const f of listeners) f(); }, 1);
    const addInv = (id: number, name: string, count: number) => {
        const ex = inv.find(i => i.id === id);
        if (ex) ex.count += count;
        else inv.push({ id, name, count, slot: inv.length });
    };
    const removeInv = (id: number, count: number) => {
        const ex = inv.find(i => i.id === id);
        if (!ex) return;
        ex.count -= count;
        if (ex.count <= 0) inv.splice(inv.indexOf(ex), 1);
    };
    let bankOpens = 0;
    let anvilUses = 0;
    let smithClicks = 0;
    const smithCostBySlot = new Map<number, { id: number; bars: number; name: string }>([
        [0, { id: 1153, bars: 2, name: 'Iron full helm' }],
        [1, { id: 1191, bars: 3, name: 'Iron kiteshield' }],
        [2, { id: 1067, bars: 3, name: 'Iron platelegs' }],
    ]);
    const s: any = {
        name: 'own-curse-single-smith-mock',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
        bankObservation: () => (state.bank.isOpen ? { generation: gen, items: bank } : null),
        direct: async (act: { type: string; slot?: number; amount?: number }) => {
            if (act.type === 'interactNpc') {
                bankOpens++;
                state.bank.isOpen = true;
                gen++;
                return { success: true };
            }
            if (act.type === 'bankWithdraw') {
                const row = bank.find(r => r.slot === act.slot);
                const n = Math.min(row?.count ?? 0, act.amount === -1 ? (row?.count ?? 0) : (act.amount ?? 1));
                if (row && n > 0) {
                    row.count -= n;
                    addInv(row.id, row.name, n);
                    gen++;
                }
                return { success: true };
            }
            if (act.type === 'bankDeposit') {
                const it = inv.find(r => r.slot === act.slot);
                if (it) {
                    const n = act.amount === -1 ? it.count : (act.amount ?? it.count);
                    removeInv(it.id, n);
                    const b = bank.find(r => r.id === it.id);
                    if (b) b.count += n; else bank.push({ id: it.id, name: it.name, count: n, slot: bank.length });
                    gen++;
                }
                return { success: true };
            }
            if (act.type === 'closeModal') {
                state.interface.isOpen = false;
                state.dialog.isOpen = false;
                state.bank.isOpen = false;
                return { success: true };
            }
            return { success: true };
        },
        sdk: {
            getState: () => state,
            getInventory: () => inv,
            getEquipment: () => eq,
            getDialog: () => state.dialog,
            findNearbyLoc: () => state.nearbyLocs[0],
            getSkill: (n: string) => n === 'Magic'
                ? { baseLevel: magicLevel, level: magicLevel, experience: mXp }
                : n === 'Smithing'
                    ? { baseLevel: 32, level: 32, experience: 18000 }
                    : { baseLevel: 65, level: 65, experience: 450000 },
            getSkillXp: (n: string) => n === 'Magic' ? mXp : 450000,
            sendUseItemOnLoc: async () => {
                anvilUses++;
                state.interface = { isOpen: true, interfaceId: 994 };
                return { success: true, data: { routed: true } };
            },
            sendClickComponentWithOption: async (_comp: number, _opt: number, slot: number) => {
                smithClicks++;
                // Recipes resolve slot by smithing dbrow; match whichever missing piece needs 2 or 3 bars cleanly via inv bars check.
                const next = [1153, 1191, 1067].find(id => !inv.some(i => i.id === id) && !eq.some(e => e.id === id));
                const spec = next === 1153 ? smithCostBySlot.get(0)! : next === 1191 ? smithCostBySlot.get(1)! : smithCostBySlot.get(2)!;
                removeInv(2351, spec.bars);
                addInv(spec.id, spec.name, 1);
                state.interface = { isOpen: false, interfaceId: -1 };
                return { success: true, slot };
            },
        },
        bot: {
            openBank: async () => { bankOpens++; state.bank.isOpen = true; gen++; return { success: true }; },
            closeBank: async () => { state.bank.isOpen = false; return { success: true }; },
            equipItem: async (item: any) => { removeInv(item.id, 1); eq.push({ id: item.id, name: item.name, count: 1, slot: item.id === 1385 ? 3 : eq.length }); return { success: true }; },
            unequipItem: async (item: any) => { const idx = eq.indexOf(item); if (idx >= 0) eq.splice(idx, 1); addInv(item.id, item.name, 1); return { success: true }; },
        },
    };
    try {
        magicLevel = 98;
        mXp = xpForLevel(98);
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 5000,
            deps: {
                travel: async (_s, to) => { state.player.worldX = to.x; state.player.worldZ = to.z; return { ok: true }; },
                gatherEssence: async () => ({ ok: true, totalMined: 0, totalBanked: 0, held: 0, trips: 0, died: false, failure: '' }),
                craftBank: async () => ({ ok: true, level: 65, consumed: 0, crafted: 0, trips: 0, xp: 0 }),
                splash: async () => {
                    magicLevel = 99;
                    mXp = xpForLevel(99);
                    return { ok: true, level: 99, gained: 1, xp: 500000, casts: 100, refused: 0, missed: 0, waited: 0, stop: '', quiet: '', hpMin: 50, ticks: 500 };
                },
            },
        });
        expect(res.ok).toBe(true);
        expect(anvilUses).toBe(3);
        expect(smithClicks).toBe(3);
        // initial-observe + 1 smith-single-trip + 1 splash-armor-withdraw = 3 (not 5 with per-piece smith trips).
        expect(bankOpens).toBe(3);
        expect(eq.map(i => i.id)).toEqual(expect.arrayContaining([1153, 1191, 1067, 2487]));
    } finally {
        clearInterval(timer);
    }
});
