// Bench cases for the Iron Man rows around Falador: the Lundail trip, Imp Catcher, the Smithing unlock, and The Knight's
// Sword with its nail trip (scripts/ironman-live-run/plan-stages.ts lundail-runes, imp-catcher, smith-15-unlock and
// knights-sword). Each save holds what live HaggisNew had where that row started.
import { STRICT_SWEEP_ENV } from '../ironman-live-run/plan-stages';
import { stoppedAt } from './bench-case-helpers';
import type { BenchCase } from './bench-case-types';

type Stack = { id: number; count: number };
const items = (counts: Readonly<Record<number, number>>): Stack[] => Object.entries(counts).map(([id, count]) => ({ id: Number(id), count }));
const COINS = 995, LAW = 563, AIR = 556, WATER = 555, FIRE = 554, NATURE = 561, KNIFE = 946, BUCKET = 1925, BRONZE_AXE = 1351, BRONZE_PICKAXE = 1265, IRON_BAR = 2351;

const LEVELS = { Attack: 99, Strength: 83, Hitpoints: 44, Prayer: 47, Cooking: 30, Woodcutting: 26, Firemaking: 31, Thieving: 99, Mining: 51 };
/** The runes of one Falador Teleport: what the Lundail trip leaves in the pack for smith-unlock.ts. */
const TELEPORT = { [LAW]: 1, [AIR]: 3, [WATER]: 1 };
const CAKES = Array.from({ length: 4 }, (): Stack => ({ id: 1893, count: 1 }));

const IMP = 'scripts/aio-quester.ts sweep imp QUEST_SWEEP_NO_TOLL_BANK=1 QUEST_SWEEP_CARRY=946:1@2903/3148';
const UNLOCK = 'scripts/route/smith-unlock.ts';
const SQUIRE = `scripts/aio-quester.ts sweep squire ${STRICT_SWEEP_ENV.join(' ')}`;
const NAILS = 'scripts/route/steel-nails.ts 12 -- QUEST=dragon MITHRIL_AXE=1 ADAMANT_AXE=1';
const LUNDAIL = 'scripts/route/lundail-laws.ts 86 RUNES_HELD=554:43,555:20,556:200,557:10,564:4';
const LUNDAIL_ALL = 'scripts/route/lundail-laws.ts 94 RUNES_HELD=554:101,555:28,556:219,557:10,564:4,561:14';
/** The runes of the unlock's teleport, and coins for the two boats of Imp Catcher (60) and for a bucket. */
const KEEP = 'PACK_KEEP=563:1,556:3,555:1,995:70';
const LUNDAIL_FIRST = `${LUNDAIL_ALL} ${KEEP}`;
/** Mining 69: the ores of the unlock and of the quest lift it to the 70 of the adamantite rock. */
const ZOO = `scripts/route/zoo-iron.ts 69 BANK_IRON=last ${KEEP}`;
/** The runes that The Knight's Sword casts (one Varrock and three Falador Teleports), and those of the casts on its sweep. */
const QUEST_RUNES = { [LAW]: 6, [AIR]: 18, [FIRE]: 2, [WATER]: 4 };
const UNLOCK_SUPERHEAT = `${UNLOCK} UNLOCK_TELEPORT=1 UNLOCK_SUPERHEAT=1 UNLOCK_BUCKET=1 PACK_KEEP=${Object.entries(QUEST_RUNES).map(([id, n]) => `${id}:${n}`).join(',')}`;

/** The rows before these: Cook's Assistant, Doric's Quest (his anvils), The Restless Ghost, Waterfall, Fight Arena, Tree Gnome Village. */
const QUESTS_DONE = { 29: 2, 31: 100, 107: 5, 65: 10, 17: 14, 111: 9 };

/** A line that a step printed: scripts/chain.ts puts a margin before it. */
const line = (s: string, text: RegExp) => new RegExp(`^(?:\\s*\\| )?${text.source}`, 'm').test(s);

/** A chain of step texts, each with its own login (scripts/chain.ts). */
const chain = (key: string, steps: readonly string[], presetConfig: BenchCase['presetConfig'], pass: (s: string) => boolean = () => true): BenchCase => ({
    key, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', scriptArgs: [...steps], timeoutMs: 1_500_000, bankSeen: true, presetConfig: { ...presetConfig!, varps: QUESTS_DONE },
    pass: s => new RegExp(`^RESULT ok chain rounds=1 ok=${steps.length} failed=0$`, 'm').test(s) && pass(s),
});

