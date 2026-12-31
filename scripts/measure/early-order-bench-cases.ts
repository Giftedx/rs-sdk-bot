// Bench cases for the Iron Man rows around Falador: the Lundail trip, Imp Catcher, the Smithing unlock, and The Knight's
// Sword with its nail trip (scripts/ironman-live-run/plan-stages.ts lundail-runes, imp-catcher, smith-15-unlock and
// knights-sword). Each save holds what live HaggisNew had where that row started.
import { STRICT_SWEEP_ENV } from '../ironman-live-run/plan-stages';
import { bothEntries, stoppedAt } from './bench-case-helpers';
import type { BenchCase } from './bench-case-types';

type Stack = { id: number; count: number };
const items = (counts: Readonly<Record<number, number>>): Stack[] => Object.entries(counts).map(([id, count]) => ({ id: Number(id), count }));
const COINS = 995, LAW = 563, AIR = 556, WATER = 555, FIRE = 554, NATURE = 561, KNIFE = 946, BUCKET = 1925, BRONZE_AXE = 1351, BRONZE_PICKAXE = 1265, IRON_BAR = 2351, IRON_ORE = 440;

const LEVELS = { Attack: 99, Strength: 83, Hitpoints: 44, Prayer: 47, Cooking: 30, Woodcutting: 26, Firemaking: 31, Thieving: 99, Mining: 51 };
/** The runes of one Falador Teleport: what the Lundail trip leaves in the pack for smith-unlock.ts. */
const TELEPORT = { [LAW]: 1, [AIR]: 3, [WATER]: 1 };
const CAKES = Array.from({ length: 4 }, (): Stack => ({ id: 1893, count: 1 }));

const IMP = 'scripts/aio-quester.ts sweep imp QUEST_SWEEP_NO_TOLL_BANK=1 QUEST_SWEEP_CARRY=946:1@2903/3148';
const UNLOCK = 'scripts/route/smith-unlock.ts';
const SQUIRE = `scripts/aio-quester.ts sweep squire ${STRICT_SWEEP_ENV.join(' ')}`;
const NAILS = 'scripts/route/steel-nails.ts 12 -- QUEST=dragon MITHRIL_AXE=1 ADAMANT_AXE=1';
const LUNDAIL = 'scripts/route/lundail-laws.ts 86 RUNES_HELD=554:43,555:20,556:200,557:10,564:4';
const SEASLUG = 'scripts/aio-quester.ts sweep seaslug';
/**
 * The Lundail trip with the runes of the rows after it: 8 laws, 21 natures and 86 fires for the casts of the unlock, the
 * quest and the nail trip. Air rune: the 200 of the shelf beside the 19 of the save. The pack keeps the runes of the
 * unlock's teleport, and coins for the two boats of Imp Catcher (60) and for a bucket.
 */
const LUNDAIL_FIRST = 'scripts/route/lundail-laws.ts 94 RUNES_HELD=554:129,555:30,556:219,557:10,564:4,561:21 PACK_KEEP=563:1,556:3,555:1,995:70';
/** The runes that The Knight's Sword casts, and a Falador Teleport from the castle to the east bank after it. */
const QUEST_RUNES = { [LAW]: 6, [AIR]: 18, [FIRE]: 2, [WATER]: 5 };
const UNLOCK_SUPERHEAT = `${UNLOCK} UNLOCK_TELEPORT=1 UNLOCK_SUPERHEAT=1 UNLOCK_BUCKET=1 PACK_KEEP=${Object.entries(QUEST_RUNES).map(([id, n]) => `${id}:${n}`).join(',')}`;

/** The rows before these: Cook's Assistant, Doric's Quest (his anvils), The Restless Ghost, Waterfall, Fight Arena, Tree Gnome Village. */
const QUESTS_DONE = { 29: 2, 31: 100, 107: 5, 65: 10, 17: 14, 111: 9 };

/** A line that a step printed: scripts/chain.ts puts a margin before it. */
const line = (s: string, text: RegExp) => new RegExp(`^(?:\\s*\\| )?${text.source}`, 'm').test(s);

