import { expect, test } from 'bun:test';
import { itemId } from '../../core/src/pk-kits/model';
import { objPackIds, wearForms } from '../../core/src/obj-pack';
import { agree, CHAMPION_PROFILE, duelGearLost, duelNeeds, duelPlan, fullPrayer, ownEating, readDuelProfile, readDuelScreen } from '../src/pvp/duel';
import { arenaOptions, DUEL_OPTIONS_VARP, DUEL_UI, duelEnd, duelRefusal, duelScore, inReturnArea, NOTHING_STAKED, pitMiddle } from '../src/pvp/duel-rules';
import { kitItems, kitOf, kitSwitches } from '../../core/src/pk-kits/kits';
import { armourOf, canBring, chooseBuild, DUEL_BUILDS } from '../src/pvp/duel-book';
import { mainStyleOf } from '../src/pvp/pk-read';
import { bestFood, fightPlayer, gearBonus, heldKit, meleeWeaponDelay, type FightOptions } from '../src/pvp/fight';

test('the end of a duel comes from the arena texts about this rival', () => {
    expect(duelEnd('Well done! You have defeated Some Rival!', 'some_rival')).toBe('kill');
    expect(duelEnd('Well done! Some Rival resigned!', 'Some Rival')).toBe('kill');
    expect(duelEnd('Oh dear you are dead!', 'Some Rival')).toBe('died');
    expect(duelEnd('Your opponent timed out, there was no winner!', 'Some Rival')).toBe('lost');
    expect(duelEnd('Well done! You have defeated Another!', 'Some Rival')).toBeNull();
    expect(duelEnd('You have defeated Some Rival.', 'Some Rival')).toBeNull();
});

test('a duel screen is accepted only when both panels are read, empty and with no rule', () => {
    const clear = { own: [], other: [], rules: 0 };
    expect(duelRefusal(clear)).toBeNull();
    expect(duelRefusal({ ...clear, ownText: NOTHING_STAKED, otherText: NOTHING_STAKED })).toBeNull();
    expect(duelRefusal({ ...clear, other: [995] })).toContain('stake');
    expect(duelRefusal({ ...clear, own: [995] })).toContain('stake');
    expect(duelRefusal({ ...clear, rules: 4 })).toContain('rules');
    expect(duelRefusal({ ...clear, own: null })).toContain('not readable');
    expect(duelRefusal({ ...clear, rules: undefined })).toContain('not readable');
    expect(duelRefusal({ ...clear, ownText: NOTHING_STAKED, otherText: '' })).toContain('stake text');
});

test('the screen reader takes the stake panels and the rules of each screen', () => {
    const vars: number[] = []; vars[DUEL_OPTIONS_VARP] = 0;
    const table: Record<number, { text?: string; linkObjType?: number[] }> = {
        [DUEL_UI.selectOwn]: { linkObjType: [0, 0] }, [DUEL_UI.selectOther]: { linkObjType: [996, 0] },
        [DUEL_UI.confirmOwn]: { linkObjType: [0] }, [DUEL_UI.confirmOther]: { linkObjType: [0] },
        [DUEL_UI.confirmOwnText]: { text: NOTHING_STAKED }, [DUEL_UI.confirmOtherText]: { text: NOTHING_STAKED },
    };
    const client = { var: vars, ifType: (id: number) => table[id] };
    expect(readDuelScreen(client, false)).toEqual({ own: [], other: [995], rules: 0 });
    expect(duelRefusal(readDuelScreen(client, true))).toBeNull();
    expect(duelRefusal(readDuelScreen({ var: vars }, true))).toContain('not readable');
});

test('a duel has no way out and no Protect Item, whatever the profile says', () => {
    const o = arenaOptions({ kit: {}, escapeAt: 40, escapeOutnumbered: 2, flee: true, exitOnDanger: true, neverSkull: true, eatAt: 55 });
    expect(o).toMatchObject({ arena: true, protectItem: false, flee: false, exitOnDanger: false, neverSkull: false, eatAt: 55 });
    expect(o.escapeAt).toBeUndefined();
    expect(o.escapeOutnumbered).toBeUndefined();
});