/** scripts/route/smith-unlock.ts from the top of the Wizards' Tower, where Imp Catcher ends. */
function unlockCases(): BenchCase[] {
    const done = (s: string) => line(s, /RESULT ok smith-unlock \{"smithing":1[5-9],.*"ironBars":[2-9]/);
    const unlock = (name: string, settings: string, pack: Readonly<Record<number, number>>, bank: Readonly<Record<number, number>>, pass: (s: string) => boolean = () => true) =>
        chain(`extra:smith-15-tower${name}`, [`${UNLOCK}${settings}`], {
            position: { x: 3104, z: 3163, level: 2 }, skills: { ...LEVELS, Magic: 44 },
            inventory: [...items({ [COINS]: 20_694, 1478: 1, ...pack }), ...CAKES],
            bank: items({ [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, ...bank }),
        }, s => done(s) && pass(s));
    const teleports = (s: string) => line(s, /SMITH_TELEPORT \{"ok":true/);
    const all = UNLOCK_SUPERHEAT.slice(UNLOCK.length), casts = (s: string) => line(s, /RESULT ok smith-unlock \{.*"casts":/);
    const superheat = unlock('-superheat', all, TELEPORT, { [NATURE]: 14, [FIRE]: 99, [LAW]: 86, [AIR]: 200, [WATER]: 20 }, s => teleports(s) && casts(s));
    return [
        unlock('', '', {}, {}),
        unlock('-teleport', ' UNLOCK_TELEPORT=1', TELEPORT, {}, teleports),
        // Settings on and no runes: the walk and the furnace, as without the settings.
        unlock('-no-runes', all, {}, {}, s => !teleports(s) && !casts(s)),
        superheat,
        ...stoppedAt(superheat, [70, 140, 210], done),
    ];
}

/**
 * The Knight's Sword from the Falador east bank: without a rune, with what the Lundail trip leaves in the bank (-runes), and
 * with the bucket and the pack that smith-unlock.ts leaves (-kit, UNLOCK_BUCKET=1 and PACK_KEEP).
 */
function squireCases(): BenchCase[] {
    const runes = { [LAW]: 86, [AIR]: 200, [WATER]: 20, [FIRE]: 43, 557: 10 };
    const quest = (name: string, bank: Readonly<Record<number, number>>, pack: Readonly<Record<number, number>> = {}) => chain(`extra:squire-east-bank${name}`, [SQUIRE], {
        position: { x: 3013, z: 3355, level: 0 }, skills: { ...LEVELS, Cooking: 99, Magic: 44, Mining: 56, Smithing: 15 }, inventory: items(pack),
        bank: items({ [COINS]: 12_000, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, [IRON_BAR]: 2, ...bank }),
    }, s => line(s, /MILESTONE 100 /));
    return [quest('', {}), quest('-runes', runes), quest('-kit', { ...runes, [BUCKET]: 1 }, QUEST_RUNES)];
}

const RAW_BEEF = 2132, RAW_RAT = 2134, RAW_BEAR = 2136, RAW_CHICKEN = 2138, GLOVES = 1059, CHEESE = 1985;
/** What the two quests after the nail trip use: three meats, the cheese and the gloves of Witch's House, food and coins. */
const NAILS_KEEP = `PACK_KEEP=${[RAW_BEEF, RAW_RAT, RAW_CHICKEN, CHEESE, GLOVES].map(id => `${id}:1`).join(',')},1893:4,${COINS}:60`;
const DRUID = 'scripts/aio-quester.ts sweep druid';
const BALL = `scripts/aio-quester.ts sweep ball ${STRICT_SWEEP_ENV.join(' ')}`;
/**
 * Druidic Ritual with the raw meats that The Knight's Sword takes on its way (QUEST_PASSING_STOPS=1, quest/passing-stops.ts
 * wydinStop and ratStop): the quest itself with the two stops, the ritual from the squire with three meats, from the door of
 * Witch's House with four, and from the place of the live row with none. The chains play the rows in the live order, with
 * the two quests before the nail trip, and with the nail trip first: it ends at Doric's anvil beside the bears, and
 * PACK_KEEP gives the pack its kit back.
 */
function ritualCases(): BenchCase[] {
    const levels = { ...LEVELS, Cooking: 99, Magic: 44, Mining: 56 };
    const bank = { [COINS]: 12_000, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, [LAW]: 86, [AIR]: 200, [WATER]: 20, [FIRE]: 43, 557: 10 };
    const done = (s: string) => line(s, /RESULT ok herbloreXp=6250 /);
    const ritual = (name: string, position: { x: number; z: number; level: number }, pack: Readonly<Record<number, number>>, pass: (s: string) => boolean = () => true) =>
        chain(`extra:ritual-${name}`, [DRUID], {
            position, skills: { ...levels, Smithing: 82 }, inventory: [...items({ [COINS]: 93, [LAW]: 1, [AIR]: 5, [FIRE]: 1, [BRONZE_PICKAXE]: 1, ...pack }), ...CAKES], bank: items({ ...bank, [BRONZE_PICKAXE]: 0 }).filter(i => i.count > 0),
        }, s => done(s) && pass(s));
    const SQUIRE_STOPS = `${SQUIRE} QUEST_PASSING_STOPS=1`;
    const kit = {
        position: { x: 3013, z: 3355, level: 0 }, skills: { ...levels, Smithing: 15 }, inventory: items({ ...QUEST_RUNES, [GLOVES]: 1 }),
        bank: items({ ...bank, [IRON_BAR]: 2, [BUCKET]: 1, 1893: 4 }),
    };
    const meats = (s: string) => line(s, /QUEST_PASSING_STOP \{"stop":"wydin","item":2132,"took":1,/) && line(s, /QUEST_PASSING_STOP \{"stop":"thurgo-rat","item":2134,"took":1,/);
    const stops = chain('extra:ritual-squire-stops', [SQUIRE_STOPS], kit, s => line(s, /MILESTONE 100 /) && meats(s));
    const door = { x: 2928, z: 3458, level: 0 }, squire = { x: 2977, z: 3343, level: 0 };
    return [
        ritual('door-four-meats', door, { [RAW_BEEF]: 1, [RAW_RAT]: 1, [RAW_BEAR]: 1, [RAW_CHICKEN]: 1 }),
        ritual('squire-three-meats', squire, { [RAW_BEEF]: 1, [RAW_RAT]: 1, [RAW_CHICKEN]: 1 }),
        // An empty shelf: the sweep kills the cow and the chicken too.
        ritual('squire-rat-only', squire, { [RAW_RAT]: 1 }),
        ritual('grand-tree-no-meats', { x: 2482, z: 3481, level: 1 }, {}),
        chain('extra:ritual-squire-no-stops', [SQUIRE], kit, s => line(s, /MILESTONE 100 /)),
        stops,
        ...stoppedAt(stops, [250, 400, 550], s => line(s, /MILESTONE 100 /)),
        chain('extra:ritual-order-after-squire', [SQUIRE_STOPS, DRUID, BALL, `${NAILS} GUILD_COAL=1`], kit, s => done(s) && meats(s)),
        chain('extra:ritual-order-after-nails', [SQUIRE_STOPS, `${NAILS} GUILD_COAL=1 ${NAILS_KEEP}`, DRUID, BALL], kit, s => done(s) && meats(s)),
        chain('extra:ritual-order-live', [SQUIRE, `${NAILS} GUILD_COAL=1`, BALL], kit),
    ];
}

/**
 * The rows in the order of live HaggisNew, with the Lundail trip first, and with the iron of the nail trip mined at the
 * zoo rocks after it. All start at the Ardougne bank after the knights.
 */
function orderCases(): BenchCase[] {
    const start = {
        position: { x: 2615, z: 3332, level: 0 }, skills: LEVELS,
        bank: items({ [COINS]: 23_110, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, 1277: 1, [AIR]: 19, 558: 15, 559: 2, 1893: 4, 1470: 1, 1472: 1, 1474: 1, 1476: 1 }),
    };
    const kept = (s: string) => line(s, /PACK_KEEP \[\{"id":563,"amount":1,"held":1\},\{"id":556,"amount":3,"held":3\},\{"id":555,"amount":1,"held":1\},\{"id":995,"amount":70,"held":70\}\]/);
    const lundail = chain('extra:lundail-pack-keep', [LUNDAIL_FIRST], start, kept);
    const zoo = chain('extra:zoo-iron-pack-keep', [ZOO], { ...start, bank: [...start.bank, ...items({ [LAW]: 94, [WATER]: 28, [FIRE]: 101, [NATURE]: 14 })] }, kept);
    return [
        lundail, ...stoppedAt(lundail, [75, 150, 225], kept),
        zoo, ...stoppedAt(zoo, [100, 200, 300, 400], kept),
        chain('extra:early-order-zoo-iron', [LUNDAIL_ALL, ZOO, IMP, UNLOCK_SUPERHEAT, SQUIRE, `${NAILS} GUILD_COAL=1`], start),
        chain('extra:early-order-live', [IMP, UNLOCK, SQUIRE, NAILS], start),
        chain('extra:early-order-lundail-first', [LUNDAIL_FIRST, IMP, UNLOCK_SUPERHEAT, SQUIRE, `${NAILS} GUILD_COAL=1`], start),
        // The same trip where live HaggisNew took it: from the coast after Sea Slug.
        chain('extra:lundail-laws-after-slug', [LUNDAIL], {
            position: { x: 2715, z: 3301, level: 0 }, skills: { ...LEVELS, Defence: 40, Hitpoints: 75, Magic: 44 },
            inventory: items({ [COINS]: 884, [AIR]: 3 }), bank: items({ [COINS]: 20_859, [KNIFE]: 1, 1329: 1, [AIR]: 16, 1893: 4 }),
        }),
    ];
}

export const EARLY_ORDER_BENCH_CASES: readonly BenchCase[] = [...unlockCases(), ...squireCases(), ...ritualCases(), ...orderCases()];
