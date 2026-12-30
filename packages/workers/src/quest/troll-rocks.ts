type Loc = { id: number; x: number; z: number };

/** The sweep that the row runs after this one (QUEST_CHAIN_NEXT, set by plan-row-live.ts). */
export const nextSweep = (env: Readonly<Record<string, string | undefined>> = process.env): string | undefined =>
    env.QUEST_CHAIN_NEXT?.split(',')[0]?.trim() || undefined;

const CLIMBING_BOOTS = 3105, SPIKED_BOOTS = 3107, IRON_BAR = 2351;
/**
 * Troll Stronghold needs climbing boots, and Tenzing sells them (12 coins) only after Death Plateau: its sweep walked from
 * the Falador bank past Burthorpe to him and back (plan-55 staged 312 and 318 ticks). In Death Plateau he replaces lost
 * boots at no cost while the account owns neither pair (death_sherpa.rs2 `^death_given_cert`, `~obj_gettotal`: pack, worn
 * and bank). So the script puts the spiked pair on his floor for one talk. `bank` null: the bank is unknown, no talk.
 *
 * Two conditions protect the spiked pair, which Tenzing must get. `ground`: no spiked boots of another player are in
 * view (spareBootsPickup). A banked iron bar: if the pair stays on the floor, the script brings the bar and the spare
 * pair to Dunstan, who puts new spikes on (death_smithy.rs2 dunstan_bargain; bench extra:death-spare-boots-rerun).
 */
export function takesSpareBoots(
    next: string | undefined, pack: (id: number) => number, stored: ((id: number) => number) | null, ground: readonly { id: number }[],
): boolean {
    return next === 'troll' && !!stored && pack(SPIKED_BOOTS) === 1 && !pack(CLIMBING_BOOTS) && !stored(CLIMBING_BOOTS) && !stored(SPIKED_BOOTS)
        && stored(IRON_BAR) >= 1 && !ground.some((g) => g.id === SPIKED_BOOTS);
}

/** The ticks after the drop in which the pair may be taken up. The server shows it to others at 100 (objRevealTicks). */
export const SPARE_BOOTS_TICKS = 90;
/**
 * What to do with the spiked pair on Tenzing's floor. A pickup names a tile and an item, not one pile: the server takes
 * the oldest pile of the item there that is public or the account's own (Zone.getObj; addObj appends). Another player's
 * pair ends Iron Man status for good (Obj.ironmanReasonFor `GROUND_PICKUP`). A pair that lay there unseen when ours fell
 * is older than ours, and shows as a second pile when it turns public. So a second pile leaves both on the floor.
 */
export function spareBootsPickup(piles: number, age: number): 'take' | 'wait' | 'leave' {
    if (piles > 1 || age >= SPARE_BOOTS_TICKS) return 'leave';
    return piles === 1 ? 'take' : 'wait';
}

/**
 * The stone balls of Death Plateau that do not lie on their place of the mechanism yet. A placed ball lies there for 1,000
 * ticks (quest_death.rs2 `death_place_stone`), also after a death. It must stay: the place takes no second ball, and after a
 * login nothing shows that the pile is the account's own, so the loot guard refuses it.
 */
export const ballsToBring = <B extends { id: number; to: { x: number; z: number } }>(balls: readonly B[], ground: readonly { id: number; x: number; z: number }[]): B[] =>
    balls.filter((b) => !ground.some((g) => g.id === b.id && g.x === b.to.x && g.z === b.to.z));

/**
 * Who comes before Dunstan's spikes when the climbing boots are lost. Tenzing gives them again only after Dunstan has the
 * certificate (death_sherpa.rs2 `^death_given_cert`, map 5).
 */
export const climbingBootsAgain = (map: number, held: boolean): ('certificate' | 'tenzing')[] =>
    held ? [] : map < 5 ? ['certificate', 'tenzing'] : ['tenzing'];

/** True when Falador Teleport to the bank for the next quest's kit can be cast (Magic 37; 1 law, 3 air, 1 water). */
export const castsFaladorExit = (magic: number, count: (id: number) => number): boolean =>
    magic >= 37 && count(563) >= 1 && count(556) >= 3 && count(555) >= 1;

/**
 * True when Troll Stronghold ends with Ardougne Teleport: Eadgar's Ruse is next, and the bank holds the vodka and the
 * pineapple (eadgar-prep.ts), so the rest of its kit (chickens, the vial, the ranarr potion) is by the Ardougne banks and
 * the zoo. Without them the kit starts at the Grand Tree, and Camelot Teleport is nearer to it.
 */
