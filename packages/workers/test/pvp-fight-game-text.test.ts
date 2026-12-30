import { expect, test } from 'bun:test';
import { carriedPoison, fightPlayer } from '../src/pvp/fight';

// A Wilderness opponent can type "You have been poisoned!" in public chat. The fight loop takes poison, freeze, stun,
// torso and Charge from game text only.
async function poisonAfterFight(type: number): Promise<boolean> {
    let tick = 10;
    const poison = { observationId: 8, tick: 11, type, text: 'You have been poisoned!', ...(type === 0 ? {} : { sender: 'Rival' }) };
    const kill = { observationId: 9, tick: 14, type: 0, text: "It's all over for Dummy." };
    const state: any = {
        player: { worldX: 3094, worldZ: 3555, level: 0, combatLevel: 126, hp: 99, maxHp: 99, runEnergy: 100, lifeId: 1 },
        skills: [{ name: 'Magic', level: 99, baseLevel: 99 }, { name: 'Prayer', level: 99, baseLevel: 99 }],
        prayers: { prayerPoints: 99, activePrayers: new Array(20).fill(false) },
        inventory: [{ slot: 0, id: 385, name: 'Shark', count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
        equipment: [{ slot: 3, id: 1401, name: 'Mystic fire staff', count: 1, optionsWithIndex: [] }],
        nearbyPlayers: [{ index: 1, name: 'Dummy', combatLevel: 110, x: 3095, z: 3555, distance: 1 }],
        combatEvents: [], gameMessages: [],
    };
    const session: any = {
        name: 'Killer', client: { var: {}, players: [] }, tick: () => tick, ended: new Promise(() => {}),
        onTick: (cb: () => void) => { setTimeout(() => { tick++; cb(); }, 0); return () => {}; },
        // Every input the loop sends succeeds and changes nothing.
        sdk: new Proxy({ getState: () => ({ ...state, gameMessages: tick >= 14 ? [poison, kill] : tick >= 11 ? [poison] : [] }) } as Record<string, unknown>,
            { get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({ success: true })) }),
    };
    const res = await fightPlayer(session, 'dummy', { kit: { magic: [1401] }, log: () => {} });
    expect(res.outcome).toBe('kill');
    return carriedPoison(session.client, tick);
}

test('a poison game message marks the fight poisoned', async () => {
    expect(await poisonAfterFight(0)).toBe(true);
});

test('the same words typed by a player in public or private chat do not', async () => {
    expect(await poisonAfterFight(2)).toBe(false);
    expect(await poisonAfterFight(3)).toBe(false);
});

// The client reports the hit of another player on an NPC as `damage_taken` too, with the NPC as its target.
async function fightBesideOthers(targetType: 'npc' | 'player') {
    let tick = 10;
    const hit = (t: number) => ({ observationId: t, tick: t, type: 'damage_taken', damage: 20, sourceType: 'other_player', sourceIndex: -1, targetType, targetIndex: targetType === 'npc' ? 5 : -1 });
    const kill = { observationId: 99, tick: 16, type: 0, text: "It's all over for Dummy." };
    const state: any = {
        player: { worldX: 3094, worldZ: 3555, level: 0, combatLevel: 126, hp: 58, maxHp: 99, runEnergy: 100, lifeId: 1 },
        skills: [{ name: 'Magic', level: 99, baseLevel: 99 }, { name: 'Prayer', level: 99, baseLevel: 99 }],
        prayers: { prayerPoints: 99, activePrayers: new Array(20).fill(false) },
        inventory: [{ slot: 0, id: 385, name: 'Shark', count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
        equipment: [{ slot: 3, id: 1401, name: 'Mystic fire staff', count: 1, optionsWithIndex: [] }],
        nearbyPlayers: [{ index: 1, name: 'Dummy', combatLevel: 110, x: 3095, z: 3555, distance: 1 }],
        combatEvents: [], gameMessages: [],
    };
    const session: any = {
        name: 'Killer', client: { var: {}, players: [] }, tick: () => tick, ended: new Promise(() => {}),
        onTick: (cb: () => void) => { setTimeout(() => { tick++; cb(); }, 0); return () => {}; },
        sdk: new Proxy({ getState: () => ({ ...state, combatEvents: [11, 12, 13].filter(t => t <= tick).map(hit), gameMessages: tick >= 16 ? [kill] : [] }) } as Record<string, unknown>,
            { get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({ success: true })) }),
    };
    return fightPlayer(session, 'dummy', { kit: { magic: [1401] }, exitOnDanger: true, log: () => {} });
}

test('the hits of other players on a monster are not damage to us, and do not end the fight', async () => {
    const beside = await fightBesideOthers('npc');
    expect([beside.outcome, beside.taken]).toEqual(['kill', 0]);
    const ours = await fightBesideOthers('player');
    expect([ours.outcome, ours.danger]).toEqual(['danger', 'losing the race: took 40, dealt 0']);
});
