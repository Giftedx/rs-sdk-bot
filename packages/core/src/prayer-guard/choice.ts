import { attackableNpc, attackTarget, CHROMATIC_DRAGON_IDS, meleeGap, unshieldedBreath, wearsDragonShield } from './threats';
import type { AttackStyle, Pending, PrayerGuardOptions, PrayerIntent, ThreatAssessment } from './types';

export const PROTECT = { magic: 12, missiles: 13, melee: 14 } as const;
const PROTECT_ITEM = 8;
// vendor/rs-sdk/sdk/types.ts PRAYER_LEVELS.
const LEVEL: Record<number, number> = { 1: 4, 2: 7, 4: 13, 5: 16, 8: 25, 10: 31, 11: 34, 12: 37, 13: 40, 14: 43 };
/** The Prayer level that a prayer needs. */
export const prayerLevelOf = (prayer: number): number => LEVEL[prayer] ?? Infinity;
// Strength and Attack prayers, the strongest first (5%, 10%, 15%).
const STRENGTH = [10, 4, 1], ATTACK = [11, 5, 2];
/** A Strength or Attack prayer: it helps only while the account attacks. */
export const isOffencePrayer = (prayer: number): boolean => STRENGTH.includes(prayer) || ATTACK.includes(prayer);
const best = (prayers: readonly number[], level: number): number | null => prayers.find(i => level >= LEVEL[i]!) ?? null;

const PROTECT_FROM: Record<AttackStyle, number> = { melee: PROTECT.melee, ranged: PROTECT.missiles, magic: PROTECT.magic };

const KING_BLACK_DRAGON_ID = 50, METAL_DRAGON_IDS: ReadonlySet<number> = new Set([1590, 1591, 1592]);
// A chromatic dragon breathes only from the next tile (dragon.rs2 dragon_ai_opplayer2). The player runs two tiles and the
// dragon walks one in the tick before the prayer works; one more tick for a late input.
const BREATH_CONTACT = 5;

function npcInMeleeRange(npc: any, st?: any): boolean {
    const p = st?.player;
    const hasCoords = !!(p && typeof (npc.tileX ?? npc.x) === 'number' && typeof (npc.tileZ ?? npc.z) === 'number' && typeof p.worldX === 'number' && typeof p.worldZ === 'number');
    return meleeGap(npc, st) <= (hasCoords ? 1 : 1 + Math.floor((npc.size ?? 1) / 2));
}

// The protection prayer for one NPC, from a table of the styles its attack script can use
// (packages/knowledge/src/npc-attack-styles.ts). An NPC that is not in the table uses melee. An NPC with melee and
// another style uses melee while it stands next to the player. `magic` first in the list: a spell of the NPC binds or
// drains, and magic protection comes first at each distance. Dragons differ. Protect from Magic caps the breath of a
// chromatic dragon at 10 of 50 and gives nothing more with an Anti-dragon shield, which caps it at 5 (dragon.rs2
// dragon_fire). The breath of a metal dragon ignores the prayer (metal_dragon.rs2 metal_dragon_breath_maxhit).
export const protectByStyle = (table: ReadonlyMap<number, readonly AttackStyle[]>) => {
    let maxId = -1;
    for (const id of table.keys()) if (Number.isInteger(id) && id >= 0 && id <= 8191 && id > maxId) maxId = id;
    const dense: (readonly AttackStyle[] | undefined)[] = maxId >= 0 ? new Array(maxId + 1) : [];
    for (const [id, styles] of table) if (Number.isInteger(id) && id >= 0 && id <= maxId) dense[id] = styles;
    const builtSize = table.size;
    return (npc: any | null, st?: any): number => {
        if (!npc) return PROTECT.melee;
        const id = npc.id;
        const styles = table.size === builtSize && typeof id === 'number' && id >= 0 && id <= maxId ? dense[id] : table.get(id);
        if (!styles || styles.length === 0) return PROTECT.melee;
        if (styles.length === 1) return PROTECT_FROM[styles[0]!];
        let hasMelee = false, hasMagic = false, hasRanged = false;
        for (let i = 0; i < styles.length; i++) {
            const s = styles[i];
            if (s === 'melee') hasMelee = true;
            else if (s === 'magic') hasMagic = true;
            else if (s === 'ranged') hasRanged = true;
        }
        if (hasMelee && hasMagic) {
            if (METAL_DRAGON_IDS.has(id)) return PROTECT.melee;
            if (CHROMATIC_DRAGON_IDS.has(id)) return unshieldedBreath(npc, st) && meleeGap(npc, st) <= BREATH_CONTACT ? PROTECT.magic : PROTECT.melee;
            if (id === KING_BLACK_DRAGON_ID && npcInMeleeRange(npc, st) && wearsDragonShield(st)) return PROTECT.melee;
        }
        if (styles[0] === 'magic') return PROTECT.magic;
        if (hasMelee && npcInMeleeRange(npc, st)) return PROTECT.melee;
        return hasMagic ? PROTECT.magic : hasRanged ? PROTECT.missiles : PROTECT.melee;
    };
};

