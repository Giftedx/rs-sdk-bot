import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { coverNeeded, handItem, FAVOUR, FAVOUR_COMPLETE, FAVOUR_ITEM as I, SPARE_PART_COINS, TEA_CUPS, bankedGoods, coinSource, coinTake, favourKit, favourUnpaid, fightLost, fightNeeds, lightGemGoal, mealTakes, kitShort, kitWithdraw, pickaxeTakes, supplyStopDue, lampsLeft, lampXpToCome, lightsLeft, teaHerbsLeft, vanePartsLeft } from '../src/quest/favour';
import { usablePickaxe } from '../src/gather/tools';
import { guildActorFacts } from '../../core/src/guild-facts';
import { converseDialogue } from '../../../scripts/generated/quest-lib';
import { findLongPath, getDoorAt, isTileWalkable } from '../../../vendor/rs-sdk/sdk/pathfinding';

const pack = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const kit = (stage: number, multi = 0, held = pack()) => Object.fromEntries(favourKit(stage, multi, held).map(n => [n.key, n.count]));

describe('One Small Favour state', () => {
    test('a new quest without the fees of the smithy and the ship asks for the coins, and a started quest goes on', () => {
        expect(favourUnpaid(0, 7)).toBe('One Small Favour has 7 coins: missing 995:300');
        expect(favourUnpaid(0, 49)).toContain('missing 995:300');
        expect(favourUnpaid(0, 50)).toBeNull();
        expect(favourUnpaid(FAVOUR.apothecary, 7)).toBeNull();
    });

    test('a Big Wolf at the glider needs the melee prayer, and a weak attacker or an empty prayer does not', () => {
        expect(coverNeeded(73, 24)).toBe(true);
        expect(coverNeeded(73, 0)).toBe(false);
        expect(coverNeeded(13, 24)).toBe(false);
        expect(coverNeeded(undefined, 24)).toBe(false);
    });

    test('the hand after a bank stop: the best blade with runes for the casts, the staff of water without them', () => {
        const [staff, blade] = [1383, 1329];
        expect(handItem({ hand: staff, best: blade, staff: undefined, water: 21 })).toBe(blade);
        expect(handItem({ hand: staff, best: blade, staff: undefined, water: 5 })).toBeUndefined();
        expect(handItem({ hand: staff, best: undefined, staff: undefined, water: 21 })).toBeUndefined();
        // After a death the hand is empty, and the runes of the pack are gone with the blade.
        expect(handItem({ hand: undefined, best: undefined, staff, water: 0 })).toBe(staff);
        expect(handItem({ hand: undefined, best: blade, staff, water: 0 })).toBe(staff);
        expect(handItem({ hand: undefined, best: blade, staff: undefined, water: 0 })).toBe(blade);
        expect(handItem({ hand: undefined, best: undefined, staff: undefined, water: 0 })).toBeUndefined();
        // The blade of the first stop, a bow and a pickaxe stay.
        for (const hand of [blade, 861, 1275, 1381]) expect(handItem({ hand, best: 4587, staff, water: 14 })).toBeUndefined();
    });

    test('the kit of a fresh start, and what each state no longer needs', () => {
        expect(kit(0)).toEqual({ steel: 4, bronze: 1, iron: 1, guam: 2, marentill: 1, harralander: 1, bowl: 1, cup: 1, chisel: 1, hammer: 1, pot: 1, cages: 5 });
        expect(kit(FAVOUR.apothecary).steel).toBe(1);
        expect(kit(FAVOUR.teaMade, 0, pack(I.tea))).toEqual({ steel: 1, bronze: 1, iron: 1, chisel: 1, hammer: 1, pot: 1, cages: 5 });
        expect(kit(FAVOUR.pilot)).toEqual({ steel: 1, bronze: 1, iron: 1, chisel: 1, hammer: 1, pot: 1, cages: 5 });
        expect(kit(FAVOUR.lightsFixed).chisel).toBeUndefined();
        expect(kit(FAVOUR.vaneFixed)).toEqual({ pot: 1, cages: 5 });
        expect(kit(FAVOUR.horvikCages)).toEqual({ cages: 5 });
        // New salts ask for another airtight pot (favour_apothecary.rs2).
        expect(kit(FAVOUR.backHorvik)).toEqual({ pot: 1, cages: 5 });
        expect(kit(FAVOUR.backHorvik, 0, pack(I.salts))).toEqual({ cages: 5 });
        // Horvik converts one pigeon cage for each chicken cage that a death took (favour_horvik.rs2).
        expect(kit(FAVOUR.backSeth)).toEqual({ cages: 5 });
        expect(kit(FAVOUR.backSeth, 0, pack(I.chickenCage, I.chickenCage))).toEqual({ cages: 3 });
        expect(kit(FAVOUR.backSeth, 0, pack(...Array(5).fill(I.chickenCage)))).toEqual({});
        expect(kit(FAVOUR.backJohanhus)).toEqual({});
    });

    test('a lost item is paid from the pack, a bank with enough coins, or the knights of Ardougne', () => {
        const from = (held: number, price: number, bank: number | undefined, knights = true) => coinSource({ held, price, bank, knights });
        expect(from(150, 100, undefined)).toBeNull();
        // The gate of Al Kharid took 10 of the 200 coins for the mahogany.
        expect(from(200, 200, undefined)).toBe('knights');
        expect(from(0, 100, 5000)).toBe('bank');
        expect(from(60, 100, 90)).toBe('bank');
        // A death took the 1,414 coins and the scroll: Cromperty gives another one only for 100 coins (favour_cromperty.rs2).
        expect(from(0, 100, undefined)).toBe('knights');
        expect(from(0, 100, 99)).toBe('knights');
        expect(from(0, 100, undefined, false)).toBe('bank');
        expect(from(0, 100, 99, false)).toBe('missing');
    });

    test('a bank that can pay a price fills the pack to that price in one stop', () => {
        expect(SPARE_PART_COINS).toEqual([335, 670, 1000]);
        for (const price of [100, 200, 500, ...SPARE_PART_COINS]) {
            for (const held of [0, 1, price - 1]) for (const bank of [price - held, 1000, 1500, 80_000]) {
                if (coinSource({ held, price, bank, knights: true }) !== 'bank') continue;
                expect(held + coinTake(held, bank)).toBeGreaterThanOrEqual(price);
            }
        }
        expect(coinSource({ held: 0, price: 1000, bank: 1050, knights: true })).toBe('bank');
        expect(coinTake(0, 1050)).toBe(1050);
        expect(coinTake(1500, 9000)).toBe(0);
    });

    test('an item of the quest in the bank comes back for the stages that use it', () => {
        const goods = (stage: number, ...bank: number[]) => bankedGoods(stage, pack(...bank));
        expect(goods(FAVOUR.slagilith, I.scroll, I.tincture)).toEqual([{ id: I.scroll, amount: 1 }, { id: I.tincture, amount: 1 }]);
        expect(goods(FAVOUR.backPhantuwti, I.scroll)).toEqual([]);
        expect(goods(FAVOUR.backSeth, I.chickenCage, I.chickenCage, I.airtightPot)).toEqual([{ id: I.chickenCage, amount: 2 }]);
        expect(goods(FAVOUR.vaneParts, I.pillarBroken, I.ornamentFixed)).toHaveLength(2);
        expect(goods(FAVOUR.complete, I.lamp)).toEqual([{ id: I.lamp, amount: 1 }]);
        // A row without a loss has none of them in the bank and makes no stop.
        for (const stage of Object.values(FAVOUR)) expect(goods(stage, I.coins, I.hammer, I.pot, I.steel, I.pigeonCage, ...TEA_CUPS)).toEqual([]);
    });

    test('a started tea asks only for its missing herbs, and a made part asks for no bar', () => {
        const cup = pack(4470);
        expect(teaHerbsLeft(4470)).toEqual([I.guam, I.guam]);
        const needs = kit(FAVOUR.tea, 0, cup);
        expect(needs.guam).toBe(2);
        expect(['marentill', 'harralander', 'bowl', 'cup'].filter(k => k in needs)).toEqual([]);
        expect(TEA_CUPS.every(id => teaHerbsLeft(id)!.length > 0)).toBe(true);
        expect(kit(FAVOUR.vaneParts, 1 << 22, pack(I.pillarFixed))).toEqual({ steel: 1, hammer: 1, pot: 1, cages: 5 });
    });

    // guthix_rest.rs2 refuses a brewer only below favour_tea, and favour_bleemadge.rs2 takes any cup of the tea up to favour_tea_made.
    test('a tea that a death took on the way to the pilot is made again', () => {
        expect(kit(FAVOUR.teaMade)).toMatchObject({ guam: 2, marentill: 1, harralander: 1, bowl: 1, cup: 1 });
        const text = readFileSync(new URL('../../../scripts/generated/quest-favour.ts', import.meta.url), 'utf8');
        const pilot = text.slice(text.indexOf("[F.pilot, 'pilot'"), text.indexOf("[F.arhein, 'arhein'"));
        expect(pilot).toContain('await tea();');
        expect(pilot).not.toContain('q.fail');
        // The stage is past teaMade already, so the brewing ends with the tea in the pack.
        expect(text).toContain('k < 6 && !held(ITEM.tea)');
    });

    // The yard gates and both doors of the house can be shut. A walk that ends in the yard then has no door in reach to Seth.
    test('each tile where the walk to Seth can end is inside his house', () => {
        const text = readFileSync(new URL('../../../scripts/generated/quest-favour.ts', import.meta.url), 'utf8');
        const [x, z, tol] = /^const SETH: Spot = \{ x: (\d+), z: (\d+)(?:, tol: (\d+))? \};/m.exec(text)!.slice(1).map(n => Number(n ?? 3)) as [number, number, number];
        const doors = [getDoorAt(0, 3225, 3293)!, getDoorAt(0, 3230, 3291)!];
        const outside: string[] = [];
        for (let dx = -tol; dx <= tol; dx++) for (let dz = -tol; dz <= tol; dz++) {
            const to = { x: x + dx, z: z + dz };
            if ((!dx && !dz) || !isTileWalkable(0, to.x, to.z)) continue;
            const end = findLongPath(0, x, z, to.x, to.z, 500, doors).at(-1);
            if (end?.x !== to.x || end.z !== to.z) outside.push(`${to.x},${to.z}`);
        }
        expect(isTileWalkable(0, x, z)).toBe(true);
        expect(outside).toEqual([]);
    });

    test('the pickaxe for the ore follows the Mining level, and the one for the Slagilith the Attack level', () => {
        const [RUNE, STEEL, BRONZE] = [1275, 1269, 1265];
        const take = (held: number[], stock: number[], mining: number, attack = 60, mine = true, fight = true) =>
            pickaxeTakes({ held: pack(...held), stock: pack(...stock), mine, fight, mining, attack });
        expect(take([], [RUNE, BRONZE], 40)).toEqual([BRONZE]);
        expect(take([], [RUNE, BRONZE], 41)).toEqual([RUNE]);
        expect(take([RUNE], [STEEL], 40)).toEqual([STEEL]);
        // No tool for the ore, but a weapon for the fight: any pickaxe in hand lifts the cut of two thirds.
        expect(take([], [RUNE], 40)).toEqual([RUNE]);
        expect(take([], [RUNE], 40, 60, true, false)).toEqual([]);
        expect(take([], [RUNE, BRONZE], 41, 39, true, true)).toEqual([RUNE, BRONZE]);
        expect(take([BRONZE], [RUNE], 1)).toEqual([]);
    });

    test('the Runecraft loop mines with a pickaxe that its levels allow', () => {
        expect(usablePickaxe(pack(1275, 1271), { mining: 40 })).toBe(1271);
        expect(usablePickaxe(pack(1275), { mining: 40 })).toBeUndefined();
        expect(usablePickaxe(pack(1275, 1265), { mining: 99, attack: 1 })).toBe(1265);
        expect(usablePickaxe(pack(1275, 1265), { mining: 99 })).toBe(1275);
    });

    test('a need counts each form, and the bank gives only what is short', () => {
        const need = { key: 'guam', ids: [I.guam, I.grimyGuam], count: 2 };
        expect(kitShort(need, pack(I.grimyGuam))).toBe(1);
        expect(kitWithdraw(need, pack(I.grimyGuam), () => 5)).toEqual([{ id: I.guam, amount: 1 }]);
        expect(kitWithdraw(need, pack(), id => id === I.grimyGuam ? 1 : 0)).toEqual([{ id: I.grimyGuam, amount: 1 }]);
        expect(kitWithdraw(need, pack(I.guam, I.guam), () => 5)).toEqual([]);
    });

    // Live run, plan-64-slayer-99: the restart stood at the druid tower with all that the bank had for it in the pack.
    test('a restart goes to the bank only for an item or for room', () => {
        expect(supplyStopDue({ bankKnown: true, takes: 0, free: 14, wanted: 10 })).toBe(false);
        expect(supplyStopDue({ bankKnown: true, takes: 1, free: 14, wanted: 10 })).toBe(true);
        expect(supplyStopDue({ bankKnown: true, takes: 0, free: 9, wanted: 10 })).toBe(true);
        expect(supplyStopDue({ bankKnown: false, takes: 0, free: 14, wanted: 10 })).toBe(true);
    });

    // Live run, plan-64-slayer-99: the account woke the Slagilith with 0 prayer points and no meal, and left at 21 of 99 hitpoints.
    test('the fight with the Slagilith starts with prayer and meals', () => {
        expect(fightNeeds({ points: 0, level: 99, hp: 99, maxHp: 99, heal: 0 })).toEqual({ pray: true, heal: 40 });
        expect(fightNeeds({ points: 0, level: 99, hp: 22, maxHp: 99, heal: 0 })).toEqual({ pray: true, heal: 88 });
        expect(fightNeeds({ points: 60, level: 99, hp: 99, maxHp: 99, heal: 45 })).toEqual({ pray: false, heal: 0 });
        expect(fightNeeds({ points: 43, level: 43, hp: 60, maxHp: 60, heal: 40 }).pray).toBe(false);
    });

    test('the meals come from the bank, the largest first, in the free slots', () => {
        const foods = [{ id: 333, heal: 7 }, { id: 329, heal: 9 }];
        const bank = (id: number) => id === 329 ? 12 : id === 333 ? 4 : 0;
        expect(mealTakes(88, 9, foods, bank)).toEqual([{ id: 329, amount: 9 }]);
        expect(mealTakes(120, 20, foods, bank)).toEqual([{ id: 329, amount: 12 }, { id: 333, amount: 2 }]);
        expect(mealTakes(40, 0, foods, bank)).toEqual([]);
        expect(mealTakes(0, 9, foods, bank)).toEqual([]);
    });

    test('a fight with no prayer and no meal ends one hit before the retreat', () => {
        expect(fightLost({ points: 0, hp: 41, maxHp: 99, heal: 0 })).toBe(true);
        expect(fightLost({ points: 0, hp: 42, maxHp: 99, heal: 0 })).toBe(false);
        expect(fightLost({ points: 0, hp: 30, maxHp: 99, heal: 9 })).toBe(false);
        expect(fightLost({ points: 5, hp: 30, maxHp: 99, heal: 0 })).toBe(false);
    });

    // The Smash click fell in the delay of the scroll and the server dropped it: 105 ticks with Spike left 2 of 60 hitpoints.
    test('the fight loop sets the style again', () => {
        const text = readFileSync(new URL('../../../scripts/generated/quest-favour.ts', import.meta.url), 'utf8');
        const loop = text.slice(text.indexOf('k < 480'), text.indexOf('k < 480') + 900);
        expect(loop).toContain('await smashStyle();');
    });

    // favour_lights.rs2 and quest_favour.constant: fixed bits 1 to 8, searched bits 12 down to 9 and 16 down to 13.
    test('the landing lights: all eight in walking order, then those with no fixed bit', () => {
        expect(lightsLeft(0).map(l => l.index)).toEqual([0, 4, 5, 1, 2, 6, 7, 3]);
        expect(lightsLeft((1 << 1) | (1 << 8)).map(l => l.index)).toEqual([4, 5, 1, 2, 6, 3]);
        expect(lightsLeft(1 << 12).filter(l => l.searched).map(l => l.index)).toEqual([0]);
        expect(lightsLeft(1 << 16).filter(l => l.searched).map(l => l.index)).toEqual([4]);
        expect(lightsLeft(0b111111110)).toEqual([]);
    });

    // uncut_gem.rs2: the chisel can smash an opal, a jade or a red topaz at each Crafting level, and favour_gnormadium.rs2 gives
    // no gem to a pack with fewer than 500 coins.
    test('a broken gem with too few coins sends the account for the coins before the talk', () => {
        const fixed = (...open: number[]) => [0, 1, 2, 3, 4, 5, 6, 7].reduce((word, i) => word | (open.includes(i) ? 0 : 1 << (i + 1)), 0b11111111 << 9);
        expect([lightGemGoal(fixed(3), 119), lightGemGoal(fixed(3, 7), 0), lightGemGoal(fixed(3), 500)]).toEqual([1_000, 1_500, null]);
        const text = readFileSync(new URL('../../../scripts/generated/quest-favour.ts', import.meta.url), 'utf8');
        const at = text.indexOf("talk('Gnormadium gem'");
        expect(text.slice(at - 200, at)).toContain('await gemCoins();');
    });

    test('the vane parts and the lamps follow their bits', () => {
        expect(vanePartsLeft(0).map(p => p.name)).toEqual(['ornament', 'directionals', 'pillar']);
        expect(vanePartsLeft(1 << 21).map(p => p.name)).toEqual(['ornament', 'pillar']);
        expect(vanePartsLeft(7 << 20)).toEqual([]);
        expect(lampsLeft(FAVOUR.backYanni, 0)).toBe(0);
        // The Runecraft loop stops below the level by the lamps to come: both before the end of the quest, none after the last lamp.
        expect([lampXpToCome(0, 0), lampXpToCome(FAVOUR.backYanni, 0), ...[0, 1, 2].map(used => lampXpToCome(FAVOUR_COMPLETE, used << 29))]).toEqual([500_000, 500_000, 500_000, 250_000, 0]);
        expect([0, 1, 2].map(used => lampsLeft(FAVOUR_COMPLETE, used << 29))).toEqual([2, 1, 0]);
        // Bit 31 of the varp makes the word negative.
        expect(lampsLeft(FAVOUR_COMPLETE, (1 << 31) | (1 << 29))).toBe(1);
    });

    // rantz.rs2: after Big Chompy Bird Hunting he first asks an account with no ogre bow to buy a new one.
    test('each talk with Rantz declines his bow and goes on', async () => {
        const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
        const script = read('scripts/generated/quest-favour.ts'), rantz = read('vendor/rs-sdk/server/content/scripts/quests/quest_chompybird/scripts/rantz.rs2');
        const page = /^if\(%chompybird >= \^chompybird_rantz_gave_player_bow[^]*?~p_choice2\("(.+?)", 1, "(.+?)", 2\)/m.exec(rantz)!.slice(1);
        expect(page[0]).toContain('buy the bow');
        const noBow = /^const NO_BOW = (.+);$/m.exec(script)?.[1] ?? 'undefined';
        const talks = [...script.matchAll(/NPC\.rantz, RANTZ, \[(.+?)\](?=[,)])/g)].map(m => new Function('NO_BOW', `return [${m[1]}]`)(new Function(`return ${noBow}`)()) as RegExp[]);
        expect(talks).toHaveLength(3);
        for (const options of talks) {
            const clicks: (string | undefined)[] = [];
            let tick = 0;
            await converseDialogue({
                tick: () => tick, stopped: () => false, guard: async () => {}, live: () => undefined, planGrace: () => false, log: () => {},
                dialog: () => ({ isOpen: true, isWaiting: false, options: page.map(text => ({ text, buttonType: 1 })) }),
                click: async option => { clicks.push(option?.text); return { success: true }; }, wait: async () => { tick++; }, fail: async why => { throw Error(why); },
            }, options, () => clicks.length > 0, 5);
            expect(clicks).toEqual([page[1]]);
        }
    });

    test('the script has a handler for every state, in rising order', () => {
        const text = readFileSync(new URL('../../../scripts/generated/quest-favour.ts', import.meta.url), 'utf8');
        const rows = [...text.matchAll(/^ {8}\[F\.(\w+)( - 1)?, '/gm)].map(m => FAVOUR[m[1] as keyof typeof FAVOUR] - (m[2] ? 1 : 0));
        expect(rows.length).toBeGreaterThan(35);
        expect(rows).toEqual([...rows].sort((a, b) => a - b));
        expect(rows.at(-1)).toBe(FAVOUR.backYanni);
        expect(Object.values(FAVOUR).filter(s => s < FAVOUR_COMPLETE).every(s => rows.some(last => s <= last))).toBe(true);
    });

    test('the router reads the stage that the server sent, not a local write', () => {
        const client = (sent: number, local: number) => ({ ingame: true, varServ: { 416: sent }, var: { 416: local } });
        expect(guildActorFacts(client(175, 0)).varps.onesmallfavour).toBe(175);
        expect(guildActorFacts(client(0, 175)).varps.onesmallfavour).toBeUndefined();
    });
});
