import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { AL_KHARID_BANK, BRONZE_BAR_XP, FALADOR_EAST_BANK, bronzeBarsFor, ironOresFor, knifeKitGathers, smithUnlock, superheatPrepBank, superheatStep, unlockOres } from './smith-unlock';

const { kitRoomSlots } = await import('./smith-unlock');

test('a pack that the fishing row filled gives up a salmon for each missing slot of the knife kit, and a pack with room none', () => {
    const pack = (fish: number, others: number) => Array.from({ length: fish + others }, (_, slot) => ({ id: slot < others ? 590 : 329, slot }));
    expect(kitRoomSlots(pack(22, 6), 1)).toEqual([6]);
    expect(kitRoomSlots(pack(21, 6), 2)).toEqual([6]);
    expect(kitRoomSlots(pack(20, 6), 2)).toEqual([]);
    expect(kitRoomSlots(pack(22, 6), 0)).toEqual([]);
    expect(kitRoomSlots(pack(0, 28), 1)).toEqual([]);
});

test('the Falador unlock takes iron on the bronze trip without crowding out tin or the pickaxe', () => {
    const bronze: ReturnType<typeof unlockOres> = [{ id: 436, count: 12, how: 'mine' }, { id: 438, count: 12, how: 'mine' }];
    expect(unlockOres(12, 27, 15)).toEqual([...bronze, { id: 440, count: 3, how: 'mine' }]);
    expect(unlockOres(12, 24, 40)).toEqual(bronze);
    expect(unlockOres(12, 27, 14)).toEqual(bronze);
    expect(unlockOres(6, 27, 40).at(-1)?.count).toBe(6);
});

test('twelve bronze bars take a new account to Smithing 15', () => {
    expect(xpForLevel(15)).toBe(1860);
    expect(bronzeBarsFor(0)).toBe(12);
    expect(12 * BRONZE_BAR_XP).toBe(xpForLevel(15));
    expect(bronzeBarsFor(1000)).toBe(6);
    expect(bronzeBarsFor(1860)).toBe(0);
    expect(bronzeBarsFor(5000)).toBe(0);
});

test('iron ores: two a bar and two more, within the free slots', () => {
    expect(ironOresFor(2, 15)).toBe(6);
    expect(ironOresFor(1, 15)).toBe(4);
    expect(ironOresFor(2, 3)).toBe(3);
    expect(ironOresFor(0, 15)).toBe(2);
});

test('the unlock picks up the knife and log only when a bank view shows that the account owns none', () => {
    const log = { id: 1511, count: 1, how: 'spawn' as const }, knife = { id: 946, count: 1, how: 'spawn' as const };
    expect(knifeKitGathers([1265], [995])).toEqual([log, knife]);
    expect(knifeKitGathers([1511], [995])).toEqual([knife]);
    expect(knifeKitGathers([], [946, 1511])).toEqual([]);
    expect(knifeKitGathers([1265], undefined)).toEqual([]);
    // At the Wizards' Tower the spawn is at the stairs. The boy in Taverley is over 200 tiles from it.
    expect(knifeKitGathers([], [946, 1351], { worldX: 3104, worldZ: 3163, level: 2 })).toEqual([log]);
    expect(knifeKitGathers([], [946, 1351], { worldX: 2956, worldZ: 3508, level: 0 })).toEqual([]);
});

test('the Superheat unlock mines what the pack holds, casts only to make room, and leaves with the last ore', () => {
    const TIN = 438, COPPER = 436, IRON = 440;
    // Each gather and each cast of a whole unlock from the state of the pack: a stop at any step goes on from there.
    const play = (bronze: number, iron: number, pack: { copper: number; tin: number; iron: number; free: number }) => {
        const steps: string[] = [];
        for (let i = 0; i < 40; i++) {
            const step = superheatStep(bronze, iron, pack);
            if (step.kind === 'leave') return { steps, bronze, pack };
            if (step.kind === 'cast') {
                steps.push(`cast ${step.bars}`);
                bronze -= step.bars;
                pack = { ...pack, tin: pack.tin - step.bars, copper: pack.copper - step.bars, free: pack.free + step.bars };
                continue;
            }
            const n = (id: number) => step.gathers.find(g => g.id === id)?.count ?? 0;
            steps.push(`mine ${n(TIN)}/${n(COPPER)}/${n(IRON)}`);
            pack = { tin: pack.tin + n(TIN), copper: pack.copper + n(COPPER), iron: pack.iron + n(IRON), free: pack.free - n(TIN) - n(COPPER) - n(IRON) };
            expect(pack.free).toBeGreaterThanOrEqual(0);
        }
        throw Error(`no end: ${steps.join(', ')}`);
    };
    const none = { copper: 0, tin: 0, iron: 0, free: 23 };
    // The kit takes five slots: 26 ores need three casts in the mine, and nine bars are cast on the walk.
    const whole = play(12, 2, none);
    expect(whole.steps).toEqual(['mine 12/11/0', 'cast 3', 'mine 0/1/2']);
    expect(whole).toMatchObject({ bronze: 9, pack: { copper: 9, tin: 9, iron: 2 } });
    // Two iron ores from the bank.
    expect(play(12, 2, { ...none, iron: 2, free: 21 }).steps).toEqual(['mine 11/10/0', 'cast 3', 'mine 1/2/0']);
    expect(play(12, 2, { ...none, free: 26 }).steps).toEqual(['mine 12/12/2']);
    expect(play(0, 2, none).steps).toEqual(['mine 0/0/2']);
    expect(play(9, 2, { copper: 9, tin: 9, iron: 2, free: 0 }).steps).toEqual([]);
    // Stops in the tin and in the copper, and a pack with few slots.
    expect(play(12, 2, { copper: 0, tin: 7, iron: 0, free: 16 }).steps[0]).toBe('mine 5/11/0');
    expect(play(12, 2, { copper: 4, tin: 12, iron: 0, free: 7 }).steps[0]).toBe('mine 0/7/0');
    // Each bar stays in the pack: 12 bars and 2 ores need 14 slots.
    for (const free of [14, 15, 17, 21]) expect(play(12, 2, { ...none, free }).pack.iron).toBe(2);
    expect(() => play(12, 2, { ...none, free: 12 })).toThrow('no room');
    expect(() => superheatStep(12, 2, { copper: 0, tin: 0, iron: 0, free: 0 })).toThrow('no room');
});