test('a broken profile keeps the last good one', () => {
    const check = () => {};
    const good = readDuelProfile('{"label":"v2","options":{"eatAt":55}}', CHAMPION_PROFILE, check).profile;
    expect(good).toEqual({ label: 'v2', json: '{"eatAt":55}' });
    for (const bad of ['{"label":"v3"', '{"label":"v3"}', '[]', 'null', '{"options":[1]}']) {
        const r = readDuelProfile(bad, good, check);
        expect(r.profile).toBe(good);
        expect(r.error).toBeTruthy();
    }
    expect(readDuelProfile('{"options":{"x":1}}', good, () => { throw Error('unknown option'); }).profile).toBe(good);
    expect(readDuelProfile(null, good, check).profile).toBe(CHAMPION_PROFILE);
});

test('the refit asks for what the pack lacks and takes the best food first', () => {
    const plan = duelPlan('duel-plate-open'), manta = itemId('mantaray'), shark = itemId('shark'), arrow = itemId('rune_arrow'), pray = itemId('4doseprayerrestore');
    const worn = plan.worn.map(w => ({ id: w.id, count: w.count }));
    const pack = plan.carried.filter(c => c.id !== pray).map(c => ({ ...c }));
    expect(plan.foods[0]).toBe(manta);
    const need = duelNeeds(plan, pack, worn, [{ id: manta, count: 5 }, { id: shark, count: 100 }, { id: pray, count: 9 }]);
    expect(need).toEqual([{ id: pray, amount: 2 }, { id: manta, amount: 5 }, { id: shark, amount: plan.food - 5 }]);
    expect(duelNeeds(plan, pack, worn, [{ id: 139, count: 1 }, { id: 141, count: 9 }])).toEqual([{ id: 139, amount: 1 }, { id: 141, amount: 1 }]);
    const few = worn.map(w => (w.id === arrow ? { ...w, count: 40 } : w));
    expect(duelNeeds(plan, pack, few, [{ id: arrow, count: 1000 }])).toEqual([{ id: arrow, amount: 260 }]);
});

test('a lost piece of gear is found, and used supplies are no loss', () => {
    const plan = duelPlan('duel-plate-open'), whip = itemId('abyssal_whip'), had = new Set([...plan.worn, ...plan.carried].map(i => i.id));
    const worn = plan.worn.map(w => ({ id: w.id, count: w.count })), pack = plan.carried.filter(c => c.count === 1).map(c => ({ ...c }));
    expect(duelGearLost(plan, had, pack, worn)).toEqual([]);
    expect(duelGearLost(plan, had, pack, worn.filter(w => w.id !== whip))).toEqual([whip]);
    expect(duelGearLost(plan, had, pack, worn.filter(w => w.id !== itemId('ring_of_recoil')))).toEqual([]);
});

test('used Barrows armour is the same piece, and a broken piece is gear to repair', () => {
    const plan = duelPlan('duel-plate-open'), body = itemId('barrows_torag_body'), had = new Set(plan.worn.map(w => w.id));
    const wornAs = (name: string) => plan.worn.map(w => ({ id: w.id === body ? objPackIds().get(name)! : w.id, count: w.count }));
    expect(duelGearLost(plan, had, [], wornAs('barrows_torag_body_25'))).toEqual([]);
    expect(duelNeeds(plan, plan.carried, wornAs('barrows_torag_body_25'), [{ id: body, count: 1 }])).toEqual([]);
    expect(duelGearLost(plan, had, [], wornAs('barrows_torag_body_broken'))).toEqual([body]);
});

