// Herblore on the Rogue's Purse wall of the Pothole cave on Karamja. The wall gives one herb for each Search and never
// empties: quest_junglepotion.rs2 oploc2 rogues_purse_cave_full passes `null` for the empty loc, so junglepotion_pick_herb
// changes no loc. It works from the Rogue's Purse stage of Jungle Potion on, and after the quest. The wall holds no state,
// so each player gets a herb of the same wall. An unidentified purse pays its XP when it is identified, with no delay.
import { XP_RATE } from '../../../core/src/content-facts';
import type { Session } from '../../../core/src/inprocess';
import { waitTicks } from '../../../core/src/ticks';
import { PACK_SLOTS } from '../logistics/loadout-space';
import { USER_EVENT_CAP } from './burst';

export type PurseClick = { type: string; reason: string; [k: string]: unknown };
export interface HeldItem { id: number; slot: number }
export interface PurseWall { id: number; x: number; z: number }

/** rogues_purse_cave_full (maps/m44_148.jm2): a wall decoration, searched from its own tile. Nearest to the entrance first. */
export const PURSE_WALLS: readonly PurseWall[] = [
    { id: 2583, x: 2869, z: 9517 },
    { id: 2583, x: 2869, z: 9492 },
    { id: 2583, x: 2850, z: 9476 },
];
/**
 * The one wall that no jogre reaches. A jogre hunts 2 tiles off, wanders 3 tiles from its spawn and drops a target more
 * than 6 tiles from it (all.npc jogre; NpcType.ts maxrange; Npc.ts targetWithinMaxRange). The nearest spawn is 7 off.
 */
export const QUIET_WALL = PURSE_WALLS[2]!;
/** A jogre (level 53) leaves a player above twice its level alone (hunt mode cowardly, Npc.ts checkNotTooStrong). */
export const JOGRE_IGNORES_ABOVE = 106;
export const UNID_PURSE = 1533;
export const CLEAN_PURSE = 1534;
/** herbs.obj rogues_purse identified_herb_exp and identified_herb_level. */
export const PURSE_XP = 2.5 * XP_RATE;
export const PURSE_LEVEL = 3;
/** One slot takes the new herb while the purse in the other is identified and dropped. */
export const PURSE_SLOTS = 2;
/** With no XP for this many ticks at the wall it gives nothing: the quest stage is too early, or the content changed. */
export const PURSE_DRY_TICKS = 45;
/** A walk through the whole cave takes 24 ticks at a run and 47 with no run energy. */
export const PURSE_WALK_TICKS = 120;
/** Leave the wall at this share of the Hitpoints while a monster still hits and the pack holds no food. */
export const PURSE_LEAVE_HP = 0.4;
/** Two attacks of a jogre (all.npc attackrate 6). */
export const PURSE_HIT_TICKS = 12;

const isPurse = (i: HeldItem) => i.id === UNID_PURSE || i.id === CLEAN_PURSE;

/** The Pothole cave: map square 44_148 on each level. */
export function inPurseCave(p: { worldX: number; worldZ: number } | null | undefined): boolean {
    return !!p && p.worldX >= 2816 && p.worldX < 2880 && p.worldZ >= 9472 && p.worldZ < 9536;
}

/** The slots that the loop can use: the free ones and those that hold a purse. */
export function purseSlots(pack: readonly HeldItem[]): number {
    return PACK_SLOTS - pack.filter(i => !isPurse(i)).length;
}

export function purseWall(combatLevel: number): PurseWall {
    return combatLevel > JOGRE_IGNORES_ABOVE ? PURSE_WALLS[0]! : QUIET_WALL;
}

/** Low Hitpoints alone are no reason to leave: no jogre reaches the quiet wall, and the way out passes them again. */
export function purseUnsafe(o: { hp: number; maxHp: number; sinceHit: number; food: boolean }): boolean {
    return !o.food && o.sinceHit <= PURSE_HIT_TICKS && o.hp <= o.maxHp * PURSE_LEAVE_HP;
}

/** Why the account cannot train at the wall, or undefined. `ritual` and `potion` are the journal states of the quests. */
export function purseRefusal(o: { herblore: number; ritual: string | undefined; potion: string | undefined }): string | undefined {
    if (o.herblore < PURSE_LEVEL) return `Herblore ${PURSE_LEVEL} needed, the account has ${o.herblore}`;
    if (o.ritual !== 'complete') return `Druidic Ritual must be complete, the journal shows ${o.ritual ?? 'nothing'}`;
    if (o.potion !== 'complete' && o.potion !== 'started') return `Jungle Potion must be at the Rogue's Purse stage or complete, the journal shows ${o.potion ?? 'nothing'}`;
    return undefined;
}

/** The journal of a started Jungle Potion names the Rogue's Purse from its stage on (junglepotion_journal.rs2). */
export function purseStageOpen(journal: string): boolean {
    return /rogues? purse/i.test(journal);
}

