// AIO bench coverage manifest: thin aggregator over domain case modules (pvp, quest/sweep, skiller/worker)
// plus specialist and progression suites. benchCoverage() lists any catalog coverage gaps.
import { nearestNames, Refusal } from '../../packages/core/src/known-name';
import { entryLines, typedPattern } from '../../packages/core/src/word-search';
import { aioCatalog } from '../aio';
import type { BenchCase } from './bench-case-types';
import { EARLY_ORDER_BENCH_CASES } from './early-order-bench-cases';
import { FISHING_BENCH_CASES } from './fishing-bench-cases';
import { PROGRESSION_BENCH_CASES } from './progression-bench-cases';
import { routeCases } from './route-cases';
import {
  BUILD_BRACKETS, BUILD_BRACKETS_2, BUILD_CASE_PAIRS, BUILD_PAIRS, BUILD_PAIRS_2, GANG_EDGE, GANG_STACK,
  GANKER_POST, LEAGUE, bait3Plus1Fixture, buildPvpCases, escortPass, killReceiptsMatch, kitFixture,
  sparFixture, teamBait3Plus1Pass,
} from './pvp-bench-cases';
import {
  RANGED_PACK, RIVAL_QUEST_TICKS, VIKING_BUILDS, buildQuestSweepCases, lostCityKeepsBuild, questCases,
  questKeepsBuild, questSlug, rivalTicks,
} from './quest-sweep-cases';
import { BENCH_JOB_FILES, buildSkillerAndWorkerCases, combatEndLeft } from './skiller-bench-cases';
import { AGILITY_PART_CASES, SPECIALIST_AGILITY_CASES } from './specialist-agility-cases';
import { SPECIALIST_COMBAT_QUESTS_CASES } from './specialist-combat-quests-cases';
import { SPECIALIST_FAST_SKILLS_CASES, SPECIALIST_FAST_SKILLS_EXTERNAL_CASES, STAGE_HOLDER_CASES } from './specialist-fast-skills-cases';
import { FIREMAKING_JOGRE_CASES, FLETCHING_TIMING_CASES, IRON_FIRE_CASES, IRON_CRAB_CASES, IRON_GEM_CASES, IRON_THIEF_CASES, IRON_WOOD_CASES, KNOCKOUT_CASES, SPECIALIST_GATHERING_CASES, SPECIALIST_GATHERING_EXTERNAL_CASES } from './specialist-gathering-cases';
import { SPECIALIST_RANGED_CASES } from './specialist-ranged-cases';
import { SUPPLY_BENCH_CASES } from './supply-bench-cases';

export type { BenchCase };
export {
  BENCH_JOB_FILES, BUILD_BRACKETS, BUILD_BRACKETS_2, BUILD_CASE_PAIRS, BUILD_PAIRS, BUILD_PAIRS_2,
  GANG_EDGE, GANG_STACK, GANKER_POST, LEAGUE, RANGED_PACK, RIVAL_QUEST_TICKS, VIKING_BUILDS,
  bait3Plus1Fixture, combatEndLeft, escortPass, killReceiptsMatch, kitFixture, lostCityKeepsBuild,
  questKeepsBuild, rivalTicks, sparFixture, teamBait3Plus1Pass,
};

const CASE_ENV_KEYS = [
  'IRONMAN_SESSION_CHAIN',
  'ARMY_PROFILE', 'ARMY_OPTS', 'OPEN_TOGETHER', 'VOLLEY', 'VOLLEY_TICKS', 'FREEZE_STAGGER', 'FREEZE_SHARE',
  'BURST_HOLD', 'OPEN_FREEZE', 'OPEN_RANGE', 'OPEN_TICKS', 'LEADER_SPEC', 'STUN_SHARE', 'LEADER_CAP',
  'TARGET_PROFILE', 'TARGET_OPTS', 'TARGET_SIGHT', 'TARGET_SIGHT_DELAY', 'ARMY_TRACE', 'FOLLOW_TARGET',
  'PACE', 'OPEN_ON_RUN', 'SPAR_NPC_NEAR', 'HUNTER_KIT', 'TARGET_STRONG', 'ARMY_AT', 'TARGET_KIT',
  'ARMY_SPEARS', 'ROAM_PROFILE', 'LOOT', 'LOOT_MIN', 'BANK_AT',
] as const;
const caseEnvSignature = () => CASE_ENV_KEYS.map(k => `${k}=${process.env[k] ?? ''}`).join('\0');