/** A chain of step texts, each with its own login (scripts/chain.ts). */
const chain = (key: string, steps: readonly string[], presetConfig: BenchCase['presetConfig'], pass: (s: string) => boolean = () => true): BenchCase => ({
    key, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', scriptArgs: [...steps], timeoutMs: 1_500_000, bankSeen: true, presetConfig: { varps: QUESTS_DONE, ...presetConfig! },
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
        // Witch's House ends at the boy in Taverley. The knife from Musa Point is banked, and there is no log.
        chain('extra:smith-15-witch', [UNLOCK], {
            position: { x: 2956, z: 3508, level: 0 },
            skills: { ...LEVELS, Magic: 44, Woodcutting: 1, Firemaking: 1, Mining: 51, Hitpoints: 76 },
            varps: { ...QUESTS_DONE, 160: 2, 226: 7 },
            bank: items({ [COINS]: 22_297, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1 }),
        }, s => done(s) && line(s, /SMITH_LOG .*"logs":1/) && line(s, /QUEST_SWEEP_MINE .*"knife":true/)),
        unlock('', '', {}, {}),
        unlock('-teleport', ' UNLOCK_TELEPORT=1', TELEPORT, {}, teleports),
        // Settings on and no runes: the walk and the furnace, as without the settings.
        unlock('-no-runes', all, {}, {}, s => !teleports(s) && !casts(s)),
        superheat,
        // After the zoo iron row and Smithing 15: both ores are in the bank, so no walk to the mine closes it before the casts.
        chain('extra:smith-15-banked-ore', [`${UNLOCK}${all}`], {
            position: { x: 3104, z: 3163, level: 2 }, skills: { ...LEVELS, Magic: 44, Smithing: 15 },
            inventory: [...items({ [COINS]: 20_694, ...TELEPORT }), ...CAKES],
            bank: items({ [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, [NATURE]: 14, [FIRE]: 99, [LAW]: 86, [AIR]: 200, [WATER]: 20, [IRON_ORE]: 272 }),
        }, s => done(s) && casts(s) && !line(s, /SMITH_MINE/)),
        // Post-fish-3t-shilo state at the Lumbridge river with 0 laws in pack and Falador Teleport runes banked:
        // matched pair comparing walking to Falador east bank vs banking at Lumbridge Castle and teleporting.
        ...(['walk', 'superheat'] as const).map(mode => {
            const tele = mode === 'superheat';
            const settings = tele ? all : all.replace(' UNLOCK_TELEPORT=1', '');
            return chain(`extra:smith-15-river-${mode}`, [`${UNLOCK}${settings}`], {
                position: { x: 3240, z: 3243, level: 0 },
                skills: { ...LEVELS, Cooking: 99, Fishing: 99, Magic: 44 },
                inventory: [
                    ...items({ [COINS]: 3_746, 309: 1, 314: 38, [KNIFE]: 1, 1511: 1 }),
                    ...Array.from({ length: 22 }, (): Stack => ({ id: 329, count: 1 })),
                ],
                bank: items({ [BRONZE_PICKAXE]: 1, [NATURE]: 21, [FIRE]: 129, [LAW]: 93, [AIR]: 216, [WATER]: 30, [BUCKET]: 1 }),
            }, s => done(s) && casts(s) && (tele ? teleports(s) : !teleports(s)));
        }),
        ...stoppedAt(superheat, [70, 140, 210], s => done(s) && casts(s) && teleports(bothEntries(s))),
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
/** What the two quests after the nail trip use: four meats, the cheese and the gloves of Witch's House, food and coins. */
const NAILS_KEEP = `PACK_KEEP=${[RAW_BEEF, RAW_RAT, RAW_BEAR, RAW_CHICKEN, CHEESE, GLOVES].map(id => `${id}:1`).join(',')},1893:4,${COINS}:100`;
const NAILS_NEW = `${NAILS} GUILD_COAL=1 STEEL_SUPERHEAT=1`, SQUIRE_STOPS = `${SQUIRE} QUEST_PASSING_STOPS=1`;
const DRUID = 'scripts/aio-quester.ts sweep druid';
const BALL = `scripts/aio-quester.ts sweep ball ${STRICT_SWEEP_ENV.join(' ')}`;
/**
 * Druidic Ritual with the raw meats that earlier quests take on their way (QUEST_PASSING_STOPS=1, quest/passing-stops.ts
 * wydinStop, ratStop and bearStop): the two quests with their stops, the ritual from the squire with three meats, from the
 * door of Witch's House with four, and from the place of the live row with none. extra:ritual-bear plays Fight Arena and
 * Tree Gnome Village from the save of live HaggisNew. The two order chains play the rows in the live order, and with the
 * ritual between the nail trip and Witch's House: the trip ends at Doric's anvil, 56 tiles from Kaqemeex, and PACK_KEEP
 * gives the pack its kit back. Their bank holds the cheese that live HaggisNew had.
 */
function ritualCases(): BenchCase[] {
    const levels = { ...LEVELS, Cooking: 99, Magic: 44, Mining: 56 };
    const bank = { [COINS]: 12_000, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, 1511: 1, [BRONZE_AXE]: 1, [LAW]: 87, [AIR]: 203, [WATER]: 21, [FIRE]: 71, [NATURE]: 7, 557: 10 };
    const done = (s: string) => line(s, /RESULT ok herbloreXp=6250 /);
    const ritual = (name: string, position: { x: number; z: number; level: number }, pack: Readonly<Record<number, number>>, pass: (s: string) => boolean = () => true) =>
        chain(`extra:ritual-${name}`, [DRUID], {
            position, skills: { ...levels, Smithing: 82 }, inventory: [...items({ [COINS]: 93, [LAW]: 1, [AIR]: 5, [FIRE]: 1, [BRONZE_PICKAXE]: 1, ...pack }), ...CAKES], bank: items({ ...bank, [BRONZE_PICKAXE]: 0 }).filter(i => i.count > 0),
        }, s => done(s) && pass(s));
    const kit = {
        position: { x: 3013, z: 3355, level: 0 }, skills: { ...levels, Smithing: 15 }, inventory: items(QUEST_RUNES),
        bank: items({ ...bank, [IRON_BAR]: 2, [BUCKET]: 1, 1893: 4, [GLOVES]: 1 }),
    };
    const live = { ...kit, bank: [...kit.bank, ...items({ [CHEESE]: 1, [RAW_BEAR]: 1 })] };
    const meats = (s: string) => line(s, /QUEST_PASSING_STOP \{"stop":"wydin","item":2132,"took":1,/) && line(s, /QUEST_PASSING_STOP \{"stop":"thurgo-rat","item":2134,"took":1,/);
    const stops = chain('extra:ritual-squire-stops', [SQUIRE_STOPS], kit, s => line(s, /MILESTONE 100 /) && meats(s));
    const door = { x: 2928, z: 3458, level: 0 }, squire = { x: 2977, z: 3343, level: 0 };
    const ARENA = `scripts/aio-quester.ts sweep arena ${STRICT_SWEEP_ENV.join(' ')}`, TREE = `scripts/aio-quester.ts sweep tree ${STRICT_SWEEP_ENV.join(' ')}`;
    // Bolren's first talk is behind the run (111: 1). The three logs leave three for the spawns, which hold no more at once.
    const waterfall = {
        position: { x: 2527, z: 3413, level: 0 }, varps: { 29: 2, 31: 100, 107: 5, 65: 10, 111: 1 },
        skills: { Attack: 83, Strength: 83, Hitpoints: 10, Prayer: 47, Cooking: 30, Woodcutting: 26, Firemaking: 31, Mining: 51 },
        equipment: [{ id: 1277, count: 1, slot: 3 }],
        inventory: [
            ...items({ [COINS]: 122, 292: 1, 293: 1, 294: 1, 296: 1, 299: 40, 552: 1, 841: 1, 882: 25, 954: 1, 1171: 1, 2309: 1, [AIR]: 19, 558: 15, 559: 2, [KNIFE]: 1, [BRONZE_PICKAXE]: 1 }),
            ...[1601, 1601, 2357, 2357, 1511, 1511, 1511].map(id => ({ id, count: 1 })),
        ],
        bank: items({ 303: 1, 590: 1, 1205: 1, [BRONZE_AXE]: 1, 1982: 1, [CHEESE]: 1 }),
    };
    const witchaven = {
        position: { x: 2716, z: 3302, level: 0 },
        varps: { 29: 2, 31: 100, 65: 10, 107: 5, 111: 9 },
        skills: { Attack: 99, Strength: 83, Hitpoints: 34, Prayer: 47, Firemaking: 31, Thieving: 99, Mining: 51, Woodcutting: 26, Cooking: 30 },
        equipment: [{ id: 74, count: 1, slot: 0 }, { id: 552, count: 1, slot: 2 }, { id: 1277, count: 1, slot: 3 }, { id: 75, count: 1, slot: 4 }],
        inventory: items({ [COINS]: 20_227, [AIR]: 19, 1941: 1 }),
        bank: items({ [COINS]: 2_372, [KNIFE]: 1, [BRONZE_AXE]: 1 }),
    };
    const bear = chain('extra:ritual-bear-stop', [`${ARENA} QUEST_PASSING_STOPS=1`, TREE], waterfall, s => line(s, /QUEST_PASSING_STOP \{"stop":"gnome-bear","item":2136,"took":1,/));
    const four = ritual('door-four-meats', door, { [RAW_BEEF]: 1, [RAW_RAT]: 1, [RAW_BEAR]: 1, [RAW_CHICKEN]: 1 });
    return [
        chain('extra:ritual-seaslug-bear-plain', [SEASLUG, LUNDAIL_FIRST], witchaven),
        chain('extra:ritual-seaslug-bear-stop', [`${SEASLUG} QUEST_PASSING_STOPS=1`, LUNDAIL_FIRST], witchaven, s =>
            line(s, /QUEST_PASSING_STOP \{"stop":"witchaven-bear","item":2136,"took":1,/)
            && line(s, /DEPOSIT_RECEIPT \{.*"itemId":2136,/)
            && line(s, /RESULT ok lundail-laws /)),
        chain('extra:ritual-bear-none', [ARENA, TREE], waterfall),
        bear,
        // Fight Arena alone, stopped on the way to the bear and in its fight. The quest is complete there, so a live row goes
        // on without the meat, and the ritual kills the bear.
        ...stoppedAt(bear, [800, 830], s => line(bothEntries(s), /MILESTONE complete /)),
        // At 150 the four meats are dipped. The second entry hunts no raw one.
        four, ...stoppedAt(four, [50, 100, 150], s => done(s) && !line(s, /QUEST_SWEEP_GATHER_PLAN /)),
        ritual('squire-three-meats', squire, { [RAW_BEEF]: 1, [RAW_RAT]: 1, [RAW_CHICKEN]: 1 }),
        // An empty shelf: the sweep kills the cow and the chicken too.
        ritual('squire-rat-only', squire, { [RAW_RAT]: 1 }),
        ritual('grand-tree-no-meats', { x: 2482, z: 3481, level: 1 }, {}),
        chain('extra:ritual-squire-no-stops', [SQUIRE], kit, s => line(s, /MILESTONE 100 /)),
        stops,
        ...stoppedAt(stops, [250, 400, 550], s => line(s, /MILESTONE 100 /) && meats(bothEntries(s))),
        chain('extra:ritual-order-after-nails', [SQUIRE_STOPS, `${NAILS_NEW} ${NAILS_KEEP}`, DRUID, BALL], live, s => done(s) && meats(s)),
        chain('extra:ritual-order-live', [SQUIRE, NAILS_NEW, BALL], live),
        // Post-knights-sword HardRockCafe state at Doric's anvil with all 4 raw meats, cheese, gloves, bronze wire, and 4 salmon
        // on hand (19 slots, 9 free): both Druidic Ritual and Witch's House skip Falador West Bank completely.
        chain('extra:ritual-kit-on-hand', [DRUID, BALL], {
            position: { x: 2951, z: 3451, level: 0 },
            varps: { 17: 14, 29: 2, 31: 100, 65: 10, 107: 5, 111: 9, 122: 7, 160: 2, 172: 1 },
            skills: {
                Attack: 99, Strength: 83, Hitpoints: 45, Defence: 1, Prayer: 47, Magic: 58,
                Smithing: 83, Mining: 70, Fishing: 99, Cooking: 99, Thieving: 99,
            },
            inventory: [
                ...items({ 1539: 12, 1357: 1, 1265: 1, 2347: 1, [RAW_BEEF]: 1, [RAW_RAT]: 1, [RAW_BEAR]: 1, [RAW_CHICKEN]: 1, [CHEESE]: 1, [GLOVES]: 1, [COINS]: 100 }),
                ...Array.from({ length: 4 }, (): Stack => ({ id: 1794, count: 1 })),
                ...Array.from({ length: 4 }, (): Stack => ({ id: 329, count: 1 })),
            ],
            bank: items({ 329: 29, 333: 11, [LAW]: 87, [AIR]: 198, [WATER]: 25, [FIRE]: 44, 557: 12, [KNIFE]: 1, 1511: 1, [COINS]: 3690 }),
        }, s => done(s)
            && line(s, /RESULT ok qp=4 /)
            && line(s, /QUEST_SWEEP_BANK_SKIP /)
            && !line(s, /QUEST_SWEEP_BANK /)
            && !line(s, /QUEST_SWEEP_BANK_WORK /)
            && line(s, /MILESTONE quest-sweep druid staged at \{.*"ticks":([1-5]?\d)\}/)
            && line(s, /QUEST_PASSING_SHOP \{"shop":"Jatix",.*"bought":\[229,233\]/)),
    ];
}

/**
 * The rows from the Ardougne bank after the knights: in the order of live HaggisNew, with the Lundail trip first, and with
 * Druidic Ritual between the nail trip and Witch's House too. The bank holds the gloves and the cheese of Witch's House,
 * and the bear meat of the stop after Fight Arena.
 */
function orderCases(): BenchCase[] {
    const start = {
        position: { x: 2615, z: 3332, level: 0 }, skills: LEVELS,
        bank: items({ [COINS]: 23_110, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, 1277: 1, [AIR]: 19, 558: 15, 559: 2, 1893: 4, [GLOVES]: 1, [CHEESE]: 1, [RAW_BEAR]: 1, 1470: 1, 1472: 1, 1474: 1, 1476: 1 }),
    };
    const kept = (s: string) => line(s, /PACK_KEEP \[\{"id":563,"amount":1,"held":1\},\{"id":556,"amount":3,"held":3\},\{"id":555,"amount":1,"held":1\},\{"id":995,"amount":70,"held":70\}\]/);
    const lundail = chain('extra:lundail-pack-keep', [LUNDAIL_FIRST], start, kept);
    return [
        lundail, ...stoppedAt(lundail, [75, 150, 225], kept),
        chain('extra:early-order-live', [IMP, UNLOCK, SQUIRE, NAILS, BALL], start),
        chain('extra:early-order-lundail-first', [LUNDAIL_FIRST, IMP, UNLOCK_SUPERHEAT, SQUIRE, NAILS_NEW, BALL], start),
        chain('extra:early-order-all', [LUNDAIL_FIRST, IMP, UNLOCK_SUPERHEAT, SQUIRE_STOPS, `${NAILS_NEW} ${NAILS_KEEP}`, DRUID, BALL], start),
        // The first trip leaves 95 laws on the shelf, as live HaggisBTW found it. The second one has the coins of `start` and
        // pays up to 240 for a law: it can lack laws, but not the natures and fires of the Superheat casts.
        chain('extra:early-order-dear-laws', ['scripts/route/lundail-laws.ts 155 RUNES_HELD=556:19', LUNDAIL_FIRST.replace(' 94 ', ' 249 '), IMP, UNLOCK_SUPERHEAT, SQUIRE, NAILS_NEW], {
            ...start, bank: start.bank.map(s => s.id === COINS ? { ...s, count: s.count + 20_522 } : s),
        }, s => line(s, /LUNDAIL_LAWS \{"want":249,.*\{"id":561,"want":21,"bought":21,"short":0,"banked":21\}/) && line(s, /RESULT ok smith-unlock \{.*"casts":14,/)),
        // The same trip where live HaggisNew took it: from the coast after Sea Slug.
        chain('extra:lundail-laws-after-slug', [LUNDAIL], {
            position: { x: 2715, z: 3301, level: 0 }, skills: { ...LEVELS, Defence: 40, Hitpoints: 75, Magic: 44 },
            inventory: items({ [COINS]: 884, [AIR]: 3 }), bank: items({ [COINS]: 20_859, [KNIFE]: 1, 1329: 1, [AIR]: 16, 1893: 4 }),
        }),
    ];
}

/** A new Iron Man account that plays for one skill board only: 25 coins, no level and no quest. */
function soloCases(): BenchCase[] {
    const start = { position: { x: 3222, z: 3218, level: 0 }, varps: {}, bank: items({ [COINS]: 25 }),
        // What the server gives a new account.
        inventory: items({ 1351: 1, 590: 1, 303: 1, 315: 1, 1925: 1, 1931: 1, 2309: 1, 1265: 1, 1205: 1, 1277: 1, 1171: 1, 841: 1, 882: 25, 556: 25, 558: 15, 555: 6, 557: 4, 559: 2 }) };
    const men = (picks: number) => `scripts/aio-skiller.ts thieving pickpocket-at-site man ${picks} ${picks * 5} ${300 + picks * 90} MEMBERS=1 WALK=1 HP_FLOOR=3 EAT_AT=3 REST=1`;
    const sweep = (quest: string) => `scripts/aio-quester.ts sweep ${quest} ${STRICT_SWEEP_ENV.join(' ')}`;
    const wood = (rest: string) => `scripts/aio-skiller.ts woodcutting fresh45 WC_BURY=0 ${rest}`;
    // The plan route after the Fight Arena: Restless Ghost, Doric's Quest and Waterfall are done.
    const afterArena = { position: { x: 2566, z: 3198, level: 0 }, varps: {}, skills: { Attack: 93, Strength: 84, Hitpoints: 24, Prayer: 48, Mining: 51, Thieving: 57 },
        bank: items({ [COINS]: 1200 }), inventory: items({ 1277: 1, 1171: 1, 1265: 1, 556: 19, 558: 15 }) };
    const shop = (item: string, n: number, coins: number, at: string) => `scripts/aio-market.ts ITEMS=^${item}$ STOCK_TARGET=${n} STOP_AT_TARGET=1 MAX_ITEMS=${n} MAX_SPEND=${coins} FLOAT=${coins + 100} COIN_RESERVE=0 BANK_PACK=1 BANK_AT=0 NO_BUY_TICKS=40 -- shop-buy ${at} 3000`;
    const shafts = wood('TARGET=1 WC_SITE=lumbridge WC_TREE=tree WC_FLETCH=shafts FLETCH_TARGET=40 CAP=5000');
    const bows = (site: string) => wood(`TARGET=1 WC_SITE=${site} WC_TREE=willow WC_FLETCH=longbow FLETCH_TARGET=99 CAP=14000`);
    const burn = wood('TARGET=99 WC_SITE=draynor WC_BURN_TARGET=99 CAP=14000');
    return [
        // Attack 99 before the Fight Arena reward (304,375 XP) is 694,083 XP: Khazard and his guards give the last of it.
        ...([['tree', 'arena'], ['arena', 'tree']] as const).map(([one, two]) => chain(`extra:solo-attack-${one}`, ['scripts/generated/quest-priest.ts',
            sweep('doric'), sweep('waterfall'),
            `${sweep(one)}${one === 'arena' ? ' ARENA_ATTACK_XP=389708' : ''}`, `${sweep(two)}${two === 'arena' ? ' ARENA_ATTACK_XP=694083' : ''}`], start)),
        // Magic with no quest: Thieving from level 1, two rounds of Curse, then High Alchemy on the natures of the Magic Guild.
        chain('extra:solo-magic-thief', ['scripts/generated/thieving60.ts TARGET=55 CAP=3000 CLEAN_FOOD=1',
            'scripts/route/stall-cakes.ts 20 BANK_PACK=1',
            'scripts/aio-skiller.ts thieving knights -- TARGET_COINS=75000 TICKS=9000',
            shop('Body.rune', 220, 3500, 'betty'), shop('Water.rune', 480, 8500, 'betty'), shop('Earth.rune', 560, 12000, 'betty'),
            'scripts/aio-skiller.ts magic splash 66 4000', 'scripts/aio-skiller.ts magic splash 66 4000',
            shop('Staff.of.fire', 1, 2000, 'magic_guild'), shop('Nature.rune', 555, 46000, 'magic_guild'), shop('Air.rune', 560, 9500, 'magic_guild'),
            'scripts/aio-skiller.ts magic alch-train 99 6000 ALCH_ITEM=airrune'], start),
        // Magic: coins from the knights, Curse to the door of the Magic Guild, then High Alchemy on its natures.
        chain('extra:solo-magic', ['scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=loop STRICT_IMP_CAMP=2625,3217 STRICT_IMP_ATTACK=93 STRICT_IMP_EXIT=bank',
            'scripts/aio-skiller.ts thieving knights -- TARGET_COINS=62000 TICKS=9000', `${sweep('imp')} QUEST_SWEEP_CARRY=946:1@2903/3148`,
            shop('Body.rune', 180, 2500, 'betty'), shop('Water.rune', 360, 6000, 'betty'), shop('Earth.rune', 540, 11000, 'betty'),
            'scripts/aio-skiller.ts magic splash 66 4000',
            shop('Staff.of.fire', 1, 2000, 'magic_guild'), shop('Nature.rune', 555, 46000, 'magic_guild'), shop('Air.rune', 560, 9500, 'magic_guild'),
            'scripts/aio-skiller.ts magic alch-train 99 6000 ALCH_ITEM=airrune'], afterArena),
        // Prayer: three trips of nine dragon bones between the Canifis bank and the Ectofuntus.
        chain('extra:solo-prayer-ecto', Array.from({ length: 3 }, () => 'scripts/route/ectofuntus.ts 99 PENDING_XP=0'),
            { position: { x: 3509, z: 3480, level: 0 }, varps: { 302: 61, 307: 5, 339: 85 }, skills: { Attack: 93, Strength: 84, Hitpoints: 60, Prayer: 80, Agility: 30 },
                bank: items({ [COINS]: 2000, 536: 27, 552: 1, 1931: 6, 1925: 9 }), inventory: items({ 1333: 1 }) }),
        // Six dragon bones at the camp behind the dusty gate, with the levels of the quests before it.
        ...([['shield', { 1540: 1 }, 8], ['bare', {}, 20]] as const).map(([name, worn, food]) => chain(`extra:solo-dragon-bones-${name}`, ['scripts/route/dragon-bones.ts 6 CAP=2500'],
            { position: { x: 2901, z: 9800, level: 0 }, skills: { Attack: 93, Strength: 84, Hitpoints: 40, Prayer: 60 },
                equipment: [{ id: 1329, count: 1, slot: 3 }, ...(Object.keys(worn).length ? [{ id: 1540, count: 1, slot: 5 }] : [])],
                inventory: [{ id: 1590, count: 1 }, ...Array.from({ length: food }, () => ({ id: 379, count: 1 }))], bank: items({ [COINS]: 2000 }) })),
        // Prayer: Holy Grail pays 275,000 XP, and the bones that respawn in the Wilderness bone yard pay the rest.
        chain('extra:solo-prayer-yard', [men(6), 'scripts/generated/quest-priest.ts', 'scripts/route/sell-goods.ts betty', 'scripts/route/stall-cakes.ts 20 BANK_PACK=1 KEEP_BREAD=1', sweep('waterfall'), 'scripts/route/sell-goods.ts aemad', sweep('merlin'), sweep('grail'), 'scripts/route/bone-yard.ts 99 CAP=26000 YARD_DEFENCE=40 FOOD_PACK=26 MAX_TRIPS=15 YARD_DEATHS=1'], start),
        // The yard alone, 3,000 ticks, with the levels after those quests: Agility 1, so the run energy ends.
        chain('extra:solo-prayer-yard-young', ['scripts/route/bone-yard.ts 99 CAP=5000 YARD_DEFENCE=30 FOOD_PACK=26'],
            { position: { x: 3253, z: 3420, level: 0 }, skills: { Attack: 83, Strength: 83, Hitpoints: 30, Prayer: 81 }, bank: items({ [COINS]: 3000, 329: 200 }), inventory: items({ 1329: 1 }) }),
        chain('extra:solo-fletching', [shafts, bows('draynor')], start),
        chain('extra:solo-fletching-lumbridge', [shafts, bows('lumbridge')], start),
        chain('extra:solo-fletching-waterfall', ['scripts/generated/quest-priest.ts', sweep('waterfall'), shafts, bows('draynor')], start),
        chain('extra:solo-firemaking', ['scripts/route/fm-unlock.ts 30', burn], start),
        chain('extra:solo-firemaking-waterfall', ['scripts/generated/quest-priest.ts', sweep('waterfall'), 'scripts/route/fm-unlock.ts 30', burn], start),
        // Druidic Ritual gives Herblore 3 and level 15. The purse wall opens at its stage of Jungle Potion.
        chain('extra:solo-herblore', [men(20), sweep('druid'), sweep('junglepotion'), 'scripts/route/herb-purse.ts 99 CAP=20000 EXIT=walk'], start),
        chain('extra:solo-herblore-quests', [men(20), sweep('druid'), sweep('junglepotion'), 'scripts/route/herb-purse.ts 25 CAP=2000 EXIT=walk'], start),
    ];
}

export const EARLY_ORDER_BENCH_CASES: readonly BenchCase[] = [...unlockCases(), ...squireCases(), ...ritualCases(), ...orderCases(), ...soloCases()];