export const exitsToArdougne = (next: string | undefined, stored: ((id: number) => number) | null): boolean =>
    next === 'eadgar' && !!stored && stored(2015) >= 1 && stored(2114) >= 1;

/** Dad's spawn coordinate in Troll Arena (`quest_troll.rs2:85` `0_45_56_32_29`), 15 tiles east of `ARENA_IN` (viewport edge). */
export const TROLL_DAD_ARENA = { x: 2912, z: 3613 } as const;

/** Cardinally adjacent prison-hallway stand tiles outside Twig (`2832..2833,10079..10080`) and Berry (`2832..2833,10083..10084`). */
export const TROLL_TWIG_STAND = { x: 2833, z: 10081 } as const;
export const TROLL_BERRY_STAND = { x: 2833, z: 10082 } as const;

const PRISON_HALL_MIN_X = 2832;
const PRISON_HALL_MAX_X = 2837;

/**
 * Cardinal stand tile outside a 2x2 Troll Stronghold prison guard's footprint, or `undefined` when already cardinally
 * adjacent. Stepping onto a cardinal border tile before `OpNpc(3)` lets the server run `[opnpc3]` on tick 0 with zero
 * `MOVE_OPCLICK` (avoiding `LiteClient` `testLoc` walking inside the 2x2 footprint where `randomWalk()` gets cancelled
 * by `PRAYER_GUARD` `IfButton` flicks).
 */
export function trollPickpocketStandTile(
    pos: { worldX: number; worldZ: number } | undefined,
    npc: { x: number; z: number; tileX?: number; tileZ?: number; size?: number },
): { x: number; z: number } | undefined {
    const nx = npc.tileX ?? npc.x;
    const nz = npc.tileZ ?? npc.z;
    const size = Math.max(1, npc.size ?? 2);
    const maxX = nx + size - 1;
    const maxZ = nz + size - 1;
    const allowEast = maxX < PRISON_HALL_MAX_X;
    const allowWest = nx > PRISON_HALL_MIN_X;
    if (!pos) return { x: allowEast ? maxX + 1 : nx, z: allowEast ? maxZ : maxZ + 1 };
    const px = pos.worldX;
    const pz = pos.worldZ;
    const east = allowEast && px === maxX + 1 && pz >= nz && pz <= maxZ;
    const west = allowWest && px === nx - 1 && pz >= nz && pz <= maxZ;
    const north = pz === maxZ + 1 && px >= nx && px <= maxX;
    const south = pz === nz - 1 && px >= nx && px <= maxX;
    if (east || west || north || south) return undefined;
    const clampX = Math.max(nx, Math.min(maxX, px));
    const clampZ = Math.max(nz, Math.min(maxZ, pz));
    const candidates: { x: number; z: number }[] = [
        { x: clampX, z: maxZ + 1 },
        { x: clampX, z: nz - 1 },
    ];
    if (allowEast) candidates.push({ x: maxX + 1, z: clampZ });
    if (allowWest) candidates.push({ x: nx - 1, z: clampZ });
    return candidates.sort((a, b) =>
        (Math.abs(a.x - px) + Math.abs(a.z - pz)) - (Math.abs(b.x - px) + Math.abs(b.z - pz))
        || Math.max(Math.abs(a.x - px), Math.abs(a.z - pz)) - Math.max(Math.abs(b.x - px), Math.abs(b.z - pz)),
    )[0];
}

/** Option index for `Pickpocket` on a sleeping prison guard, or `undefined` while awake (`troll_prison_guard*_awake`). */
export function trollPickpocketOp(
    npc: { optionsWithIndex?: readonly { text: string; opIndex: number }[] } | undefined,
): number | undefined {
    return npc?.optionsWithIndex?.find(o => /pickpocket/i.test(o.text))?.opIndex;
}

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

/** The hitpoints at which the account leaves Arrg: two of his hardest hits under Protect from Melee (8). */
export const ARRG_LEAVE_HP = 16;
/**
 * What the account does in Arrg's place, which has no way out on foot. With meals the normal guards feed it. Without them
 * it fights on while Protect from Melee holds: 26 fights cost 34 hitpoints at most. The walk of the flee guard goes nowhere
 * there and lasts until the prayer points are gone, and then Arrg hits for 36. At the end of the points or the hitpoints the
 * account teleports.
 */
export const arrgPlan = (o: { feeds: boolean; points: number; hp: number }): 'guards' | 'fight' | 'leave' =>
    o.feeds ? 'guards' : o.points > 0 && o.hp > ARRG_LEAVE_HP ? 'fight' : 'leave';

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
