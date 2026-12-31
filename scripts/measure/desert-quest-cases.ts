// The Golem, The Feud and Between a Rock on a late Iron Man account: every skill but Slayer 99, with the pack, the worn kit and the bank of live Haggisnt.
// The full case starts far from the desert. The resume cases start with the quest items of that state in the pack; 'lost'
// stands beside the golem at its last question with nothing in the pack but runes and coins.
import { FEUD_ITEM, FEUD_MULTI_VARP, FEUD_VARP, feudWords } from '../../packages/workers/src/quest/feud';
import { GOLEM_VARP, golemWord } from '../../packages/workers/src/quest/golem';
import { DWARFROCK_VARP, ROCK, ROCK_ITEM, rockWord } from '../../packages/workers/src/quest/dwarfrock';
import type { BenchCase } from './bench-case-types';
import { ok } from './bench-case-helpers';
import { completeQuestVarps } from './skiller-bench-cases';

const OPEN_QUESTS = ['golem_quest', 'main_feud_var', 'onesmallfavour', 'demonstart', 'princequest', 'sheep', 'vampire', 'hetty', 'fenk_quest', 'cogquest', 'chompybird',
  'mcannon', 'fishingcompo', 'fluffs', 'hazeelcultquest', 'scorpcatcher', 'totemquest', 'druidspirit', 'tbwt_main', 'misc_quest', 'viking', 'horrorquest', 'hauntedmine'];
const one = (...ids: number[]) => ids.map(id => ({ id, count: 1 }));
export const LATE_IRONMAN = {
  skills: { ...Object.fromEntries(['Attack', 'Strength', 'Defence', 'Hitpoints', 'Prayer', 'Magic', 'Ranged', 'Cooking', 'Woodcutting', 'Fletching',
    'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Runecraft'].map(s => [s, 99])), Slayer: 90 },
  equipment: [{ id: 1169, count: 1, slot: 0 }, { id: 1725, count: 1, slot: 2 }, { id: 1231, count: 1, slot: 3 }, { id: 426, count: 1, slot: 4 },
    { id: 1540, count: 1, slot: 5 }, { id: 428, count: 1, slot: 7 }, { id: 776, count: 1, slot: 9 }, { id: 3105, count: 1, slot: 10 }],
  purse: [{ id: 995, count: 2154 }, { id: 556, count: 286 }, { id: 563, count: 24 }, { id: 554, count: 25 }, { id: 557, count: 31 }, { id: 555, count: 24 }],
  pack: one(4155, 772, 177, 1590, 3859, 329, 329, 329, 329, 329, 329),
  bank: [...one(233, 1265, 2347, 1755, 1843, 1848, 1511, 952, 590, 1923, 2351, 1329, 1387, 1383), { id: 1925, count: 6 }, { id: 229, count: 6 }, { id: 1823, count: 2 },
    { id: 1059, count: 3 }, { id: 1061, count: 3 }, { id: 946, count: 2 }, { id: 1931, count: 3 }, { id: 2349, count: 5 }, { id: 329, count: 6 }, { id: 560, count: 18 }],
  varps: () => completeQuestVarps(OPEN_QUESTS),
};
const lateCase = (key: string, script: string, scriptArgs: string[], [x, z, level]: readonly [number, number, number], varps: Record<number, number>, pack: { id: number; count: number }[], pass: (s: string) => boolean): BenchCase => ({
  key, script, scriptArgs, pass, preset: 'fresh_lumbridge', timeoutMs: 1_200_000, bankSeen: true,
  presetConfig: { position: { x, z, level }, skills: LATE_IRONMAN.skills, coins: 0, equipment: LATE_IRONMAN.equipment, varps: { ...LATE_IRONMAN.varps(), ...varps },
    inventory: [...LATE_IRONMAN.purse, ...pack], bank: LATE_IRONMAN.bank },
} as BenchCase);