test('a win scores over a draw and a draw over a loss', () => {
    expect(duelScore('win', 0, 500)).toBeGreaterThan(duelScore('draw', 500, 0));
    expect(duelScore('draw', 0, 500)).toBeGreaterThan(duelScore('loss', 500, 0));
    expect(inReturnArea({ x: 3360, z: 3270 })).toBe(true);
    expect(inReturnArea({ x: 3340, z: 3250 })).toBe(false);
});

test('two players of one pit walk to the same middle, and it is in view of each corner', () => {
    expect(pitMiddle({ x: 3333, z: 3244 })).toEqual({ x: 3345, z: 3251 });
    expect(pitMiddle({ x: 3357, z: 3258 })).toEqual({ x: 3345, z: 3251 });
    expect(pitMiddle({ x: 3388, z: 3206 })).toEqual({ x: 3376, z: 3213 });
    expect(pitMiddle({ x: 3360, z: 3270 })).toBeNull();
});

test('manta ray is eaten before shark', () => {
    const food = (name: string) => ({ name, optionsWithIndex: [{ text: 'Eat' }] });
    expect(bestFood([food('Shark'), food('Manta ray')])?.name).toBe('Manta ray');
});

// The fight loop in the arena: outside the Wilderness it attacks, and it ends on the arena's text.
async function arenaFight(o: Partial<FightOptions>, text = 'Well done! You have defeated Dummy!') {
    let tick = 10, attacks = 0;
    const end = { observationId: 9, tick: 16, type: 0, text };
    const state: any = {
        player: { worldX: 3345, worldZ: 3250, level: 0, combatLevel: 126, hp: 99, maxHp: 99, runEnergy: 100, lifeId: 1 },
        skills: [{ name: 'Magic', level: 99, baseLevel: 99 }, { name: 'Prayer', level: 99, baseLevel: 99 }],
        prayers: { prayerPoints: 99, activePrayers: new Array(20).fill(false) },
        inventory: [{ slot: 0, id: 385, name: 'Shark', count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
        equipment: [{ slot: 3, id: 861, name: 'Magic shortbow', count: 1, optionsWithIndex: [] }],
        nearbyPlayers: [{ index: 1, name: 'Dummy', combatLevel: 110, x: 3346, z: 3250, distance: 1 }], combatEvents: [], gameMessages: [],
    };
    const session: any = {
        name: 'Killer', client: { var: {}, players: [] }, tick: () => tick, ended: new Promise(() => {}),
        onTick: (cb: () => void) => { setTimeout(() => { tick++; cb(); }, 0); return () => {}; },
        sdk: new Proxy({ getState: () => ({ ...state, gameMessages: tick >= 16 ? [end] : [] }), sendInteractPlayer: async () => { attacks++; return { success: true }; } } as Record<string, unknown>,
            { get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({ success: true })) }),
    };
    const r = await fightPlayer(session, 'dummy', { kit: { ranged: [861] }, cap: 20, log: () => {}, ...o });
    return { outcome: r.outcome, receipt: r.receipt, attacks };
}

test('a duel is fought outside the Wilderness and gives no kill receipt', async () => {
    const duel = await arenaFight({ arena: true });
    expect(duel.outcome).toBe('kill');
    expect(duel.receipt).toBeUndefined();
    expect(duel.attacks).toBeGreaterThan(0);
    expect((await arenaFight({ arena: true }, 'Oh dear you are dead!')).outcome).toBe('died');
});

test('the same place with no duel ends the fight at once', async () => {
    const r = await arenaFight({});
    expect(r.outcome).toBe('lost');
    expect(r.attacks).toBe(0);
});

test('the switch kit follows a Barrows weapon to its used id', () => {
    const flail = itemId('barrows_verac_weapon'), used = objPackIds().get('barrows_verac_weapon_100')!, bow = itemId('magic_shortbow');
    const kit = { melee: [flail], ranged: [bow] };
    expect(heldKit(kit, id => id === flail || id === bow)).toBe(kit);
    const now = heldKit(kit, id => id === used || id === bow);
    expect(now).toEqual({ melee: [used], ranged: [bow] });
    expect(heldKit(now, id => id === objPackIds().get('barrows_verac_weapon_75') || id === bow).melee).toEqual([objPackIds().get('barrows_verac_weapon_75')!]);
    expect(meleeWeaponDelay([used])).toBe(5);
    expect(meleeWeaponDelay([itemId('barrows_dharok_weapon')])).toBe(7);
});

test('a fake switch of one tick does not hide the main weapon of a rival', () => {
    const fake = ['melee', 'melee', 'melee', 'melee', 'ranged', 'melee', 'melee', 'melee', 'melee', 'ranged'] as const;
    expect(mainStyleOf(fake, 10)).toBe('melee');
    expect(mainStyleOf(fake.slice(1), 10)).toBeNull();
    expect(mainStyleOf(['melee', 'melee', 'ranged', 'ranged', 'melee', 'melee', 'ranged', 'ranged', 'melee', 'ranged'], 10)).toBeNull();
});

const wornBy = (kit: string) => kitItems(kit).equipment.map(e => e.id);
test('the armour of a rival names what it is weak to', () => {
    expect(armourOf(wornBy('duel-ahrim-ice'))).toBe('robes');
    expect(armourOf(wornBy('duel-hide-bow'))).toBe('hide');
    expect(armourOf(wornBy('duel-verac-food'))).toBe('set');
    expect(armourOf(wornBy('duel-plate-food'))).toBe('plate');
    expect(armourOf([])).toBeNull();
});

test('the book brings the best build that the account owns, and ancient spells only with the ancient book', () => {
    const all = new Map(DUEL_BUILDS.flatMap(b => [...kitItems(b.kit).equipment, ...kitItems(b.kit).inventory]).map(i => [i.id, 2000]));
    const but = (id: number, count: number) => new Map([...all, [id, count]]), flail = itemId('barrows_verac_weapon');
    expect((['robes', 'hide', 'set', 'plate'] as const).map(a => chooseBuild(a, all, true)?.name)).toEqual(['bow', 'verac', 'ice', 'verac']);
    expect(chooseBuild('set', all, false)?.name).toBe('sara');
    expect(chooseBuild('set', but(itemId('deathrune'), 300), true)?.name).toBe('verac');
    const noFlail = new Map(all); noFlail.delete(flail);
    expect(chooseBuild('hide', noFlail, true)?.name).toBe('whip');
    expect(chooseBuild('hide', noFlail.set(objPackIds().get('barrows_verac_weapon_25')!, 1), true)?.name).toBe('verac');
    expect(chooseBuild('robes', new Map(), true)).toBeNull();
    const noCape = but(itemId('saradomin_cape'), 0), noDagger = but(itemId('dragon_dagger_p'), 0);
    noCape.delete(itemId('saradomin_cape')); noDagger.delete(itemId('dragon_dagger_p'));
    expect((['robes', 'hide', 'set'] as const).map(a => chooseBuild(a, noCape, false)?.name)).toEqual(['bow', 'verac', 'verac']);
    expect(chooseBuild('robes', noDagger, false)?.name).toBe('bow');
});

test('the HP floor gives way only in a pit while the duel goes on', () => {
    let planned: (() => boolean) | undefined, over = false;
    const at = { worldX: 3341, worldZ: 3253 };
    const s = {
        sdk: { getState: () => ({ player: at }) },
        [Symbol.for('rs-sdk.hpFloor')]: { configure: (cfg: { plannedLowHp?: () => boolean }) => { planned = cfg.plannedLowHp; } },
    };
    const back = ownEating(s as never, () => over);
    expect(planned?.()).toBe(true);
    at.worldX = 3381; at.worldZ = 3268;
    expect(planned?.()).toBe(false);
    at.worldX = 3341; at.worldZ = 3253; over = true;
    expect(planned?.()).toBe(false);
    back();
    expect(planned).toBeUndefined();
});

test('a duel starts with full Prayer from the altar beside the arena', async () => {
    const calls: string[] = [], lines: string[] = [], prayers = { prayerPoints: 99 };
    const s = { sdk: { getState: () => ({ skills: [{ name: 'Prayer', baseLevel: 99 }], prayers }) } };
    const recharge = async (_s: unknown, _w: unknown, o?: { altars?: readonly { name: string }[] }) => {
        calls.push(...(o?.altars ?? []).map(a => a.name));
        return { ok: true, before: 40, after: 99, base: 99, ticks: 21 };
    };
    await fullPrayer(s as never, l => lines.push(l), recharge as never);
    expect(calls).toEqual([]);
    prayers.prayerPoints = 40;
    await fullPrayer(s as never, l => lines.push(l), recharge as never);
    expect(calls).toEqual(['Duel Arena Altar']);
    expect(lines).toEqual(['DUEL prayer 40 to 99 of 99 in 21 ticks']);
});

test('the wait for a rival returns from the altar to the chest, and ends there or beside the rival', async () => {
    const wait = async (at: { worldX: number; worldZ: number }, near: { name: string; index: number }[]) => {
        let tick = 100;
        const walks: string[] = [], challenges: number[] = [], player = { ...at };
        const sdk = {
            getState: () => ({ tick, player, nearbyPlayers: near, gameMessages: [], interface: { isOpen: false }, dialog: { isOpen: false } }),
            sendWalk: (x: number, z: number) => { walks.push(`${x},${z}`); player.worldX = x; player.worldZ = z; },
            sendInteractPlayer: (index: number) => challenges.push(index), sendCloseModal: () => {},
        };
        const onTick = (f: () => void) => { const t = setTimeout(() => { tick++; f(); }, 0); return () => clearTimeout(t); };
        const s = { name: 'Some Account', sdk, client: { mainModalId: -1 }, tick: () => tick, onTick, ended: new Promise(() => {}) };
        const end = await agree(s as never, { rival: 'Some Rival', waitTicks: 20, halt: () => false, log: () => {} } as never);
        return { end, walks, challenges: challenges.length > 0 };
    };
    const altar = { worldX: 3376, worldZ: 3284 }, end = 'no duel with Some Rival in 20 ticks';
    expect(await wait(altar, [])).toEqual({ end, walks: ['3381,3268'], challenges: false });
    expect(await wait({ worldX: 3381, worldZ: 3268 }, [])).toEqual({ end, walks: [], challenges: false });
    expect(await wait(altar, [{ name: 'some_rival', index: 7 }])).toEqual({ end, walks: [], challenges: true });
});

test('an amulet of glory counts for a duel with any number of charges', () => {
    const forms = [1712, 1710, 1708, 1706, 1704];
    for (const id of forms) expect(wearForms(id)).toEqual(forms);
    // The forms are equal only while the server gives each of them the same bonuses.
    for (const key of ['stabAttack', 'slashAttack', 'crushAttack', 'magicAttack', 'rangeAttack', 'stabDefence', 'slashDefence', 'crushDefence', 'magicDefence', 'rangeDefence', 'strength', 'prayer'])
        expect(forms.map(id => gearBonus(id, key))).toEqual(forms.map(() => gearBonus(1712, key)));
    expect(gearBonus(1704, 'stabAttack')).toBe(10);
    for (const b of DUEL_BUILDS) {
        const held = new Map(DUEL_BUILDS.flatMap(x => { const { equipment, inventory } = kitItems(x.kit); return [...equipment, ...inventory]; }).map(i => [i.id, 20_000] as [number, number]));
        for (const id of [...Object.values(kitSwitches(b.kit)).flat(), ...(b.options.spec?.kit ?? [])]) held.set(id, 1);
        held.delete(1712); held.set(1704, 1);
        expect(canBring(b, held, kitOf(b.kit).varps?.[439] === 1)).toBe(true);
    }
});