/**
 * The clicks of one tick: identify each unidentified purse, drop each clean one, then Search. The Search is last because
 * a held click clears the object click before it (OpHeldHandler.ts, Player.ts clearPendingAction). A drop names the item
 * that the client shows, so a purse is identified on one tick and dropped on the next: two slots take turns.
 */
export function purseClicks(pack: readonly HeldItem[], wall: PurseWall, xpLeft = Infinity): PurseClick[] {
    const unid = pack.filter(i => i.id === UNID_PURSE), clean = pack.filter(i => i.id === CLEAN_PURSE);
    const held: PurseClick[] = [
        ...unid.map(i => ({ type: 'useInventoryItem', slot: i.slot, optionIndex: 1, reason: 'SDK' })),
        ...clean.map(i => ({ type: 'dropItem', slot: i.slot, reason: 'SDK' })),
    ].slice(0, USER_EVENT_CAP - 1);
    // The herbs in the pack reach the target: no more Search.
    if (unid.length * PURSE_XP >= xpLeft) return held;
    return [...held, { type: 'interactLoc', x: wall.x, z: wall.z, locId: wall.id, optionIndex: 2, reason: 'SDK' }];
}

export interface PurseRun {
    herbs: number;
    xp: number;
    ticks: number;
    /** Ticks at the wall in which no herb was identified. */
    idle: number;
    hpMin: number;
    end: 'target' | 'cap' | 'stop' | 'hp' | 'room' | 'dry' | 'left';
}

/** Searches `wall` until `targetXp`, from any tile of the cave: the first Search walks to the wall. */
export async function runPurseWall(s: Session, o: {
    wall: PurseWall; targetXp: number; deadline?: number; stop?: () => boolean; log?: (line: string) => void;
    /** Whether the eater of the session still has food in the pack. */
    food?: () => boolean;
}): Promise<PurseRun> {
    const log = o.log ?? (line => console.log(line));
    const xp = () => s.sdk.getSkillXp('Herblore') ?? 0;
    const start = s.tick(), startXp = xp();
    const r: PurseRun = { herbs: 0, xp: 0, ticks: 0, idle: 0, hpMin: 999, end: 'stop' };
    let lastXp = startXp, gainAt = start, logAt = start, atWall = -1, lastTile = '', lastHp = 0, hitAt = -Infinity;
    for (;;) {
        const t = s.tick(), p = s.sdk.getState()?.player, now = xp(), pack = s.sdk.getInventory();
        // One Search walks the whole way, so the next one waits until the player stands.
        const tile = `${p?.worldX},${p?.worldZ}`, walking = atWall < 0 && lastTile !== '' && tile !== lastTile;
        lastTile = tile;
        r.ticks = t - start;
        r.xp = now - startXp;
        r.herbs = Math.round(r.xp / PURSE_XP);
        const hitpoints = s.sdk.getSkill('Hitpoints'), hp = hitpoints?.level ?? 0;
        if (hp > 0) {
            r.hpMin = Math.min(r.hpMin, hp);
            if (hp < lastHp) hitAt = t;
            lastHp = hp;
        }
        if (atWall < 0 && p?.worldX === o.wall.x && p?.worldZ === o.wall.z) { atWall = t; gainAt = t; }
        if (now > lastXp) gainAt = t;
        else if (atWall >= 0 && t > atWall + 2) {
            r.idle++;
            const d = s.sdk.getDialog();
            log(`PURSE_IDLE ${JSON.stringify({ tick: t, xp: now, pack: pack.filter(isPurse).map(i => `${i.slot}:${i.id}`), dialog: d?.isOpen ? (d.text ?? '').slice(0, 60) : null, at: [p?.worldX, p?.worldZ] })}`);
        }
        lastXp = now;
        if (t - logAt >= 500) {
            log(`PURSE_RATE ${JSON.stringify({ ticks: r.ticks, herbs: r.herbs, xpPerTick: Number((r.xp / r.ticks).toFixed(1)), idle: r.idle, herblore: now, hpMin: r.hpMin })}`);
            logAt = t;
        }
        if (now >= o.targetXp) { r.end = 'target'; break; }
        if (o.deadline !== undefined && t >= o.deadline) { r.end = 'cap'; break; }
        if (o.stop?.()) { r.end = 'stop'; break; }
        if (!inPurseCave(p)) { r.end = 'left'; break; }
        if (hp > 0 && purseUnsafe({ hp, maxHp: hitpoints?.baseLevel ?? hp, sinceHit: t - hitAt, food: o.food?.() ?? false })) { r.end = 'hp'; break; }
        if (purseSlots(pack) < 1) { r.end = 'room'; break; }
        if (t - gainAt >= (atWall < 0 ? PURSE_WALK_TICKS : PURSE_DRY_TICKS)) { r.end = 'dry'; break; }
        if (!walking) for (const click of purseClicks(pack, o.wall, o.targetXp - now)) await s.direct(click as Parameters<Session['direct']>[0]);
        await waitTicks(s, 1);
    }
    log(`PURSE_WALL ${JSON.stringify(r)}`);
    return r;
}