export function aioRouteKeys(): string[] {
  const c = aioCatalog().categories;
  return [
    ...c.skiller.routes.map(r => `skiller:${r.skill}:${r.method}`),
    ...c.fighter.profiles.map(r => `fighter:${r.target}`),
    ...c.boss.encounters.map(r => `boss:${r.boss}`),
    ...c.pvp.modes.map(r => `pvp:${r.mode}`),
    ...c.quester.modes.map(r => `quester:mode:${r.mode}`),
    ...c.quester.questScripts.map(questSlug).filter(s => !s.endsWith('-owned')).map(s => `quester:quest:${s}`),
    ...c.market.modes.map(r => `market:${r.mode}`),
    ...c.logistics.roles.map(r => `logistics:${r.role}`),
  ];
}

export const SMOKE_KEYS: readonly string[] = [
  'quester:quest:cook', 'quester:quest:imp', 'quester:quest:doric', 'quester:quest:gobdip', 'quester:quest:sheep',
  'quester:quest:hetty', 'quester:quest:rj', 'quester:quest:druid', 'quester:quest:blackknight', 'quester:quest:elemental',
  'quester:mode:sweep', 'logistics:walk-to', 'skiller:runecraft:air', 'extra:bank-job-cook-lobster', 'extra:bank-job-cut-dragonstone',
];

export const BLOCKED_ROUTES: Readonly<Record<string, string>> = {
  'skiller:woodcutting:loop': 'route woodcutting:loop (packages/workers/src/gather/woodcutting.ts) needs the lite runner, not the in-process client',
  'skiller:cooking:ge-cook': 'needs the Grand Exchange service',
  'skiller:firemaking:ge': 'needs the Grand Exchange service',
  'logistics:give-to-banker': 'needs scripts/aio-logistics.ts banker running for the banker account',
  'logistics:take-from-banker': 'needs scripts/aio-logistics.ts banker running for the banker account',
  'logistics:supply-holder': 'serves trades from a specialist and a courier that other processes drive',
  'logistics:gathering-supplier': 'serves trades from a specialist runner that another process drives; covered as companion in extra:specialist-<skill> gathering cases',
  'logistics:specialist-supplier': 'serves trades from a specialist runner that another process drives; covered as companion in extra:specialist-attack',
  'fighter:attack-specialist': 'needs scripts/aio-logistics.ts specialist-supplier running as a companion process; covered end-to-end in extra:specialist-attack',
  'fighter:specialist-maxed': 'needs a holder, five runners and two duel tanks; covered end to end by scripts/measure/rehearse-specialist-cli.ts HaggisMaxed',
  'quester:mode:hero-owned': 'needs an order file that names two owned accounts',
  'quester:mode:legends-owned': 'needs an order file that names the owned account',
  'logistics:loadout-import': 'offline setup conversion; the CLI and chain adapter are covered by unit tests without a game engine',
  'pvp:pilot': 'a live run by design',
  'logistics:banker': 'a standing service with no finite end',
  'logistics:food-chain': 'a standing controller for named accounts',
  'logistics:supply-chain': 'a controller for three named accounts on a fixed server address',
  'logistics:fleet-trade': 'needs fleet order files and a live server',
  'market:ge-buy-list': 'needs the Grand Exchange service and a seller account',
  'market:ge-trip': 'needs the Grand Exchange service and a counterparty',
  'market:ge-plan': 'needs Grand Exchange market data',
  'market:bank-seller': 'needs buyers on the Grand Exchange',
  'market:ge-sell': 'needs a buyer on the Grand Exchange',
  'market:shop-to-bid': 'needs an open bid on the Grand Exchange above the shop price; the practice server has no buyers',
  'market:ge-buy': 'needs a seller on the Grand Exchange, or two runs for the shop fallback',
};

let cachedEnvSig: string | undefined;
let cachedCases: BenchCase[] | undefined;