test('superheatPrepBank picks the nearest reachable bank and teleports into Falador when enabled and funded', () => {
    expect(superheatPrepBank({ worldX: 3240, worldZ: 3243, level: 0 }, { teleport: true, canTele: true, hasTollCoins: true })).toEqual({
        name: 'Al Kharid bank',
        tile: AL_KHARID_BANK,
        teleportAfter: true,
    });
    expect(superheatPrepBank({ worldX: 3240, worldZ: 3243, level: 0 }, { teleport: true, canTele: true, hasTollCoins: false })).toEqual({
        name: 'Draynor bank',
        tile: { x: 3092, z: 3245, level: 0 },
        teleportAfter: true,
    });
    expect(superheatPrepBank({ worldX: 3104, worldZ: 3163, level: 2 }, { teleport: true, canTele: true, hasTollCoins: true })).toEqual({
        name: 'Draynor bank',
        tile: { x: 3092, z: 3245, level: 0 },
        teleportAfter: true,
    });
    expect(superheatPrepBank({ worldX: 2965, worldZ: 3378, level: 0 }, { teleport: true, canTele: true, hasTollCoins: true })).toEqual({
        name: 'Falador east bank',
        tile: FALADOR_EAST_BANK,
        teleportAfter: false,
    });
    expect(superheatPrepBank({ worldX: 3013, worldZ: 3355, level: 0 }, { teleport: true, canTele: true, hasTollCoins: true })).toEqual({
        name: 'Falador east bank',
        tile: FALADOR_EAST_BANK,
        teleportAfter: false,
    });
    expect(superheatPrepBank({ worldX: 3240, worldZ: 3243, level: 0 }, { teleport: false, canTele: true, hasTollCoins: true })).toEqual({
        name: 'Falador east bank',
        tile: FALADOR_EAST_BANK,
        teleportAfter: false,
    });
    expect(superheatPrepBank({ worldX: 3240, worldZ: 3243, level: 0 }, { teleport: true, canTele: false, hasTollCoins: true })).toEqual({
        name: 'Falador east bank',
        tile: FALADOR_EAST_BANK,
        teleportAfter: false,
    });
});

test('the bank is shut before the first Superheat cast, because the server refuses a cast while it is open', async () => {
    // Bronze done, and the ores and runes in the pack beside the open bank: no walk to the mine shuts it before the casts.
    let tick = 0, shutAt = Infinity;
    const casts: { bankOpen: boolean }[] = [], listeners = new Set<() => void>(), end = Error('first cast');
    const pack = [[1265, 1], [561, 2], [554, 8], [440, 1], [440, 1]].map(([id, count], slot) => ({ slot, id: id!, count: count!, name: '' }));
    const open = () => tick < shutAt, skill = { level: 50, baseLevel: 50, experience: 0 };
    const at = { ...FALADOR_EAST_BANK, worldX: FALADOR_EAST_BANK.x, worldZ: FALADOR_EAST_BANK.z, hp: 40, maxHp: 40, isDead: false, lifeId: 1 };
    const s = {
        account: 'Test', tick: () => tick, ended: new Promise(() => {}), onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({ tick, player: at, inventory: pack, equipment: [], nearbyNpcs: [], nearbyLocs: [], bank: { isOpen: open(), items: [] }, interface: { isOpen: open() } }),
            getInventory: () => pack, getEquipment: () => [], getDialog: () => null, getSkill: () => skill, getSkillXp: (name: string) => name === 'Smithing' ? xpForLevel(15) : 0,
        },
        bot: { equipItem: async () => ({ success: true }) },
        direct: async (action: { type: string }) => {
            if (action.type === 'closeModal') shutAt = tick + 1;
            if (action.type === 'spellOnItem') { casts.push({ bankOpen: open() }); throw end; }
            return { success: true };
        },
    };
    const clock = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try { await expect(smithUnlock(s as never, { superheat: true })).rejects.toThrow('first cast'); } finally { clearInterval(clock); }
    expect(casts.length).toBeGreaterThan(0);
    expect(casts.filter(c => c.bankOpen)).toEqual([]);
});