const golemPass = (step: string) => (s: string) => ok(s) && new RegExp(`^GOLEM_START \\{"step":"${step}"`, 'm').test(s) && /^RESULT ok .*The Golem 10/m.test(s);
const GOLEM_CASES: BenchCase[] = [
  lateCase('extra:golem-full', 'scripts/aio-quester.ts', ['golem'], [2926, 3046, 0], {}, LATE_IRONMAN.pack, golemPass('offer')),
  // Beside the Varrock bank after the first visit to Uzer: Elissa is next.
  lateCase('extra:golem-resume-elissa', 'scripts/generated/quest-golem.ts', [], [3213, 3424, 0],
    { [GOLEM_VARP]: golemWord({ a: 2, b: 1, clay: 4, turned: [0, 0, 0, 0], temple: true, taken: false }) }, one(4619, 4623, 970, 1854, 1848), golemPass('elissa')),
  // In the temple with the statuette in its alcove and one of the four turned.
  lateCase('extra:golem-resume-turn', 'scripts/generated/quest-golem.ts', [], [2722, 4886, 0],
    { [GOLEM_VARP]: golemWord({ a: 4, b: 3, clay: 4, turned: [1, 0, 0, 1], temple: true, taken: true }) }, one(4619, 4623, 970), golemPass('turn')),
  lateCase('extra:golem-resume-lost', 'scripts/generated/quest-golem.ts', [], [3488, 3088, 0],
    { [GOLEM_VARP]: golemWord({ a: 7, b: 3, clay: 4, turned: [1, 1, 0, 2], temple: true, taken: true }) }, [], golemPass('implement')),
  // Beside the Varrock bank after a death that took the statuette and the key of the display case.
  lateCase('extra:golem-resume-statuette', 'scripts/generated/quest-golem.ts', [], [3213, 3424, 0],
    { [GOLEM_VARP]: golemWord({ a: 3, b: 3, clay: 4, turned: [0, 0, 0, 0], temple: true, taken: true }) }, [], golemPass('key')),
];

