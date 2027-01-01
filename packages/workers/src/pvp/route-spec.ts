// Zero-SDK PvP mode registry and step resolver for control-plane dispatch and CLI routing.
import type { Step } from '../../../core/src/chain-step';
import type { GodName } from '../../../core/src/pk-kits/god-specs';
import { resolveRouteStep } from '../../../core/src/route-step';
import { PVP_MODES_LIST, type Kit, type PvpMode, type PvpModeSpec } from './types';

export const EDGEVILLE_BANK = { x: 3092, z: 3496 };
// Wilderness levels 3-7 north of Edgeville, inside single-way combat (multiway.csv: east Wilderness starts at x 3136).
export type Spot = { x: number; z: number; dwell?: number };
export const HUNT_SPOTS: readonly Spot[] = [{ x: 3094, z: 3540 }, { x: 3100, z: 3556 }, { x: 3094, z: 3562 }];
// Named rev 289 Wilderness patrol routes selectable via HUNT_SPOT=<name>.
export const HUNT_PRESETS: Readonly<Record<string, readonly Spot[]>> = {
    edgeville: HUNT_SPOTS,
    'varrock-multi': [{ x: 3240, z: 3540 }, { x: 3255, z: 3565 }, { x: 3235, z: 3585 }],
    'chaos-temple': [{ x: 3236, z: 3630 }, { x: 3242, z: 3640 }, { x: 3228, z: 3635 }],
    'dark-warriors': [{ x: 3028, z: 3630 }, { x: 3036, z: 3638 }, { x: 3022, z: 3638 }],
    'bone-yard': [{ x: 3230, z: 3740 }, { x: 3248, z: 3752 }, { x: 3236, z: 3762 }],
    'green-dragons': [{ x: 3092, z: 3810 }, { x: 3107, z: 3812 }, { x: 3118, z: 3820 }],
    'lava-maze': [{ x: 3067, z: 3856 }, { x: 3055, z: 3868 }, { x: 3045, z: 3855 }],
    'mage-bank': [{ x: 3090, z: 3955 }, { x: 3098, z: 3956 }, { x: 3104, z: 3952 }],
};
export function resolveHuntSpots(env: Record<string, string | undefined>): readonly Spot[] | undefined {
    if (env.PK_SPOTS) return JSON.parse(env.PK_SPOTS) as Spot[];
    if (!env.HUNT_SPOT) return undefined;
    const preset = HUNT_PRESETS[env.HUNT_SPOT];
    if (!preset) throw new Error(`unknown HUNT_SPOT ${env.HUNT_SPOT} (expected ${Object.keys(HUNT_PRESETS).join(', ')})`);
    return preset;
}
export const KIT_IDS = { mysticFireStaff: 1401, magicShortbow: 861, runeArrow: 892, dragonDaggerP: 1231, runeKiteshield: 1201 } as const;
export const TRIBRID_KIT: Kit = { magic: [KIT_IDS.mysticFireStaff], ranged: [KIT_IDS.magicShortbow], melee: [KIT_IDS.dragonDaggerP, KIT_IDS.runeKiteshield] };

export function wildernessLevel(z: number): number {
    return z >= 3520 && z < 4000 ? Math.floor((z - 3520) / 8) + 1 : 0;
}

