import { expect, test } from 'bun:test';
import { fareFloatTake, itemIdOf } from '../src/trip';
import { loadTravel, MAGIC_GUILD_PORTAL_TRAVEL, staffCoversAny, travelAllowed, type Travel } from '../src/travel';
import { travelLeg, walkRoute } from '../src/walk';
import { workerExecution } from '../src/worker-execution';

test('travelAllowed and staffCoversAny recognize inventory elemental staves including lava_battlestaff', () => {
    loadTravel('');
    expect(staffCoversAny('airrune', undefined, ['staff_of_air'])).toBe(true);
    expect(staffCoversAny('firerune', undefined, ['lava_battlestaff'])).toBe(true);
    expect(staffCoversAny('earthrune', undefined, ['lava_battlestaff'])).toBe(true);
    expect(staffCoversAny('airrune', undefined, ['staff_of_air'], false)).toBe(false);

    const varrockTele: Travel = {
        id: 'spell:varrock_teleport:to',
        kind: 'spell',
        name: 'Varrock teleport',
        from: null,
        to: { x: 3212, z: 3424, level: 0 },
        coins: 0,
        needs: [{ skill: 'magic', level: 25 }],
        runes: [{ item: 'lawrune', count: 1 }, { item: 'airrune', count: 3 }, { item: 'firerune', count: 1 }],
        run: { how: 'spell', component: 'magic:varrock_teleport' },
        cost: 5,
    };
    expect(travelAllowed(varrockTele, {
        skills: { magic: 66 },
        varps: {},
        items: ['lawrune', 'firerune', 'staff_of_air'],
        counts: { lawrune: 1, firerune: 1, staff_of_air: 1 },
        worn: ['dragon_longsword'],
    })).toBe(true);
});

test('travelAllowed supports worn teleport jewellery and travelLeg picks lowest charge first', async () => {
    const travelList = loadTravel('');
    const cw = travelList.find(t => t.id.startsWith('jewellery:ring_of_dueling:Castle Wars'))!;
    expect(travelAllowed(cw, {
        skills: {},
        varps: {},
        items: [],
        counts: {},
        worn: ['ring_of_dueling_1'],
    })).toBe(true);

    const actions: any[] = [];
    const listeners = new Set<() => void>();
    let pos = { worldX: 3200, worldZ: 3200, level: 0 };
    const ring1Slot = 4;
    const ring8Slot = 9;
    const inv = [
        { id: 2552, slot: ring8Slot, count: 1, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] },
        { id: 2566, slot: ring1Slot, count: 1, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] },
    ];
    const walker: any = {
        tick: () => 0,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            actions.push(a);
            if (a.type === 'useInventoryItem' && a.optionIndex === 4) {
                pos = { worldX: cw.to.x, worldZ: cw.to.z, level: cw.to.level };
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                inGame: true,
                player: pos,
                inventory: inv,
                equipment: [],
                skills: [],
            }),
            getDialog: () => null,
        },
        bot: {},
    };
    const timer = setInterval(() => { for (const l of [...listeners]) l(); }, 5);
    try {
        const res = await travelLeg(walker, { kind: 'travel', travel: cw, at: pos as any, to: cw.to }, {});
        expect(res.ok).toBe(true);
        expect(actions[0]).toMatchObject({ type: 'useInventoryItem', slot: ring1Slot, optionIndex: 4 });
    } finally {
        clearInterval(timer);
    }
});

test('MAGIC_GUILD_PORTAL_TRAVEL is loaded and gated on Magic 66', () => {
    const list = loadTravel('');
    const wiz = list.find(t => t.id.includes('wiztowerportal'));
    expect(MAGIC_GUILD_PORTAL_TRAVEL.length).toBe(3);
    expect(wiz).toBeDefined();
    expect(travelAllowed(wiz!, { skills: { magic: 65 }, varps: {}, items: [] })).toBe(false);
    expect(travelAllowed(wiz!, { skills: { magic: 66 }, varps: {}, items: [] })).toBe(true);
});

test('fareFloatTake scales rich accounts to 1000 gp while preserving 300 gp at 5000', () => {
    expect(fareFloatTake(0, 5000, 10)).toBe(300);
    expect(fareFloatTake(0, 10_000, 10)).toBe(1000);
    expect(fareFloatTake(250, 50_000, 30)).toBe(750);
});

