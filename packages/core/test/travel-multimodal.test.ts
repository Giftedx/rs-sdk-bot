import { expect, test } from 'bun:test';
import { fareFloatTake } from '../src/trip';
import { loadTravel, MAGIC_GUILD_PORTAL_TRAVEL, staffCoversAny, travelAllowed, type Travel } from '../src/travel';
import { travelLeg } from '../src/walk/travel';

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
