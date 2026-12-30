// It imports nothing: the stage planner loads treus.ts, and may not load a gameplay worker (import-hub-isolation.test.ts).

export interface SeenNpc { index: number; name?: string; id?: number; x: number; z: number; tileX?: number; tileZ?: number; distance?: number; targetIndex?: number; hp?: number | null }
/**
 * How one player's NPC is told from the same NPC of another player.
 * `spawn`: it is also the own one when it first shows within `r` tiles of this tile after `wake`.
 * `shared`: the server lets this account fight each one that no other player fights, so `find` also gives a free one.
 */
export interface OwnNpcRule { is: (n: SeenNpc) => boolean; spawn?: { x: number; z: number; r?: number }; shared?: boolean }

const named = (re: RegExp) => (n: SeenNpc): boolean => re.test(n.name ?? '');
const typed = (...ids: number[]) => (n: SeenNpc): boolean => n.id !== undefined && ids.includes(n.id);
/** The quest NPCs that the server adds for one player (npc_add with %npc_attacking_uid or %npc_aggressive_player). */
export const OWN_NPCS = {
    /** hauntedmine_boss_ghost.rs2: npc_add at 0_43_69_36_42. No fight spot is on that tile. */
    treus: { is: named(/treus dayth|^ghost$/i), spawn: { x: 2788, z: 4458 } },
    /** quest_vampire.rs2 vampcoffin: npc_add at 0_48_152_6_46. He turns to the player only after a tick or more. */
    countDraynor: { is: named(/^count draynor$/i), spawn: { x: 3078, z: 9774, r: 1 } },
    /** glough.rs2: npc_add at 0_38_154_47_11, then a cutscene of 6 ticks before he attacks. */
    blackDemon: { is: named(/^black demon$/i), spawn: { x: 2479, z: 9867, r: 2 } },
    /** horror_lighthousekeeper.rs2 dagannoth_jr_attack: 3 by 8 tiles from 0_39_72_10_32, then an intro of 5 ticks. */
    dagannothJunior: { is: typed(1344, 1345, 1346, 1347), spawn: { x: 2507, z: 4643, r: 4 } },
    /** horror_dagannoth.rs2 spawn_dagmother: npc_add at 0_39_72_10_34; 1348-1350 are her intro. */
    dagannothMother: { is: typed(1348, 1349, 1350, 1351, 1352, 1353, 1354, 1355, 1356), spawn: { x: 2506, z: 4642, r: 2 } },
    /** viking_thorvald.rs2 spawn_viking_enemy: "That is not your opponent!". */
    koschei: { is: typed(1290, 1291, 1292, 1293) },
    /** viking_sigil.rs2 draugen_locate: "That is someone else's prey...". */
    draugen: { is: typed(1279) },
    /** route_cutscene.rs2 and routequest_myreque.rs2: "It's not after you...". */
    hellhound: { is: named(/^skeleton hellhound$/i), spawn: { x: 3506, z: 9834, r: 2 } },
    /** mm_demon.rs2 spawn_jungle_demon: "That is not your enemy!". */
    jungleDemon: { is: named(/^jungle demon$/i) },
    /** arrg.rs2 trollromance_arrg_combat: each player gets an own Arrg in the same arena. */
    arrg: { is: named(/^arrg$/i) },
    /** feud_leaders.rs2 feud_send_fighter: "It's not after you...". */
    feudFighter: { is: named(/^(?:tough guy|bandit champion)$/i) },
    /** quest_troll.rs2 adds a second Dad while another player fights the first. */
    dad: { is: named(/^dad$/i), shared: true },
    /** quest_zanaris.rs2 dramentree adds no spirit while one stands within 6 tiles. */
    treeSpirit: { is: named(/^tree spirit$/i), shared: true },
    /** quest_regicide.rs2 spawn_tyras_guard, and the guards of the Tyras camp. */
    tyrasGuard: { is: typed(1200, 1203), shared: true },
    /** chompy_bird.rs2: "This is not your Chompy Bird to shoot.". A bird never turns to a player. */
    chompy: { is: named(/^chompy bird$/i), shared: true },
} satisfies Record<string, OwnNpcRule>;

/**
 * Follows the own NPC of a quest where each client also sees the ones of other players. An NPC that faces this account
 * (`me`: 32768 plus its player slot) is the own one. `wake` runs at each action that calls the NPC, and `see` on each
 * tick: with `spawn`, the NPC on that tile that was not in view at `wake` is the own one before it turns. The own NPC
 * keeps its index while it changes its type. A call that adds none, because the own one still lives, keeps it.
 */
export function ownNpc(rule: OwnNpcRule) {
    let others = new Set<number>(), mine: number | undefined, waking = false;
    const refused = new Map<number, number>();
    const spawn = rule.spawn;
    return {
        wake(npcs: readonly SeenNpc[]) {
            others = new Set(npcs.filter(rule.is).map(n => n.index));
            waking = true;
        },
        see(npcs: readonly SeenNpc[], me?: number) {
            const facing = me === undefined ? [] : npcs.filter(n => rule.is(n) && n.targetIndex === me);
            if (facing.length) {
                mine = (facing.find(n => n.index === mine) ?? facing.find(n => n.hp !== 0) ?? facing[0]!).index;
                waking = false;
            } else if (waking && spawn) {
                const own = npcs.find(n => rule.is(n) && !others.has(n.index)
                    && Math.max(Math.abs((n.tileX ?? n.x) - spawn.x), Math.abs((n.tileZ ?? n.z) - spawn.z)) <= (spawn.r ?? 0));
                if (own) { mine = own.index; waking = false; }
            }
        },
        /** The server refused an attack on this NPC: `find` leaves it out until that tick. */
        refuse(index: number, until: number) {
            refused.set(index, until);
            if (mine === index) mine = undefined;
        },
        find<T extends SeenNpc>(npcs: readonly T[], tick = 0): T | undefined {
            const own = mine === undefined ? undefined : npcs.find(n => n.index === mine && rule.is(n));
            if (own || !rule.shared) return own;
            return npcs.filter(n => rule.is(n) && !((n.targetIndex ?? -1) >= 32768) && (refused.get(n.index) ?? -Infinity) <= tick)
                .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))[0];
        },
    };
}

export const LEGENDS_NOT_YOURS_IGNORE_TICKS = 600;
export const LEGENDS_CONTESTED_IGNORE_TICKS = 8;

/** Returns how long to ignore an attacked NPC instance after a multi-player refusal message, or null. */
export function classifyLegendsFightRefusal(text: string): number | null {
    if (/It's not after you|That is not your (?:opponent|enemy)|That is someone else's prey|This is not your Chompy Bird/i.test(text)) return LEGENDS_NOT_YOURS_IGNORE_TICKS;
    if (/Someone else is (?:already )?fighting that/i.test(text)) return LEGENDS_CONTESTED_IGNORE_TICKS;
    return null;
}
