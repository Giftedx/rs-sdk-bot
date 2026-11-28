// AIO PvP ("PK Fighter"): unified Wilderness PvP, tribrid switching, hunting, roaming, kit staging, and escort suite.
// Usage:
//   bun scripts/aio-pvp.ts <account> <mode> [arg ...] [KEY=value ...]
import { createRequire } from 'node:module';
import {
    EDGEVILLE_BANK,
    HUNT_PRESETS,
    HUNT_SPOTS,
    isPvpMode,
    KIT_IDS,
    PVP_MODES,
    resolveHuntSpots,
    resolveMageArenaWorkflow,
    resolvePvpStep,
    TRIBRID_KIT,
    wildernessLevel,
    type Spot,
} from '../packages/workers/src/pvp/route-spec';

const require = createRequire(import.meta.url);
type MiningMod = typeof import('../packages/workers/src/gather/mining');
type PvpModesMod = typeof import('../packages/workers/src/pvp/modes');
let miningMod: MiningMod | undefined;
let pvpModesMod: PvpModesMod | undefined;
const getMining = () => (miningMod ??= require('../packages/workers/src/gather/mining') as MiningMod);
const getModes = () => (pvpModesMod ??= require('../packages/workers/src/pvp/modes') as PvpModesMod);

export {
    EDGEVILLE_BANK,
    HUNT_PRESETS,
    HUNT_SPOTS,
    isPvpMode,
    KIT_IDS,
    PVP_MODES,
    resolveHuntSpots,
    resolveMageArenaWorkflow,
    resolvePvpStep,
    TRIBRID_KIT,
    wildernessLevel,
    type Spot,
};
export type {
    DragonSpecComparison,
    FightOptions,
    FightResult,
    GodLoadoutSpec,
    GodName,
    Kit,
    ScoutIntel,
    SpecConfig,
    Style,
} from '../packages/workers/src/pvp/modes';

export const assessTribridReadiness: PvpModesMod['assessTribridReadiness'] = (...a) => getModes().assessTribridReadiness(...a);
export const assessGodSpellReadiness: PvpModesMod['assessGodSpellReadiness'] = (...a) => getModes().assessGodSpellReadiness(...a);
export const pvpCombatBracket: PvpModesMod['pvpCombatBracket'] = (...a) => getModes().pvpCombatBracket(...a);
export const wildernessAgilityEscapeGuard: PvpModesMod['wildernessAgilityEscapeGuard'] = (...a) => getModes().wildernessAgilityEscapeGuard(...a);
export const dispatchPvpCli: PvpModesMod['dispatchPvpCli'] = (...a) => getModes().dispatchPvpCli(...a);
export const runAioPvp: PvpModesMod['runAioPvp'] = (...a) => getModes().runAioPvp(...a);
export const escortInterceptDecision: MiningMod['escortInterceptDecision'] = (...a) => getMining().escortInterceptDecision(...a);
export const retreatOrTeleportPlan: MiningMod['retreatOrTeleportPlan'] = (...a) => getMining().retreatOrTeleportPlan(...a);
export const selectInboundRecovery: MiningMod['selectInboundRecovery'] = (...a) => getMining().selectInboundRecovery(...a);

if (import.meta.main) {
    const [account, mode, ...rest] = process.argv.slice(2);
    if (account === '--list') {
        console.log(JSON.stringify(PVP_MODES, null, 2));
        process.exit(0);
    }
    if (!account || !mode) {
        console.log('RESULT fail usage: bun scripts/aio-pvp.ts <account> <fight|spar|gang|hunt|roam|pilot|standby|stage-kit|escort-ore|microbot-pvp|special-swap|monitor> [args...]');
        process.exit(2);
    }
    if (process.argv.includes('squad')) {
        await import('../packages/workers/src/pvp/pk-squad-stall-boot');
    }
    const { dispatchPvpCli: runCli } = await import('../packages/workers/src/pvp/modes');
    process.exitCode = await runCli(account, mode, rest);
}