test('travelAllowed requires a single staff covering all missing runes and preserves packSlots for worn jewellery', () => {
    const travelList = loadTravel('');
    const varrockTele = travelList.find(t => t.id.startsWith('spell:varrock_teleport'))!;
    const cw = travelList.find(t => t.id.startsWith('jewellery:ring_of_dueling:Castle Wars'))!;

    // Two separate single-element staves cannot both be equipped in the single weapon slot.
    expect(travelAllowed(varrockTele, {
        skills: { magic: 30 },
        varps: {},
        items: ['lawrune', 'staff_of_air', 'staff_of_fire'],
        counts: { lawrune: 1, staff_of_air: 1, staff_of_fire: 1 },
    })).toBe(false);

    // Worn air staff + inventory fire staff also fails when air runes are missing (swap unequips air staff).
    expect(travelAllowed(varrockTele, {
        skills: { magic: 30 },
        varps: {},
        items: ['lawrune', 'staff_of_fire'],
        counts: { lawrune: 1, staff_of_fire: 1 },
        worn: ['staff_of_air'],
    })).toBe(false);

    // One combo staff covers multiple missing elemental runes in a single slot.
    const earthFireSpell: Travel = {
        ...varrockTele,
        id: 'spell:test_lava',
        runes: [{ item: 'lawrune', count: 1 }, { item: 'earthrune', count: 1 }, { item: 'firerune', count: 1 }],
    };
    expect(travelAllowed(earthFireSpell, {
        skills: { magic: 30 },
        varps: {},
        items: ['lawrune', 'lava_battlestaff'],
        counts: { lawrune: 1, lava_battlestaff: 1 },
    })).toBe(true);

    // packSlots < 28 allows worn jewellery even when merged items.length >= 28.
    const thirtyItems = Array.from({ length: 30 }, (_, i) => `item_${i}`);
    expect(travelAllowed(cw, {
        skills: {},
        varps: {},
        items: thirtyItems,
        packSlots: 5,
        worn: ['ring_of_dueling_1'],
    })).toBe(true);
    expect(travelAllowed(cw, {
        skills: {},
        varps: {},
        items: thirtyItems,
        packSlots: 28,
        worn: ['ring_of_dueling_1'],
    })).toBe(false);
});

