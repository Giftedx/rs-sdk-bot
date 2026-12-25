// Bench cases for the Iron Man rows around Falador: the Lundail trip, Imp Catcher, the Smithing unlock, and The Knight's
// Sword with its nail trip (scripts/ironman-live-run/plan-stages.ts lundail-runes, imp-catcher, smith-15-unlock and
// knights-sword). Each save holds what live HaggisNew had where that row started.
import { STRICT_SWEEP_ENV } from '../ironman-live-run/plan-stages';
import { ok, stoppedAt } from './bench-case-helpers';
import type { BenchCase } from './bench-case-types';

type Stack = { id: number; count: number };
const items = (counts: Readonly<Record<number, number>>): Stack[] => Object.entries(counts).map(([id, count]) => ({ id: Number(id), count }));
const COINS = 995, LAW = 563, AIR = 556, WATER = 555, FIRE = 554, NATURE = 561, KNIFE = 946, BRONZE_AXE = 1351, BRONZE_PICKAXE = 1265, IRON_BAR = 2351;

const LEVELS = { Attack: 99, Strength: 83, Hitpoints: 44, Prayer: 47, Cooking: 30, Woodcutting: 26, Firemaking: 31, Thieving: 99, Mining: 51 };
/** The runes of one Falador Teleport: what the Lundail trip leaves in the pack for smith-unlock.ts. */
const TELEPORT = { [LAW]: 1, [AIR]: 3, [WATER]: 1 };
const CAKES = Array.from({ length: 4 }, (): Stack => ({ id: 1893, count: 1 }));

const IMP = 'scripts/aio-quester.ts sweep imp QUEST_SWEEP_NO_TOLL_BANK=1 QUEST_SWEEP_CARRY=946:1@2903/3148';
const UNLOCK = 'scripts/route/smith-unlock.ts';
const SQUIRE = `scripts/aio-quester.ts sweep squire ${STRICT_SWEEP_ENV.join(' ')}`;
const NAILS = 'scripts/route/steel-nails.ts 12 -- QUEST=dragon MITHRIL_AXE=1 ADAMANT_AXE=1';
const LUNDAIL = 'scripts/route/lundail-laws.ts 87 RUNES_HELD=554:43,555:21,556:203,557:10,564:4';
const LUNDAIL_FIRST = 'scripts/route/lundail-laws.ts 87 RUNES_HELD=554:99,555:21,556:203,557:10,564:4,561:14 PACK_KEEP=563:1,556:3,555:1';

/** A chain of step texts, each with its own login (scripts/chain.ts). */
const chain = (key: string, steps: readonly string[], presetConfig: BenchCase['presetConfig'], pass: (s: string) => boolean = () => true): BenchCase => ({
    key, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', scriptArgs: [...steps], timeoutMs: 1_500_000, bankSeen: true, presetConfig,
    pass: s => new RegExp(`^RESULT ok chain rounds=1 ok=${steps.length} failed=0$`, 'm').test(s) && pass(s),
});

/** scripts/route/smith-unlock.ts from the top of the Wizards' Tower, where Imp Catcher ends. */
function unlockCases(): BenchCase[] {
    const done = (s: string) => /^RESULT ok smith-unlock \{"smithing":1[5-9],.*"ironBars":[2-9]/m.test(s);
    const unlock = (name: string, settings: string, pack: Readonly<Record<number, number>>, bank: Readonly<Record<number, number>>, pass: (s: string) => boolean = () => true) =>
        chain(`extra:smith-15-tower${name}`, [`${UNLOCK}${settings}`], {
            position: { x: 3104, z: 3163, level: 2 }, skills: { ...LEVELS, Magic: 44 },
            inventory: [...items({ [COINS]: 20_694, 1478: 1, ...pack }), ...CAKES],
            bank: items({ [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, ...bank }),
        }, s => done(s) && pass(s));
    const teleports = (s: string) => /^SMITH_TELEPORT \{"ok":true/m.test(s);
    const both = ' UNLOCK_TELEPORT=1 UNLOCK_SUPERHEAT=1', casts = (s: string) => /^RESULT ok smith-unlock \{.*"casts":/m.test(s);
    const superheat = unlock('-superheat', both, TELEPORT, { [NATURE]: 14, [FIRE]: 99, [LAW]: 86, [AIR]: 200, [WATER]: 20 }, s => teleports(s) && casts(s));
    return [
        unlock('', '', {}, {}),
        unlock('-teleport', ' UNLOCK_TELEPORT=1', TELEPORT, {}, teleports),
        // Settings on and no runes: the walk and the furnace, as without the settings.
        unlock('-no-runes', both, {}, {}, s => !teleports(s) && !casts(s)),
        superheat,
        ...stoppedAt(superheat, [70, 140, 210], done),
    ];
}

/** The Knight's Sword from the Falador east bank, without a rune and with what the Lundail trip leaves in the bank. */
function squireCases(): BenchCase[] {
    const quest = (name: string, runes: Readonly<Record<number, number>>) => chain(`extra:squire-east-bank${name}`, [SQUIRE], {
        position: { x: 3013, z: 3355, level: 0 }, skills: { ...LEVELS, Cooking: 99, Magic: 44, Mining: 56, Smithing: 15 },
        bank: items({ [COINS]: 12_000, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, [IRON_BAR]: 2, ...runes }),
    }, s => /^MILESTONE 100 /m.test(s));
    return [quest('', {}), quest('-runes', { [LAW]: 86, [AIR]: 200, [WATER]: 20, [FIRE]: 43, 557: 10 })];
}

/** The rows in the order of live HaggisNew, and with the Lundail trip first. Both start at the Ardougne bank after the knights. */
function orderCases(): BenchCase[] {
    const start = {
        position: { x: 2615, z: 3332, level: 0 }, skills: LEVELS,
        bank: items({ [COINS]: 23_110, [BRONZE_PICKAXE]: 1, [KNIFE]: 1, [BRONZE_AXE]: 1, 1277: 1, [AIR]: 19, 558: 15, 559: 2, 1893: 4, 1470: 1, 1472: 1, 1474: 1, 1476: 1 }),
    };
    return [
        chain('extra:early-order-live', [IMP, UNLOCK, SQUIRE, NAILS], start),
        chain('extra:early-order-lundail-first', [LUNDAIL_FIRST, IMP, `${UNLOCK} UNLOCK_TELEPORT=1 UNLOCK_SUPERHEAT=1`, SQUIRE, `${NAILS} GUILD_COAL=1`], start),
        // The same trip where live HaggisNew took it: from the coast after Sea Slug.
        chain('extra:lundail-laws-after-slug', [LUNDAIL], {
            position: { x: 2715, z: 3301, level: 0 }, skills: { ...LEVELS, Defence: 40, Hitpoints: 75, Magic: 44 },
            inventory: items({ [COINS]: 884, [AIR]: 3 }), bank: items({ [COINS]: 20_859, [KNIFE]: 1, 1329: 1, [AIR]: 16, 1893: 4 }),
        }),
    ];
}

export const EARLY_ORDER_BENCH_CASES: readonly BenchCase[] = [...unlockCases(), ...squireCases(), ...orderCases()];
