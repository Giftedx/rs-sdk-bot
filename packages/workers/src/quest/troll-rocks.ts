type Loc = { id: number; x: number; z: number };

/** Dad's spawn coordinate in Troll Arena (`quest_troll.rs2:85` `0_45_56_32_29`), 15 tiles east of `ARENA_IN` (viewport edge). */
export const TROLL_DAD_ARENA = { x: 2912, z: 3613 } as const;

/** Decide whether a missing target in Troll Stronghold combat should walk to `home` or wait a tick (avoiding 0-tick spin when already at `home`). */
export function trollMissingTargetAction(
    pos: { worldX: number; worldZ: number } | undefined,
    home: { x: number; z: number } | undefined,
    tol = 4,
): 'walk' | 'wait' {
    if (!home) return 'wait';
    if (!pos) return 'walk';
    return Math.max(Math.abs(pos.worldX - home.x), Math.abs(pos.worldZ - home.z)) > tol ? 'walk' : 'wait';
}

/** 4-tick one-handed melee weapons for Troll Stronghold (Dad, Troll General) & Troll Romance (Arrg), Attack-level-gated. */
export const TROLL_MELEE_WEAPONS: readonly [number, number][] = [
    [4587, 60], // Dragon scimitar
    [1333, 40], // Rune scimitar
    [1331, 30], // Adamant scimitar
    [1329, 20], // Mithril scimitar
    [35, 20],   // Excalibur
    [1287, 30], // Adamant sword
];

/** Best wieldable owned melee weapon for Troll Stronghold / Troll Romance combat. */
export function trollMeleeWeaponId(countOf: (id: number) => number, attackLevel = 99): number | undefined {
    return TROLL_MELEE_WEAPONS.find(([id, req]) => attackLevel >= req && countOf(id) > 0)?.[0];
}

// Both doors send the same message. Only the matching key is consumed when
// quest_troll.rs2 sets the prisoner's flag. The guard cannot give a second copy.
export async function unlockTrollCell(op: ReturnType<typeof trollLocationStep>, q: { has(id: number): boolean }, label: string, door: Loc, key: number) {
    if (!q.has(key)) throw new Error(`Missing key ${key} for ${label}`);
    await op(label, door, () => !q.has(key));
}
type Quest = {
    T(): number;
    step(label: string, send: () => unknown, done: () => boolean, ticks: number, tries: number): Promise<void>;
    opLoc(l: Loc, option: number): unknown;
    waitTicks(n: number): Promise<void>;
};

// rockslide_obstacle, quest_troll.rs2 (top and bottom) and quest_death.rs2 (descent)
// expose the far tile before movement unlocks. In engine traces the first accepted click
// is five ticks from the adjacent interaction, including the time spent observing the landing.
export function trollLocationStep(q: Quest, locate: (l: Loc) => Loc, closeDialog: () => Promise<void>) {
    return async (label: string, l: Loc, done: () => boolean, ticks = 15, tries = 5, option = 1) => {
        let ready = 0;
        await q.step(label, async () => {
            await closeDialog();
            const target = locate(l);
            const rocks = target.id === 3748 || target.id === 3790 || target.id === 3791 || target.id === 3722;
            ready = rocks && option === 1 ? q.T() + 5 : 0;
            return q.opLoc(target, option);
        }, done, ticks, tries);
        const remaining = ready - q.T();
        if (remaining > 0) await q.waitTicks(remaining);
    };
}
