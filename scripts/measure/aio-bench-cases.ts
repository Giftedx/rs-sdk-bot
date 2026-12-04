// AIO bench coverage manifest: thin aggregator over domain case modules (pvp, quest/sweep, skiller/worker)
// plus specialist and progression suites. benchCoverage() lists any catalog coverage gaps.
import { aioCatalog } from '../aio';
import type { BenchCase } from './bench-case-types';
import { FISHING_BENCH_CASES } from './fishing-bench-cases';
import { OVERALL_PVP_CASES } from './overall-pvp-cases';
import { PROGRESSION_BENCH_CASES } from './progression-bench-cases';
import { ironmanStageCases } from './ironman-stage-cases';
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
import { SPECIALIST_AGILITY_CASES } from './specialist-agility-cases';
import { SPECIALIST_COMBAT_QUESTS_CASES } from './specialist-combat-quests-cases';
import { SPECIALIST_FAST_SKILLS_CASES, SPECIALIST_FAST_SKILLS_EXTERNAL_CASES } from './specialist-fast-skills-cases';
import { SPECIALIST_GATHERING_CASES, SPECIALIST_GATHERING_EXTERNAL_CASES } from './specialist-gathering-cases';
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
      ...SPECIALIST_RANGED_CASES,
      ...SPECIALIST_GATHERING_CASES,
      ...SPECIALIST_GATHERING_EXTERNAL_CASES,
      ...SPECIALIST_FAST_SKILLS_CASES,
      ...SPECIALIST_FAST_SKILLS_EXTERNAL_CASES,
      ...SPECIALIST_COMBAT_QUESTS_CASES,
      ...SUPPLY_BENCH_CASES,
      ...OVERALL_PVP_CASES,
      ...SPECIALIST_AGILITY_CASES,
      ...routeCases(),
      ...ironmanStageCases(),
    ];
    cachedEnvSig = sig;
  }
  return [...cachedCases];
}

export function benchCoverage() {
  const all = [...benchCases(), ...FISHING_BENCH_CASES], routes = aioRouteKeys(), have = new Set(all.filter(c => !c.known).map(c => c.key));
  const covered = routes.filter(k => have.has(k)), gaps = routes.filter(k => !have.has(k));
  const known = Object.fromEntries(all.filter(c => c.known).map(c => [c.key, c.known!]));
  const blocked = Object.fromEntries(Object.entries(BLOCKED_ROUTES).filter(([k]) => !have.has(k)));
  return { routes: routes.length, covered: covered.length, known, blocked, gaps: gaps.filter(k => !(k in blocked) && !(k in known)) };
}
