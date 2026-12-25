import { describe, expect, test } from 'bun:test';
import { bearDue, RAW_BEAR, RAW_RAT, WYDIN_ERRANDS, wydinShort, CHOMPY_SEASONINGS, coalShort, crandorPlankPlan, dyeStopCount, dyeWithdraw, gobdipDyesOwed, hudoShort, HUDO_COINS, OUTPOST_PLANKS, outpostPlankPlan, passingShort, passingStopsOn, passingWithdraw } from '../src/quest/passing-stops';
import { needs } from '../src/quest/sweep-needs';
import { CHOMPY_NEVER_ASKED, presetFor } from '../src/quest/sweep-plan';

const flags = (dragon: string, observatory: string) => [{ name: 'Dragon Slayer', state: dragon }, { name: 'Observatory Quest', state: observatory }];
const NEW = flags('not started', 'not started');
const ON = { QUEST_PASSING_STOPS: '1' };
const BUCKET = 1925, SAND = 1783, GLASS = 1775, PLANK = 960;

describe('passing stops', () => {
    test('a stop takes what quests not yet started need and the account does not own', () => {
        const uses = [{ quest: 'Dragon Slayer', count: 3 }, { quest: 'Observatory Quest', count: 3 }];
        expect(passingShort(NEW, 0, uses)).toBe(6);
        expect(passingShort(NEW, 4, uses)).toBe(2);
        expect(passingShort(NEW, 7, uses)).toBe(0);
        expect(passingShort(flags('complete', 'not started'), 0, uses)).toBe(3);
        expect(passingShort(flags('complete', 'started'), 0, uses)).toBe(0);
        expect(passingShort(null, 0, uses)).toBe(0);
    });

    test('the units are the ones the sweeps of the later quests ask for', () => {
        const kit = (key: string) => needs(presetFor(key), false, key);
        expect(kit('dragon').get(PLANK)).toBe(3);
        expect(kit('itgronigen').get(PLANK)).toBe(3);
        expect(kit('itgronigen').get(GLASS)).toBe(1);
    });

    test('the outpost walk runs for Dragon Slayer; the Observatory plank there is a spare', () => {
        expect(outpostPlankPlan(NEW, 0)).toEqual({ count: 4, spare: 1 });
        expect(OUTPOST_PLANKS).toHaveLength(4);
        expect(outpostPlankPlan(NEW, 2)).toEqual({ count: 4, spare: 3 });
        expect(outpostPlankPlan(flags('not started', 'complete'), 0)).toEqual({ count: 3, spare: 0 });
        // Planks owned already, or Dragon Slayer done: the Observatory's planks alone come from Crandor or its own sweep.
        expect(outpostPlankPlan(NEW, 3)).toBeNull();
        expect(outpostPlankPlan(flags('complete', 'not started'), 0)).toBeNull();
    });

    test('the Holy Grail sweep withdraws one bucket for the Entrana glass, and only then', () => {
        const bank = [{ id: BUCKET, count: 10 }], pack: { id: number; count: number }[] = [];
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 19 }, ON)).toEqual([{ id: BUCKET, count: 1 }]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [...bank, { id: SAND, count: 1 }], free: 19 }, ON)).toEqual([{ id: SAND, count: 1 }]);
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 19 }, {})).toEqual([]);
        expect(passingWithdraw('merlin', NEW, { pack, bank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 5 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack: [{ id: BUCKET, count: 1 }], bank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [...bank, { id: GLASS, count: 1 }], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', flags('not started', 'complete'), { pack, bank, free: 19 }, ON)).toEqual([]);
    });

    test('the Scorpion Catcher sweep takes coins for the Chompy seasonings at Hudo', () => {
        const kit = needs(presetFor('chompybird'), false, 'chompybird');
        for (const { id } of CHOMPY_SEASONINGS) expect(kit.get(id)).toBe(1);
        for (const id of CHOMPY_NEVER_ASKED) expect(kit.has(id)).toBe(false);
        const chompy = (state: string) => [{ name: 'Big Chompy Bird Hunting', state }], TOMATO = 1982, COINS = 995;
        expect(hudoShort(chompy('not started'), id => id === TOMATO ? 1 : 0).map(i => i.id)).toEqual([2128, 1957]);
        expect(hudoShort(chompy('complete'), () => 0)).toEqual([]);
        const rich = [{ id: COINS, count: 2_000 }], pack: { id: number; count: number }[] = [];
        expect(passingWithdraw('scorpion', chompy('not started'), { pack, bank: rich, free: 19 }, ON)).toEqual([{ id: COINS, count: HUDO_COINS }]);
        expect(passingWithdraw('scorpion', chompy('not started'), { pack, bank: [{ id: COINS, count: 100 }], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('scorpion', chompy('complete'), { pack, bank: rich, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('scorpion', chompy('not started'), { pack, bank: rich, free: 19 }, {})).toEqual([]);
    });

    test('the Scorpion Catcher sweep takes the best pickaxe for the coal of Elemental Workshop', () => {
        const COAL = 453, STEEL = 1269, BRONZE = 1265;
        expect(needs(presetFor('elemental'), false, 'elemental').get(COAL)).toBe(4);
        const elemental = (state: string) => [{ name: 'Elemental Workshop', state }];
        expect(coalShort(elemental('not started'), 1)).toBe(3);
        expect(coalShort(elemental('complete'), 0)).toBe(0);
        const bank = [{ id: BRONZE, count: 1 }, { id: STEEL, count: 1 }], pack: { id: number; count: number }[] = [];
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank, free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack: [{ id: BRONZE, count: 1 }], bank, free: 19 }, ON)).toEqual([]);
        // The log of the 3-tick swing: only with a knife, once, and with room for it.
        const LOG = { id: 1511, count: 1 }, kitBank = [...bank, { id: 946, count: 1 }, { id: 1511, count: 2 }];
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: kitBank, free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }, LOG]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack: [LOG], bank: kitBank, free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: [...bank, LOG], free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: kitBank, free: 7 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('complete'), { pack, bank: kitBank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: [...bank, { id: COAL, count: 4 }], free: 19 }, ON)).toEqual([]);
    });

    test('Crandor gives the Observatory at most the 2 planks in reach', () => {
        const dragonDone = flags('started', 'not started');
        expect(crandorPlankPlan(dragonDone, 1)).toBe(2);
        expect(crandorPlankPlan(dragonDone, 2)).toBe(1);
        expect(crandorPlankPlan(dragonDone, 0)).toBe(2);
        expect(crandorPlankPlan(dragonDone, 3)).toBe(0);
        expect(crandorPlankPlan(flags('started', 'complete'), 0)).toBe(0);
    });

    const GOB = (state: string) => [...NEW, { name: 'Goblin Diplomacy', state }];
    const REDBERRY = 1951, WOAD = 1793, ONION = 1957, COINS = 995;
    const of = (rows: Record<number, number>) => (id: number) => rows[id] ?? 0;

    test('the dye chain runs until Goblin Diplomacy is complete or a dye is owned', () => {
        expect(gobdipDyesOwed(GOB('not started'), of({}))).toBe(true);
        expect(gobdipDyesOwed(GOB('started'), of({}))).toBe(true);
        expect(gobdipDyesOwed(GOB('complete'), of({}))).toBe(false);
        expect(gobdipDyesOwed(NEW, of({}))).toBe(false);
        expect(gobdipDyesOwed(null, of({}))).toBe(false);
        for (const id of [1763, 1765, 1767, 1769, 286, 287]) expect(gobdipDyesOwed(GOB('started'), of({ [id]: 1 }))).toBe(false);
    });

    test('each dye stop runs only when the account owns what the stop before gave', () => {
        const run = (stop: Parameters<typeof dyeStopCount>[0], owned: Record<number, number>, coins = 0) => dyeStopCount(stop, GOB('started'), of(owned), coins);
        expect(run('redberries', {})).toBe(3);
        expect(run('redberries', { [REDBERRY]: 1 })).toBe(2);
        expect(run('woad', {}, 80)).toBe(0);
        expect(run('woad', { [REDBERRY]: 3 }, 80)).toBe(2);
        // Holy Grail keeps 60 coins for its Karamja boats.
        expect(run('woad', { [REDBERRY]: 3 }, 79)).toBe(0);
        expect(run('onions', { [REDBERRY]: 3 })).toBe(0);
        expect(run('onions', { [REDBERRY]: 3, [WOAD]: 2 })).toBe(2);
        expect(run('onions', { [REDBERRY]: 3, [WOAD]: 2, [ONION]: 2 })).toBe(0);
        expect(dyeStopCount('redberries', GOB('complete'), of({}), 0)).toBe(0);
    });

    test('the Draynor pass withdraws what the pack lacks for Aggie, or nothing when the account cannot pay all three dyes', () => {
        const owned = { [REDBERRY]: 3, [WOAD]: 2, [ONION]: 2, [COINS]: 300 };
        const pack = { [ONION]: 2, [COINS]: 300 };
        expect(dyeWithdraw(GOB('started'), of(owned), of(pack))).toEqual([{ id: REDBERRY, amount: 3 }, { id: WOAD, amount: 2 }]);
        expect(dyeWithdraw(GOB('started'), of(owned), of(owned))).toEqual([]);
        for (const id of [REDBERRY, WOAD, ONION, COINS]) expect(dyeWithdraw(GOB('started'), of({ ...owned, [id]: 1 }), of(pack))).toBeNull();
        expect(dyeWithdraw(GOB('complete'), of(owned), of(pack))).toBeNull();
    });

    test('Holy Grail withdraws the coins for Wyson when the redberries are owned', () => {
        const glassOwned = [{ id: GLASS, count: 1 }, { id: COINS, count: 500 }];
        expect(passingWithdraw('grail', GOB('not started'), { pack: [], bank: [...glassOwned, { id: REDBERRY, count: 3 }], free: 19 }, ON)).toEqual([{ id: COINS, count: 20 }]);
        expect(passingWithdraw('grail', GOB('not started'), { pack: [], bank: glassOwned, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('dragon', GOB('not started'), { pack: [], bank: [...glassOwned, { id: REDBERRY, count: 3 }], free: 19 }, ON)).toEqual([]);
    });

    test('The Knight\'s Sword takes the ritual meats and the cheese that later quests need', () => {
        const druid = needs(presetFor('druid'), false, 'druid'), ball = needs(presetFor('ball'), false, 'ball');
        const [BEEF, CHICKEN, CHEESE] = WYDIN_ERRANDS.map(i => i.id);
        for (const id of [BEEF!, CHICKEN!, RAW_RAT]) expect(druid.get(id)).toBe(1);
        expect(ball.get(CHEESE!)).toBe(1);
        const state = (ritual: string, house: string) => [{ name: 'Druidic Ritual', state: ritual }, { name: "Witch's House", state: house }];
        const short = (f: Parameters<typeof wydinShort>[0], owned: Record<number, number> = {}) => wydinShort(f, of(owned)).map(i => i.id);
        expect(short(state('not started', 'not started'))).toEqual([BEEF!, CHICKEN!, CHEESE!]);
        expect(short(state('not started', 'not started'), { [CHEESE!]: 1, [BEEF!]: 1 })).toEqual([CHICKEN!]);
        expect(short(state('started', 'complete'))).toEqual([]);
        expect(short(null)).toEqual([]);
    });

    test('Fight Arena takes the bear meat while Tree Gnome Village is ahead and each of its logs keeps a slot', () => {
        expect(needs(presetFor('druid'), false, 'druid').get(RAW_BEAR)).toBe(1);
        const state = (ritual: string, village: string) => [{ name: 'Druidic Ritual', state: ritual }, { name: 'Tree Gnome Village', state: village }];
        const due = (f: Parameters<typeof bearDue>[0], owned: Record<number, number> = {}, free = 7, logs = 0) => bearDue(f, of(owned), { free, logs });
        expect(due(state('not started', 'started'))).toBe(true);
        expect(due(state('not started', 'started'), {}, 6)).toBe(false);
        expect(due(state('not started', 'started'), {}, 6, 1)).toBe(true);
        expect(due(state('not started', 'complete'))).toBe(false);
        expect(due(state('complete', 'started'))).toBe(false);
        expect(due(state('not started', 'started'), { [RAW_BEAR]: 1 })).toBe(false);
        expect(due(null)).toBe(false);
    });

    test('no stop runs without the plan row flag', () => {
        expect(passingStopsOn({})).toBe(false);
        expect(passingStopsOn(ON)).toBe(true);
    });
});