export function benchCases(): BenchCase[] {
  const sig = caseEnvSignature();
  if (sig !== cachedEnvSig || !cachedCases) {
    const sparEngine = { SIM_NPC_NEAR: process.env.SPAR_NPC_NEAR ?? '64' };
    cachedCases = [
      ...buildSkillerAndWorkerCases(),
      ...buildPvpCases(sparEngine),
      ...questCases(),
      ...buildQuestSweepCases(),
      ...PROGRESSION_BENCH_CASES,
      ...EARLY_ORDER_BENCH_CASES,
      ...SPECIALIST_RANGED_CASES,
      ...SPECIALIST_GATHERING_CASES,
      ...FLETCHING_TIMING_CASES,
      ...IRON_WOOD_CASES,
      ...IRON_GEM_CASES,
      ...IRON_FIRE_CASES,
      ...FIREMAKING_JOGRE_CASES,
      ...SPECIALIST_GATHERING_EXTERNAL_CASES,
      ...IRON_CRAB_CASES, ...IRON_THIEF_CASES,
      ...KNOCKOUT_CASES,
      ...SPECIALIST_FAST_SKILLS_CASES,
      ...SPECIALIST_FAST_SKILLS_EXTERNAL_CASES,
      ...STAGE_HOLDER_CASES,
      ...SPECIALIST_COMBAT_QUESTS_CASES,
      ...SUPPLY_BENCH_CASES,
      ...SPECIALIST_AGILITY_CASES,
      ...AGILITY_PART_CASES,
      ...routeCases(),
    ];
    cachedEnvSig = sig;
  }
  return [...cachedCases];
}

/** Every case that a bench pattern can name. */
export const allBenchCases = (): BenchCase[] => [...benchCases(), ...FISHING_BENCH_CASES];

type NamedCase = Pick<BenchCase, 'key' | 'script' | 'scriptArgs' | 'known'>;
/** Which cases a run takes: those with a key that `pattern` finds, of the smoke set alone with `smoke`. A case marked `known` cannot pass yet, so a run takes it only with `all`. */
export interface CaseChoice { pattern?: string; smoke?: boolean; all?: boolean }

/** The cases of a run. It refuses a choice of no case: such a run would pass and prove nothing. */
export function selectCases<T extends NamedCase>(cases: readonly T[], { pattern, smoke, all }: CaseChoice): T[] {
  const re = pattern ? typedPattern(pattern) : undefined, named = cases.filter(c => !re || re.test(c.key));
  const inSet = named.filter(c => !smoke || SMOKE_KEYS.includes(c.key)), run = inSet.filter(c => all || !c.known);
  if (run.length) return run;
  const near = nearestNames(pattern ?? '', cases.map(c => c.key)).slice(0, 5).join(', ') || 'none';
  throw new Refusal(
    !named.length ? `no case matches ${pattern}. The nearest: ${near}. \`bun run bench --list <word ...>\` finds a case`
      : !inSet.length ? `no case of the smoke set matches ${pattern}. Without --smoke it names ${named.length}: ${named.slice(0, 5).map(c => c.key).join(', ')}`
        : `${pattern} names no case that can pass yet. With --all it runs ${inSet.slice(0, 5).map(c => `${c.key} (${c.known})`).join('; ')}`);
}

/** The lines of `bun run bench --list [word ...]`: the key, the script and the arguments of each case. */
export function caseLines(cases: readonly NamedCase[], words: readonly string[], smoke = false): string[] {
  const entries = cases.filter(c => !smoke || SMOKE_KEYS.includes(c.key))
    .map(c => ({ name: c.key, more: [...c.known ? ['[cannot pass yet: --all runs it]'] : [], c.script, ...c.scriptArgs].join(' ') }));
  return entryLines('case', entries, words, "bun run bench '^<key>$'");
}

export function benchCoverage() {
  const all = allBenchCases(), routes = aioRouteKeys(), have = new Set(all.filter(c => !c.known).map(c => c.key));
  const covered = routes.filter(k => have.has(k)), gaps = routes.filter(k => !have.has(k));
  const known = Object.fromEntries(all.filter(c => c.known).map(c => [c.key, c.known!]));
  const blocked = Object.fromEntries(Object.entries(BLOCKED_ROUTES).filter(([k]) => !have.has(k)));
  return { routes: routes.length, covered: covered.length, known, blocked, gaps: gaps.filter(k => !(k in blocked) && !(k in known)) };
}