// Prayers that turn each other off (skill_prayer/configs, prayer_deactivate): Defence, Strength, Attack, protection.
const EXCLUSIVE = [[0, 3, 9], [1, 4, 10], [2, 5, 11], [12, 13, 14]];
export const areExclusivePrayers = (a: number, b: number): boolean =>
    a !== b && EXCLUSIVE.some(group => group.includes(a) && group.includes(b));
// The active prayers after one button, from the prayers that were active before it.
export const afterToggle = (active: readonly number[], prayer: number): number[] => active.includes(prayer) ? active.filter(i => i !== prayer)
    : [...active.filter(i => !EXCLUSIVE.find(group => group.includes(prayer))?.includes(i)), prayer];

// The server reads 5 inputs of a player in one tick and keeps the rest for the next tick (engine NetworkPlayer.ts:70,
// ClientGameProtCategory USER_EVENT). A flick never sends more than 5 in a tick. Two prayers go off and on in one tick
// with one attack. Three or four prayers all go off in the first tick; the protection prayer comes back on in that
// tick, and the others in the next tick. Five prayers or more would leave no input for the protection prayer.
export const TICK_INPUTS = 5;
export const MAX_FLICKED = 4;

// Rapid Restore and Rapid Heal. Each button of these two sets the regen timer again: off sets it to 100 ticks and on
// to 50 (skill_prayer/scripts/prayers/rapidrestore.rs2:18-19,35-36, rapidheal.rs2:17-18,34-35). A flick each 3 ticks
// would keep that timer from its end: no Hitpoints and no stat would come back. With one of them on, the guard sends
// no flick and the prayers drain.
const REGEN_PRAYERS: readonly number[] = [6, 7];
export const regenOn = (active: readonly number[]): boolean => active.some(i => REGEN_PRAYERS.includes(i));
// The order prayers come back on: protection, then Defence, then the others.
export const backFirst = (prayer: number) => prayer >= 12 ? 0 : [0, 3, 9].includes(prayer) ? 1 : 2;
// The state shows a prayer input at most this many ticks after the guard saw it.
export const STATE_LAG = 2;

const EMPTY_PRAYERS: number[] = [];

// The active prayers: the state, with each prayer input of the last STATE_LAG ticks applied. `onLag` is that time for an
// input that turned a prayer on: the server drops a button in a delay (a door, a wall), and one more button would then
// turn the prayer the wrong way.
export function believedPrayers(st: any, intents: Map<number, PrayerIntent>, now: number, onLag = STATE_LAG): number[] {
    const active: readonly boolean[] = st?.prayers?.activePrayers ?? EMPTY_PRAYERS;
    if (intents.size === 0) {
        let out: number[] | null = null;
        for (let i = 0; i < active.length; i++) if (active[i]) (out ??= []).push(i);
        return out ?? EMPTY_PRAYERS;
    }
    const raw: number[] = [];
    const len = active.length;
    for (let i = 0; i < len; i++) {
        const intent = intents.get(i);
        if (intent) {
            if (now - intent.at > (intent.on ? onLag : STATE_LAG)) {
                intents.delete(i);
                if (active[i]) raw.push(i);
            } else if (intent.on) {
                raw.push(i);
            }
        } else if (active[i]) {
            raw.push(i);
        }
    }
    let appended = false;
    for (const [i, v] of intents) {
        if (now - v.at > (v.on ? onLag : STATE_LAG)) { intents.delete(i); continue; }
        if (i >= len && v.on) { raw.push(i); appended = true; }
    }
    if (appended) raw.sort((a, b) => a - b);
    // An active on-intent suppresses any older or state-only prayer in the same exclusive group (prayer_deactivate_conflicting).
    return raw.filter(i => !raw.some(other => other !== i && areExclusivePrayers(i, other)
        && (() => {
            const io = intents.get(other);
            const ii = intents.get(i);
            return !!io?.on && (!ii?.on || io.at > ii.at);
        })()));
}

