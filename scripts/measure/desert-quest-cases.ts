// The Golem on a late Iron Man account: every skill but Slayer 99, with the pack, the worn kit and the bank of live Haggisnt.
// The full case starts far from the desert. The resume cases start with the quest items of that state in the pack; 'lost'
// stands beside the golem at its last question with nothing in the pack but runes and coins.
import { GOLEM_VARP, golemWord } from '../../packages/workers/src/quest/golem';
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
    { [GOLEM_VARP]: golemWord({ a: 2, b: 1, clay: 4, turned: [0, 0, 0, 0], temple: true }) }, one(4619, 4623, 970, 1854, 1848), golemPass('elissa')),
  // In the temple with the statuette in its alcove and one of the four turned.
  lateCase('extra:golem-resume-turn', 'scripts/generated/quest-golem.ts', [], [2722, 4886, 0],
    { [GOLEM_VARP]: golemWord({ a: 4, b: 3, clay: 4, turned: [1, 0, 0, 1], temple: true }) }, one(4619, 4623, 970), golemPass('turn')),
  lateCase('extra:golem-resume-lost', 'scripts/generated/quest-golem.ts', [], [3488, 3088, 0],
    { [GOLEM_VARP]: golemWord({ a: 7, b: 3, clay: 4, turned: [1, 1, 0, 2], temple: true }) }, [], golemPass('implement')),
];
export const DESERT_QUEST_CASES: BenchCase[] = [...GOLEM_CASES];
