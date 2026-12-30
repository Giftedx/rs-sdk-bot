// Burning the chopped logs beside the trees (scripts/generated/woodcutting.ts WC_BURN_TARGET).
// Code-read facts (vendor/rs-sdk/server/content/scripts/skill_firemaking):
// - A tinderbox on a log in the pack drops the log on the player's tile and lights it (firemaking.rs2 light_logs_inv).
//   A light with %action_delay in the past waits 3 ticks; each roll sets %action_delay = map_clock + 4, so a chain of
//   lights is one log each 4 ticks. A lit fire pushes the player one tile: west, else east, south, north
//   (push_player), with p_delay(0), so the next light goes out one tick after the XP lands.
// - The roll is stat_random(firemaking, 64, 512): about 77% at Firemaking 30 and certain from about level 50.
// - Productexp in tenths and levelrequire per log (configs/firemaking.obj; firemaking.ts LOG_EXP_TENTHS); the server
//   gives 25x XP.

import { elementalStaffRunes, hasNoTeleportCargo } from '../quest/teleport-runes';

// A spare row takes the fires only while every main tile burns (a fire lasts 100-200 ticks, firemaking_success).
export type BurnRow = { z: number; sx: number; ex: number; spare?: boolean };
export type BurnTile = { x: number; z: number; spare?: boolean };

// Prince Ali Rescue uses one ash and Shades of Mort'ton uses two.
export const QUEST_ASH_TARGET = 3;

// Relighting a tile does not remove the last fire's ashes. A new fire burns at least
// as long as ashes remain on the ground, so only one prior light can still matter.
export function recordQuestFire(lit: Map<string, number>, prior: Map<string, number>, key: string, tick: number) {
    const previous = lit.get(key);
    if (previous !== undefined && tick - previous < 300) prior.set(key, previous);
    else prior.delete(key);
    lit.set(key, tick);
}
// Collect between burn passes only from an observed
// successful fire, within its possible 100-199 tick burn and 100 tick ground lifetime.
export function passAsh<T extends BurnTile & { id: number; distance: number }>(
    ground: readonly T[], lit: ReadonlyMap<string, number>, tick: number, mayTake: (item: T) => boolean,
): T | undefined {
    return ground.filter(item => {
        if (item.id !== 592 || item.distance > 5) return false;
        const start = lit.get(`${item.x},${item.z}`);
        return start !== undefined && tick - start >= 100 && tick - start < 300 && mayTake(item);
    }).sort((a,b) => a.distance - b.distance)[0];
}

export const BURN_LOGS: Readonly<Record<number, { level: number; tenths: number }>> = {
    1521: { level: 15, tenths: 600 },
    1519: { level: 30, tenths: 900 },
    1517: { level: 45, tenths: 1350 },
    1515: { level: 60, tenths: 2025 },
    1513: { level: 75, tenths: 3038 },
};
export const SERVER_XP_RATE = 25;
export const burnXpGuess = (id: number): number => ((BURN_LOGS[id]?.tenths ?? 0) * SERVER_XP_RATE) / 10;
export const canBurn = (id: number, firemaking: number): boolean => !!BURN_LOGS[id] && firemaking >= BURN_LOGS[id]!.level;

// The line tiles per site, in burn order. Draynor: two main rows north of the willows, x 3084-3096 (13 tiles each),
// and two spare rows, z 3236 and z 3230; every tile is open in sdk/collision-data.json, and x 3096 keeps 13 tiles from
// the jail guard spawn at 3109,3237. A fire does not block the push: the push goes west unless a wall or a tree is
// there (bench trace: on z 3237 each fire pushes the player back onto the fire west of it, and the next light runs
// two tiles east in the tick the p_delay frees, still 4 ticks a log).
export const BURN_LINES: Readonly<Record<string, readonly BurnRow[]>> = {
    draynor: [
        { z: 3238, sx: 3096, ex: 3084 }, { z: 3237, sx: 3084, ex: 3096 },
        { z: 3236, sx: 3096, ex: 3087, spare: true }, { z: 3230, sx: 3096, ex: 3086, spare: true },
    ],
};