const feudPass = (step: string) => (s: string) => ok(s) && new RegExp(`^FEUD_START \\{"step":"${step}"`, 'm').test(s) && /^RESULT ok .*The Feud 28/m.test(s);
const feudVarps = (state: Parameters<typeof feudWords>[0]) => { const [main, multi] = feudWords(state); return { [FEUD_VARP]: main, [FEUD_MULTI_VARP]: multi }; };
const F = FEUD_ITEM;
/** The same case for an account that a fight left with half its hitpoints and no prayer point. */
const weakened = (c: BenchCase): BenchCase => ({ ...c, presetConfig: { ...c.presetConfig, current: { Hitpoints: 47, Prayer: 0 } } } as BenchCase);
const moneyless = (c: BenchCase): BenchCase => ({ ...c, presetConfig: { ...c.presetConfig, inventory: c.presetConfig!.inventory!.filter(i => i.id !== FEUD_ITEM.coins) } } as BenchCase);
const armedPass = (s: string) => /^RESULT ok .*The Feud 9 blackjack=true/m.test(s);
const FIGHTER_PACK = [{ id: FEUD_ITEM.coins, count: 2000 }, ...one(385, 385, 385, 385, 385)];
const THIEF_PACK = [{ id: FEUD_ITEM.coins, count: 1000 }, ...one(F.pass, F.beer, F.beer, F.beer, 1823, 1823, 1823, 385, 385, 385, 385, 385, 385)];
const FEUD_CASES: BenchCase[] = [
  // UNTIL=blackjack for an account with 99 Thieving and Hitpoints and no other level, with its kit in the pack: from Lumbridge, and
  // after the second pocket with the blackjack still in the pack.
  { key: 'extra:feud-until-blackjack', script: 'scripts/generated/quest-feud.ts', scriptArgs: ['UNTIL=blackjack'], preset: 'fresh_lumbridge', timeoutMs: 900_000, pass: armedPass,
    presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 }, inventory: FIGHTER_PACK } },
  // UNTIL=pockets for a thief of level 45 with 10 hitpoints, from the Duel Arena where its ring brings it.
  { key: 'extra:feud-until-pockets', script: 'scripts/generated/quest-feud.ts', scriptArgs: ['UNTIL=pockets'], preset: 'fresh_lumbridge', timeoutMs: 600_000,
    pass: (s: string) => /^RESULT ok .*The Feud 9 /m.test(s),
    presetConfig: { position: { x: 3315, z: 3235, level: 0 }, skills: { Thieving: 45, Hitpoints: 10 }, varps: { 173: 1 }, inventory: THIEF_PACK } },
  lateCase('extra:feud-until-blackjack-resume', 'scripts/generated/quest-feud.ts', ['UNTIL=blackjack'], [3336, 2952, 0], feudVarps({ stage: 9, asked: 3, paid: 3 }), one(F.oakBlackjack), armedPass),
  lateCase('extra:feud-full', 'scripts/aio-quester.ts', ['feud'], [2926, 3046, 0], {}, LATE_IRONMAN.pack, feudPass('start')),
  // By the camels with both receipts paid: the Operator, the pockets, the villa, the hag and the fights follow.
  lateCase('extra:feud-resume-join', 'scripts/generated/quest-feud.ts', [], [3343, 2966, 0], feudVarps({ stage: 5, asked: 3, paid: 3 }),
    [...one(F.beard, F.headpiece, F.bucket), { id: 329, count: 3 }], feudPass('join')),
  // In Lumbridge after a death that took the last receipt and the disguise: the bandits have their camel, the Menaphites not.
  lateCase('extra:feud-resume-receipt', 'scripts/generated/quest-feud.ts', [], [3222, 3218, 0], feudVarps({ stage: 4, asked: 3, paid: 1 }), [], feudPass('lost receipt')),
  // By the villa with the keys and no disguise: the way back to Ali Morrisane and a new pass come first.
  lateCase('extra:feud-resume-bare', 'scripts/generated/quest-feud.ts', [], [3366, 2968, 0], feudVarps({ stage: 13, asked: 3, paid: 3 }), one(F.keys, 329, 329, 329), feudPass('stake out')),
  // By the bar without one quest item, after the third pocket: the pack has only runes, coins and food.
  lateCase('extra:feud-resume-lost', 'scripts/generated/quest-feud.ts', [], [3357, 2960, 0], feudVarps({ stage: 17, asked: 3, paid: 3, doorOpen: true, traitorKnown: true, jewelsGiven: true }),
    one(329, 329, 329), feudPass('hag snake')),
  lateCase('extra:feud-resume-fight', 'scripts/generated/quest-feud.ts', [], [3336, 2952, 0], feudVarps({ stage: 24, asked: 3, paid: 3, doorOpen: true, traitorKnown: true, jewelsGiven: true }),
    one(329, 329, 329, 329, 329), feudPass('leader')),
  // The end of the cake stall beside the knights: no room for the goods of Ali Morrisane, and no runes in the pack.
  lateCase('extra:feud-full-pack', 'scripts/aio-quester.ts', ['feud'], [2662, 3303, 0], {}, one(772, 177, 1590, 3859, 946, 590, 1755, 233, ...Array<number>(19).fill(1891)), feudPass('start')),
  // After Roving Elves: beside the Ardougne landing with half the hitpoints, no prayer point and no food.
  weakened(lateCase('extra:feud-weak', 'scripts/aio-quester.ts', ['feud'], [2662, 3303, 0], {}, one(772, 177), feudPass('start'))),
  // No coin in the pack or the bank: the knights of Ardougne pay exactly the coins that the quest names.
  moneyless(lateCase('extra:feud-farmed', 'scripts/chain.ts', ['scripts/aio-skiller.ts thieving knights TARGET_COINS=600 TICKS=1101', 'scripts/aio-quester.ts feud'],
    [2662, 3303, 0], {}, LATE_IRONMAN.pack, s => /^RESULT ok chain rounds=1 ok=2 /m.test(s) && /coinsGained=600 /.test(s) && /^  \| RESULT ok The Feud 28 /m.test(s))),
  // Before the first fight as weak as that, and without food.
  weakened(lateCase('extra:feud-resume-weak', 'scripts/generated/quest-feud.ts', [], [3336, 2952, 0], feudVarps({ stage: 24, asked: 3, paid: 3, doorOpen: true, traitorKnown: true, jewelsGiven: true }), [], feudPass('leader'))),
];
// Between a Rock follows on Fishing Contest and Dwarf Cannon. 'pages' stands beside Rolad, 'told' beside Dondakan with one ore,
// 'parts' at Falador with the gold and the sheets so far, 'inside' beside Dondakan after a first flight, and 'lost' has the
// stage of 'parts' with none of its goods.
const rockPass = (step: string) => (s: string) => ok(s) && new RegExp(`^DWARFROCK_START \\{"step":"${step}"`, 'm').test(s) && /^RESULT ok .*Between a Rock 110 pickaxe=1/m.test(s);
const rockVarps = (stage: number, heard = false) => ({ ...completeQuestVarps(OPEN_QUESTS.filter(v => v !== 'fishingcompo' && v !== 'mcannon')), [DWARFROCK_VARP]: rockWord({ stage, heard }) });
const rockCase = (name: string, at: readonly [number, number, number], stage: number, heard: boolean, ids: number[], step: string) =>
  lateCase(`extra:dwarfrock-${name}`, 'scripts/generated/quest-dwarfrock.ts', [], at, rockVarps(stage, heard), one(...ids), rockPass(step));