test('travelLeg equips covering staff when reserveCounts reserves spell runes and refuses without clicking if equip fails', async () => {
    const travelList = loadTravel('');
    const camelot = travelList.find(t => t.id.startsWith('spell:camelot_teleport'))!;
    const runWithStaffEquip = async (allowEquip: boolean, abortOnLanding: false | 'equip' | 'click' | 'landing' = false, route = false, worker = false) => {
        const stop = new AbortController();
        const actions: any[] = [];
        const listeners = new Set<() => void>(), early = new Set<() => void>();
        let pos = { worldX: 2947, worldZ: 3368, level: 0 };
        let inv = [
            { id: 563, slot: 0, count: 4 },
            { id: 556, slot: 1, count: 9 },
            { id: 1381, slot: 2, count: 1, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
        ];
        let worn: any[] = [{ id: 1333, slot: 3, count: 1 }];
        const walker: any = {
            tick: () => 0,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: any) => {
                actions.push(a);
                if (a.type === 'useInventoryItem' && abortOnLanding === 'equip') stop.abort();
                if (a.type === 'useInventoryItem' && allowEquip) {
                    if (a.slot === 2 && inv.some(i => i.id === 1381)) {
                        inv = inv.filter(i => i.slot !== 2).concat([{ id: 1333, slot: 2, count: 1, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }]);
                        worn = [{ id: 1381, slot: 3, count: 1 }];
                    } else if (a.slot === 2 && inv.some(i => i.id === 1333)) {
                        worn = [{ id: 1333, slot: 3, count: 1 }];
                    }
                }
                if (a.type === 'clickComponent') {
                    const land = () => { pos = { worldX: camelot.to.x, worldZ: camelot.to.z, level: camelot.to.level }; if (abortOnLanding) stop.abort(); };
                    // Hosted run 52754418693: the landing shows ticks later, and the caller stops its walk from its own listener.
                    if (abortOnLanding === 'landing') early.add(land); else land();
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    inGame: true,
                    player: pos,
                    inventory: inv,
                    equipment: worn,
                    skills: [{ name: 'Magic', level: 45, baseLevel: 45 }],
                }),
                getDialog: () => null,
            },
            bot: {},
        };
        if (worker) workerExecution(() => {}).bind(walker);
        const timer = setInterval(() => { for (const l of [...early, ...listeners]) l(); early.clear(); }, 5);
        try {
            const legs = [{ kind: 'travel', travel: camelot, at: pos as any, to: camelot.to }] as const;
            const opts = { reserveCounts: { airrune: 9, lawrune: 3 }, signal: stop.signal };
            const res = await (route ? walkRoute(walker, [...legs], opts) : travelLeg(walker, legs[0], opts));
            return { res, actions, worn: worn.map(i => i.id) };
        } finally {
            clearInterval(timer);
        }
    };

    const okRun = await runWithStaffEquip(true);
    expect(okRun.res.ok).toBe(true);
    expect(okRun.actions.some(a => a.type === 'useInventoryItem' && a.slot === 2)).toBe(true);
    expect(okRun.actions.some(a => a.type === 'clickComponent')).toBe(true);

    expect(okRun.worn).toEqual([1333]);
    // A caller that stops its walk on the landing tick gets its weapon back as well.
    expect((await runWithStaffEquip(true, 'click')).worn).toEqual([1333]);
    // The abort of a route in the tick of the click comes before the wait for the landing. The route ends all the same.
    const cut = await Promise.race([runWithStaffEquip(true, 'click', true), Bun.sleep(1000).then(() => null)]);
    expect(cut?.res).toMatchObject({ ok: false, reason: 'aborted' });
    expect(cut?.worn).toEqual([1333]);
    // The session of a worker parks each input of a stopped walk. The weapon still comes back, and the caller goes on.
    for (const at of ['equip', 'click', 'landing'] as const) {
        const parked = await Promise.race([runWithStaffEquip(true, at, true, true), Bun.sleep(1000).then(() => null)]);
        expect(parked?.res).toMatchObject({ ok: false, reason: 'aborted' });
        expect(parked?.worn).toEqual([1333]);
        expect(parked?.actions.some(a => a.type === 'clickComponent')).toBe(at !== 'equip');
    }

    const failRun = await runWithStaffEquip(false);
    expect(failRun.res.ok).toBe(false);
    expect(failRun.actions.some(a => a.type === 'clickComponent')).toBe(false);
});

test('a worn jewel comes back on when a worker stops its walk during the rub', async () => {
    const travel = loadTravel('').find(t => t.run.how === 'rub' && t.run.items.length > 1)!;
    const id = itemIdOf((travel.run as { items: string[] }).items[0]!)!;
    for (const at of ['unequip', 'rub', 'landing'] as const) {
        const stop = new AbortController(), listeners = new Set<() => void>(), early = new Set<() => void>();
        const jewel = { id, slot: 0, count: 1, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }, { text: 'Rub', opIndex: 4 }] };
        let pos = { worldX: 2947, worldZ: 3368, level: 0 }, inventory: any[] = [], equipment: any[] = [{ id, slot: 2, count: 1 }], ticks = 0;
        const walker: any = {
            tick: () => ticks,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: any) => {
                if (a.type === 'useEquipmentItem') { equipment = []; inventory = [jewel]; if (at === 'unequip') stop.abort(); }
                else if (a.optionIndex === 2) { equipment = [{ id, slot: 2, count: 1 }]; inventory = []; }
                else if (at === 'rub') stop.abort();
                else early.add(() => { pos = { worldX: travel.to.x, worldZ: travel.to.z, level: travel.to.level }; stop.abort(); });
                return { success: true };
            },
            sdk: { getState: () => ({ inGame: true, player: pos, inventory, equipment, skills: [] }), getDialog: () => null },
            bot: {},
        };
        workerExecution(() => {}).bind(walker);
        const timer = setInterval(() => { ticks++; for (const l of [...early, ...listeners]) l(); early.clear(); }, 5);
        try {
            const res = await walkRoute(walker, [{ kind: 'travel', travel, at: pos as any, to: travel.to }], { signal: stop.signal });
            await Bun.sleep(40);
            expect(res).toMatchObject({ ok: false, reason: 'aborted' });
            expect({ at, worn: equipment.map(i => i.id) }).toEqual({ at, worn: [id] });
        } finally { clearInterval(timer); }
    }
});