export const burnLineTiles = (rows: readonly BurnRow[]): BurnTile[] =>
    rows.flatMap(r => {
        const step = r.ex < r.sx ? -1 : 1;
        return Array.from({ length: Math.abs(r.sx - r.ex) + 1 }, (_, i) => ({ x: r.sx + step * i, z: r.z, ...(r.spare ? { spare: true } : {}) }));
    });

// The pass's first tile: the free main tile nearest the player, else the nearest free spare tile; -1 when every tile
// is blocked.
export function burnStartTile(tiles: readonly BurnTile[], at: BurnTile, blocked: (t: BurnTile) => boolean): number {
    let best = -1, bestScore = Infinity;
    tiles.forEach((t, i) => {
        if (blocked(t)) return;
        const score = Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z)) + (t.spare ? 1000 : 0);
        if (score < bestScore) { bestScore = score; best = i; }
    });
    return best;
}

// The first free tile at or after `from`, wrapping; -1 when every tile is blocked.
export function nextBurnTile(tiles: readonly BurnTile[], from: number, blocked: (t: BurnTile) => boolean): number {
    for (let i = 0; i < tiles.length; i++) {
        const k = (((from + i) % tiles.length) + tiles.length) % tiles.length;
        if (!blocked(tiles[k]!)) return k;
    }
    return -1;
}

export const KNIFE = 946;
export const NORMAL_LOGS = 1511;
export const WILLOW_LOGS = 1519;