export function intendToggle(intents: Map<number, PrayerIntent>, before: readonly number[], prayer: number, now: number): number[] {
    const after = afterToggle(before, prayer);
    for (const i of [...before, prayer]) if (before.includes(i) !== after.includes(i)) intents.set(i, { on: after.includes(i), at: now });
    return after;
}

export const activeProtectionIndex = (activePrayers: readonly boolean[]): number =>
    activePrayers[12] ? 12 : activePrayers[13] ? 13 : activePrayers[14] ? 14 : -1;

export const prayerKeepExpiry = (prayer: number, now: number, calmTicks: number): number =>
    now + (prayer >= 12 || prayer === PROTECT_ITEM ? calmTicks : 0);

export const shouldDropOwned = (prayer: number, actionType: string, threatNow: boolean): boolean =>
    prayer < 12 && prayer !== PROTECT_ITEM ? true : actionType !== 'walkTo' && !threatNow;

/**
 * An NPC too weak to need offensive prayers: its combat level is at most a tenth of the player's. Live IronKilt (combat 100+)
 * flicked Protect from Melee and Strength and Attack prayers on Lumbridge chickens (level 1) for feathers.
 */
export function weakNpc(npc: any, st: any): boolean {
    const mine = Number(st?.player?.combatLevel), theirs = Number(npc?.combatLevel);
    // NpcConfig encodes vislevel=hide as zero even for fighters such as Koschei.
    if (theirs === 0 && attackableNpc(npc)) return false;
    return Number.isFinite(mine) && Number.isFinite(theirs) && theirs >= 0 && theirs <= Math.floor(mine / 10);
}

// This many of the worst hits in a row would kill the player: the prayer is worth its points, down to the last one.
const DEADLY_HITS = 4;
// A smaller hit than 1/10 of the Hitpoints takes no points: Hitpoints come back by themselves, and points do not. Below
// this part of the points the rest waits for a deadly attacker, or for a fight that the script named with a scope.
const RESERVE = 1 / 4, WORTH_PART = 10;
// Above this part of the points the prayer also covers the first strike of an NPC that has not chosen the player yet.
// A strike from further away than CLOSE_TILES is rare: with the limit the same strikes are covered for 28% fewer points
// (42 of 56 hits on the walks of slayer-99, hosted run 52708512213).
const SPARE = 1 / 2, CLOSE_TILES = 2;
// An account with fewer full Hitpoints than this has no hit to give away: it takes its points for each NPC that can hit it in
// the next tick, down to a rat with a max hit of 1. The check of an Iron Man rehearsal has the same limit (HIT_HP_FLOOR in
// tools/ironman-receipts.ts).
const FRAIL_HP = 20;

/**
 * Whether a protection prayer is worth its points: Protect from Melee takes 12 of the 60 drain a point on each tick
 * (prayer.rs2 prayer_drain). `incoming` is the sum of the max hits that can land in the next tick. A hunter in reach
 * that has not chosen the player yet (`attacks` false) can strike in that tick too, but most of them never attack: it is
 * worth them when it is deadly, or when it is `close` and the points last above SPARE.
 */
export function worthPoints(incoming: number, hp: number, points: number, base: number, attacks = true, named = false, close = true): boolean {
    if (incoming * DEADLY_HITS >= hp) return true;
    return incoming > 1 && incoming * WORTH_PART >= hp && (attacks ? named || points > base * RESERVE : close && points > base * SPARE);
}

function worthOf(st: any, prayers: any, { npc, incoming, attacks = true, held = 0 }: ThreatAssessment, forced: boolean): boolean {
    const hp = st?.player?.hp;
    if (npc && incoming !== undefined && st?.player?.maxHp < FRAIL_HP) return true;
    // Without the max hit the combat level decides. A hit with no attacker in view counts with its damage.
    return incoming === undefined || typeof hp !== 'number' ? forced || !npc || !weakNpc(npc, st)
        : worthPoints(incoming, hp, prayers.prayerPoints, prayers.prayerLevel, attacks, forced, !npc || meleeGap(npc, st) <= CLOSE_TILES + held);
}