const R = ROCK_ITEM, FISH = [329, 329, 329, 329, 329, 329];
const lawless = (c: BenchCase): BenchCase => ({ ...c, presetConfig: { ...c.presetConfig,
  inventory: c.presetConfig!.inventory!.filter(i => i.id !== 563).map(i => (i.id === 995 ? { ...i, count: 1_536 } : i)) } } as BenchCase);
const DWARFROCK_CASES: BenchCase[] = [
  lateCase('extra:dwarfrock-full', 'scripts/aio-quester.ts', ['dwarfrock'], [3185, 3436, 0], rockVarps(ROCK.notStarted), LATE_IRONMAN.pack, rockPass('offer')),
  rockCase('resume-pages', [3016, 3455, 0], ROCK.pages, false, [1265, R.page2, ...FISH], 'scorpion'),
  rockCase('resume-told', [2824, 10167, 0], ROCK.toldDondakan, false, [1271, R.mould, R.hammer, R.ore, ...FISH], 'cast ball'),
  rockCase('resume-parts', [2965, 3378, 0], ROCK.schematics, true, [1271, R.hammer, R.bar, R.bar, R.ore, R.part1, R.part2, R.book, ...FISH], 'tear'),
  rockCase('resume-inside', [2824, 10167, 0], ROCK.inside, true, [1271, R.helmet, ...FISH], 'inside'),
  // After another quest: far from Seers' Village with half the hitpoints, no prayer point and no food. Then the same beside Dondakan.
  weakened(lateCase('extra:dwarfrock-weak', 'scripts/aio-quester.ts', ['dwarfrock'], [2662, 3303, 0], rockVarps(ROCK.notStarted), one(772, 177), rockPass('offer'))),
  weakened(rockCase('resume-weak', [2824, 10167, 0], ROCK.inside, true, [1271, R.helmet], 'inside')),
  rockCase('resume-lost', [2965, 3378, 0], ROCK.schematics, true, [], 'part 1'),
  // No law rune: every way is on foot, and the ferry south is the only way off the bank of Dondakan.
  lawless(lateCase('extra:dwarfrock-no-laws', 'scripts/aio-quester.ts', ['dwarfrock'], [3185, 3436, 0], rockVarps(ROCK.notStarted), LATE_IRONMAN.pack, rockPass('offer'))),
  lawless(rockCase('resume-no-laws', [2824, 10167, 0], ROCK.toldDondakan, false, [1271, R.mould, R.hammer, R.ore, ...FISH], 'cast ball')),
];
export const DESERT_QUEST_CASES: BenchCase[] = [...GOLEM_CASES, ...FEUD_CASES, ...DWARFROCK_CASES];