/** Send a same-tick knife cut (+ optional follow-up action) to set `%action_delay = map_clock + 2` before a cold first fire. */
export async function preArmFiremakingKnife(
    s: { direct?: (a: any) => Promise<unknown>; sdk: { getInventory(): readonly { id: number; slot: number }[] } },
    make1: number,
    followUp?: any,
): Promise<boolean> {
    if (typeof s.direct !== 'function') return false;
    const inv = s.sdk.getInventory();
    const knife = inv.find(i => i.id === KNIFE);
    const log = inv.find(i => i.id === NORMAL_LOGS);
    if (!knife || !log) return false;
    const actions: { type: string; [k: string]: unknown }[] = [
        { type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK' },
        { type: 'clickComponent', componentId: make1, reason: 'SDK' },
    ];
    if (followUp) actions.push(followUp);
    await Promise.all(actions.map(a => s.direct!(a)));
    return true;
}

// Logs that still have to burn for the Firemaking target XP (0: the target is met).
export function burnLogsNeeded(targetXp: number, xp: number, xpPerLog: number): number {
    if (xp >= targetXp) return 0;
    return Math.ceil((targetXp - xp) / Math.max(1, xpPerLog));
}

// The logs to burn now: the burnable logs held, up to the logs needed, once the pack is full or the logs held make up
// the target. 0 waits for more logs.
export function burnNow(o: { burnable: number; need: number; packFull: boolean }): number {
    if (o.need <= 0 || o.burnable <= 0) return 0;
    if (o.packFull || o.burnable >= o.need) return Math.min(o.burnable, o.need);
    return 0;
}

// Once the pack already holds the knife and its normal log, slot 28 can hold one more willow log before burning or
// banking (woodcut.rs2 checks inv_freespace > 0 on the roll; cut_logs.rs2 needs no free slot).
export function wcPackFullAt(knifeAndLog: boolean): number {
    return knifeAndLog ? 28 : 27;
}

// Defer collecting the 3 quest ashes until the final ~2 burn passes so they do not occupy 3 pack slots across 15-20
// burn passes while fires from the preceding pass already supply nearby ash piles.
export function shouldCollectQuestAsh(o: {
    saveAsh: boolean;
    ashTaken: number;
    burnNeed: number;
    packSize: number;
}): boolean {
    if (!o.saveAsh || o.ashTaken >= QUEST_ASH_TARGET) return false;
    return o.burnNeed <= Math.max(50, o.packSize * 2);
}

/** Whether the row looks for a quest ash now: after a burn pass by shouldCollectQuestAsh, and between two logs once the
 *  last pass is burnt. Most fires of the last pass are still alive when it ends, and their ashes fall beside the trees. */
export function questAshMoment(o: { afterBurn: boolean; saveAsh: boolean; ashTaken: number; burnNeed: number; packSize: number; packHeld: number }): boolean {
    return o.packHeld < 26 && (o.afterBurn || o.burnNeed <= 0) && shouldCollectQuestAsh(o);
}

// Skip the pre-Lumbridge site bank visit when an existing bank observation already proves the bank holds neither a
// knife nor an axe of steel+ tier and the account already carries 200+ coins to buy a steel axe at Bob's: go straight
// to Lumbridge (knife + Bob) and visit the site bank once afterwards to deposit clutter and take the tinderbox.
export function shouldDeferStartBank(o: {
    observedBank: readonly { name?: string; count: number }[] | null | undefined;
    hasKnife: boolean;
    bestAxeTier: number;
    steelTier: number;
    coins: number;
    targetNeedAxe: boolean;
    offGroundOrFarFromBank: boolean;
    axeTiers: readonly string[];
}): boolean {
    if (!o.offGroundOrFarFromBank || o.hasKnife || o.bestAxeTier >= o.steelTier || !o.targetNeedAxe || o.coins < 200) {
        return false;
    }
    if (!o.observedBank || o.observedBank.length === 0) return false;
    if (o.observedBank.some(i => /^knife$/i.test(i.name ?? '') && i.count > 0)) return false;
    for (let k = o.steelTier; k < o.axeTiers.length; k++) {
        const re = new RegExp(`^${o.axeTiers[k]} axe$`, 'i');
        if (o.observedBank.some(i => re.test(i.name ?? '') && i.count > 0)) return false;
    }
    return true;
}

// Equip the best axe in the pack when Attack allows, swapping out an existing weapon (e.g. Bronze sword) when the run
// carries full packs of logs so the swapped weapon can be banked instead of costing a pack slot.
export function shouldWieldBestAxe(o: {
    hasWeapon: boolean;
    carryLogs: boolean;
    attackLevel: number;
    axeAttackReq: number;
}): boolean {
    return o.attackLevel >= o.axeAttackReq && (!o.hasWeapon || o.carryLogs);
}

/**
 * Runes to withdraw for a Lumbridge Teleport (1 Law + 3 Air + 1 Earth) when Step 0 opens a bank far from Draynor
 * (e.g. Falador West Bank after fletch-banked-willows). Accounts for worn elemental staves, already-held runes,
 * teleport-blocking cargo, and WALK_RESERVE_COUNTS. Returns null when teleporting is not applicable or affordable.
 */
export function draynorLumbridgeTeleportRunes(o: {
    siteName: string;
    distToSiteBank: number;
    magicLevel: number;
    bank: Readonly<Record<number, number>>;
    inv?: Readonly<Record<number, number>>;
    wornIds?: readonly number[];
    reserve?: Readonly<Record<string, number>>;
}): Array<{ id: number; amount: number }> | null {
    if (o.siteName !== 'draynor' || o.distToSiteBank <= 100 || o.magicLevel < 31) return null;
    const inv = o.inv ?? {};
    if (hasNoTeleportCargo(id => inv[id] ?? 0)) return null;
    const infinite = new Set<number>();
    if (o.wornIds?.length) {
        const staffMap = elementalStaffRunes();
        for (const id of o.wornIds) {
            for (const runeId of staffMap.get(id) ?? []) infinite.add(runeId);
        }
    }
    const cost: ReadonlyArray<{ id: number; key: string; need: number }> = [
        { id: 563, key: 'lawrune', need: 1 },
        { id: 556, key: 'airrune', need: 3 },
        { id: 557, key: 'earthrune', need: 1 },
    ];
    const withdraw: Array<{ id: number; amount: number }> = [];
    for (const c of cost) {
        if (infinite.has(c.id)) continue;
        const missing = Math.max(0, c.need - (inv[c.id] ?? 0));
        if (missing === 0) continue;
        const freeBank = (o.bank[c.id] ?? 0) - (o.reserve?.[c.key] ?? 0);
        if (freeBank < missing) return null;
        withdraw.push({ id: c.id, amount: missing });
    }
    return withdraw;
}