/**
 * The hit that the guard lets through because it is not worth the points (worthPoints). `spared`: under a tenth of the
 * Hitpoints. `first-hit`: a hunter that has not chosen the player yet. `few-points`: each other one, such as a hit on the
 * last quarter of the points. Null when the guard makes no such choice, or does not know the hit.
 */
export function letsThrough(st: any, prayers: any, threat: ThreatAssessment, forced = false): 'spared' | 'first-hit' | 'few-points' | null {
    const { incoming } = threat;
    if (!threat.threatNow || threat.rival || !threat.npc || incoming === undefined || worthOf(st, prayers, threat, forced)) return null;
    if (incoming * WORTH_PART < st?.player?.hp) return 'spared';
    return threat.attacks === false ? 'first-hit' : 'few-points';
}

// `forced`: a script names this protection (hold.ts protectSessionPrayer), so an attacker is worth it at any strength. The
// Monkey Madness sigil step asks for Protect from Magic beside Garkor, where Dugopul (combat level 0) can be the
// nearest hunter.
export function chooseWantedPrayers(st: any, prayers: any, o: PrayerGuardOptions, threat: ThreatAssessment, pending: Pending, forced = false, both = false): number[] {
    const wanted: number[] = [];
    let hasProtect = false;
    const { rival } = threat, worth = worthOf(st, prayers, threat, forced);
    if (threat.threatNow && (rival || worth)) {
        const choice = !threat.npc && threat.rival
            ? PROTECT_FROM[o.players?.style?.(threat.rival.player) ?? (threat.rival.player.distance <= 1 ? 'melee' : 'magic')]
            : o.protect ? o.protect(threat.npc, st) : PROTECT.melee;
        if (choice !== null && prayers.prayerLevel >= (LEVEL[choice] ?? Infinity)) {
            wanted.push(choice);
            hasProtect = true;
        }
    }
    if (o.protect !== false && threat.rival && prayers.prayerLevel >= LEVEL[PROTECT_ITEM]!) wanted.push(PROTECT_ITEM);
    const action = pending.kind === 'attack' && pending.action.type === 'interactNpc' ? pending.action : null;
    const target = action && attackTarget(action, st) ? (st?.nearbyNpcs ?? []).find((n: any) => n.index === action.npcIndex) : null;
    if (o.offence && target && !weakNpc(target, st) && (o.melee?.(st) ?? true)) {
        for (const i of [best(STRENGTH, prayers.prayerLevel), best(ATTACK, prayers.prayerLevel)]) {
            if (i === null) continue;
            // Under threat with a protection overhead active, cap simultaneous prayers to <= 2
            // (Protection + at most 1 highest-DPS offensive prayer = 4 toggles + 1 attack resend <= 5 events in 1 tick).
            // `both`: a fight that named its reserve gets the two on the tick of the swing, with no flick.
            if (hasProtect && wanted.length >= 2 && !both) break;
            wanted.push(i);
        }
    }
    return wanted;
}

export interface PrayerTransition {
    missing: number[];
    stale: number[];
    order: number[];
    asFlick: boolean;
}

export function planPrayerTransition(
    active: readonly number[],
    wanted: readonly number[],
    owned: ReadonlyMap<number, number>,
    keep: ReadonlyMap<number, number>,
    now: number,
    fighting: boolean,
    used = 0,
    resendSlots = fighting ? 1 : 0,
): PrayerTransition | null {
    if (!active.length && !wanted.length) return null;
    const hasProtectWanted = wanted.some(i => i >= 12);
    const missing = wanted.filter(i => !active.includes(i));
    const stale = active.filter(i => owned.has(i) && !wanted.includes(i) && (hasProtectWanted || now > (keep.get(i) ?? -Infinity)));
    if (!missing.length && !stale.length) return null;
    let target = active.filter(i => !stale.includes(i));
    for (const i of missing) target = afterToggle(target, i);
    const order = [...target].sort((x, y) => backFirst(x) - backFirst(y));
    const asFlick = active.length > 0 && used + active.length + order.length + resendSlots <= TICK_INPUTS && !regenOn(active);
    // Turning on a prayer in an exclusive group already deactivates the conflicting prayer on the server
    // (prayer.rs2:52 prayer_deactivate_conflicting), so skip redundant stale-off toggles on non-flick switches.
    const neededStale = asFlick ? stale : stale.filter(s => !missing.some(m => areExclusivePrayers(s, m)));
    return { missing, stale: neededStale, order, asFlick };
}