/** Route registry exposed by `scripts/aio-pvp.ts` (`--list`). */
export const PVP_MODES: readonly PvpModeSpec[] = [
    { mode: 'fight', script: 'scripts/pk.ts', description: '1v1 tribrid PK fight loop (overhead prayer reading, 1-tick gear switch, MSB/DDS spec, entangle, glory escape)' },
    { mode: 'spar', script: 'scripts/aio-pvp.ts', defaultArgs: ['spar'], description: 'Practice spar: two own accounts fight each other, each with a named fight profile; prints a score for side A' },
    { mode: 'duel', script: 'scripts/aio-pvp.ts', defaultArgs: ['duel'], description: 'Duel Arena: fights one named player again and again with no stake, refits at the bank chest, reads its fight options before each duel' },
    { mode: 'gang', script: 'scripts/aio-pvp.ts', defaultArgs: ['gang'], description: 'Practice meeting: one own account against a gang of own accounts that all attack it; prints the kills and the end' },
    { mode: 'army', script: 'scripts/aio-pvp.ts', defaultArgs: ['army'], description: 'PK army: a roaming leader and followers that keep with it and fight its target together, then leave together' },
    { mode: 'squad', script: 'scripts/pk-squad.ts', description: 'Gang squad: own accounts hold a multi-way post, focus the named targets (default the dagger gang), pick up, bank and return' },
    { mode: 'team', script: 'scripts/aio-pvp.ts', defaultArgs: ['team'], description: 'Practice meeting: two teams of own accounts (SPAR_TEAM a side) fight in one place; prints the wins of side A' },
    { mode: 'hunt', script: 'scripts/aio-pvp.ts', defaultArgs: ['hunt'], description: 'Wilderness hunter trip: bank restock, hotspot patrol, target engagement, loot banking, and escape' },
    { mode: 'roam', script: 'scripts/aio-pvp.ts', defaultArgs: ['roam'], description: 'Wilderness multi-zone roam and target scout' },
    { mode: 'pilot', script: 'scripts/pk-live/live-pilot.ts', defaultArgs: ['10', '20'], description: 'Bounded live Wilderness PK pilot with GE/shop rune restock' },
    { mode: 'standby', script: 'scripts/aio-pvp.ts', defaultArgs: ['standby'], description: 'Staged Wilderness standby readiness' },
    { mode: 'stage-kit', script: 'scripts/aio-pvp.ts', defaultArgs: ['stage-kit'], description: 'Stage an owned starter PvP kit and two paid cheese at Varrock East bank' },
    { mode: 'escort-ore', script: 'scripts/aio-pvp.ts', defaultArgs: ['__escort-ore'], description: 'Escorted Wilderness Lava Maze runite mining trip' },
    { mode: 'microbot-pvp', script: 'scripts/aio-pvp.ts', defaultArgs: ['microbot-pvp'], description: 'Microbot-adapted PvP combat helper' },
    { mode: 'special-swap', script: 'scripts/aio-pvp.ts', defaultArgs: ['special-swap'], description: '1-tick special-attack weapon swap and restore' },
    { mode: 'monitor', script: 'scripts/aio-pvp.ts', defaultArgs: ['monitor'], description: 'Wilderness nearby-player threat & combat-range monitor' },
];

export function isPvpMode(mode: string): mode is PvpMode {
    return (PVP_MODES_LIST as readonly string[]).includes(mode);
}

/** Resolves the Mage Arena quest step for Saradomin, Guthix, or Zamorak. */
export function resolveMageArenaWorkflow(god: GodName = 'zamorak', opts: { mode?: 'pray' | 'leash'; charge?: boolean } = {}): Step {
    return {
        script: 'scripts/generated/quest-magearena.ts',
        args: [],
        env: { MA_GOD: god, MA_MODE: opts.mode ?? 'pray', ...(opts.charge ? { MA_CHARGE: '1' } : {}) },
    };
}

/** Resolves an AIO PvP mode into its canonical executable `Step`. */
export function resolvePvpStep(modeInput: string, rest: readonly string[] = []): Step {
    const mode = modeInput.toLowerCase().replace(/^--mode=/, '');
    const spec = PVP_MODES.find(m => m.mode === mode);
    if (!spec) {
        throw Error(`aio-pvp: unknown mode "${mode}"; known: ${PVP_MODES.map(m => m.mode).join(', ')}`);
    }
    if (spec.mode === 'escort-ore') {
        const resolved = resolveRouteStep({ script: spec.script, defaultEnv: spec.defaultEnv }, rest);
        return { script: 'scripts/aio-pvp.ts', args: ['__escort-ore', ...resolved.args], env: resolved.env };
    }
    // roam and army parse KEY=value settings straight from argv alongside env.
    if (spec.mode === 'roam' || spec.mode === 'army') {
        const extra = rest.length ? [...rest] : [];
        return { script: spec.script, args: [spec.mode, ...extra], env: { ...(spec.defaultEnv ?? {}) } };
    }
    return resolveRouteStep(spec, rest);
}
