import { isThrowerTroll, wildernessLevel } from '../danger';
import type { Action, Hunter, PrayerGuardOptions, ThreatAssessment } from './types';

const PROTECT_MELEE = 14;

export { wildernessLevel };

// The farthest NPC the guard treats as a threat before it attacks.
const HUNT_VIEW = 15;

// The state keeps `hp` 0 on an NPC slot after a death, until the next NPC in that slot shows its health. An NPC with
// `hp` 0 is dead only when the state saw damage on it in the last DEAD_TICKS ticks.
// Koschei forms 2 and 3 (viking_enemy2=1291, viking_enemy3=1292) change type and heal in place while keeping hp 0
// until their first hit, so they remain alive threats throughout the fight.
const DEAD_TICKS = 10;
export const npcDead = (n: any, st: any): boolean =>
    n?.id !== 1291 && n?.id !== 1292 && n?.hp === 0 && n.lastCombatTick != null && (st?.tick ?? 0) - n.lastCombatTick <= DEAD_TICKS;

// True while the target of an attack input is in view and alive.
export const attackTarget = (a: Action, st: any): boolean => {
    if (a.type === 'interactPlayer') return a.optionIndex === 2 && (st?.nearbyPlayers ?? []).some((p: any) => p.index === a.playerIndex);
    if (a.type !== 'interactNpc') return false;
    const n = (st?.nearbyNpcs ?? []).find((n: any) => n.index === a.npcIndex);
    return !!n && !npcDead(n, st) && (n.optionsWithIndex ?? []).some((op: any) => op.opIndex === a.optionIndex && /^Attack$/i.test(op.text));
};

export function rivalPlayer(st: any, p: any, self: unknown, players?: PrayerGuardOptions['players']): { player: any; attacks: boolean } | null {
    const mine = players ? wildernessLevel(p.worldX, p.worldZ) : 0;
    if (mine < 1) return null;
    let best: { player: any; attacks: boolean } | null = null;
    for (const q of st.nearbyPlayers ?? []) {
        if (players!.ignore?.has(String(q.name).toLowerCase())) continue;
        const level = Math.min(mine, wildernessLevel(q.worldX ?? q.x, q.worldZ ?? q.z));
        if (level < 1 || Math.abs(q.combatLevel - p.combatLevel) > level) continue;
        const attacks = q.combatTargetType === 'player' && q.combatTargetIndex === self;
        if (!best || (attacks && !best.attacks) || (attacks === best.attacks && q.distance < best.player.distance)) best = { player: q, attacks };
    }
    return best;
}

// Ape Atoll monkeys do not hunt a player wearing any Monkey Greegree (mm_archer.rs2:24, aa_monkey_guard.rs2:27).
const MONKEY_GREEGREE_MIN = 4024;
const MONKEY_GREEGREE_MAX = 4031;
const APE_ATOLL_MONKEY_NPC_IDS = new Set([1456, 1457, 1458, 1459, 1460, 1461, 1462, 1463, 1464, 1465, 1466, 1467]);

export const meleeGap = (n: any, st?: any): number => {
    const p = st?.player;
    const size = n.size ?? 1;
    const x = n.tileX ?? n.x, z = n.tileZ ?? n.z;
    if (p && typeof x === 'number' && typeof z === 'number' && typeof p.worldX === 'number' && typeof p.worldZ === 'number') {
        const dx = Math.max(0, x - p.worldX, p.worldX - (x + size - 1));
        const dz = Math.max(0, z - p.worldZ, p.worldZ - (z + size - 1));
        return Math.max(dx, dz);
    }
    return n.distance;
};

const immediateThreat = (n: any, st: any, protect?: PrayerGuardOptions['protect']): boolean =>
    meleeGap(n, st) <= 2 || (!!protect && protect(n, st) !== PROTECT_MELEE);

export function protectsActiveThreat(st: any, selfSlot: unknown, worn: number, o: ThreatOptions): boolean {
    if (worn < 12 || !Number.isSafeInteger(selfSlot)) return false;
    const me = 32768 + (selfSlot as number);
    return (st.nearbyNpcs ?? []).some((n: any) => {
        if (npcDead(n, st)) return false;
        const style = o.protect ? o.protect(n, st) : PROTECT_MELEE;
        if (n.reachable === false && style === PROTECT_MELEE) return false;
        if (style !== worn) return false;
        if (n.targetIndex === me && immediateThreat(n, st, o.protect)) return true;
        const h = o.quiet?.(n) ? undefined : o.hunters?.get(n.id);
        const wideMeleeHunt = style === PROTECT_MELEE && !!h && h.range >= 3 && meleeGap(n, st) <= 5;
        return !!h && n.distance <= Math.min(HUNT_VIEW, h.range + Math.max(1, h.wander)) && n.distance <= h.range + 1 && (immediateThreat(n, st, o.protect) || wideMeleeHunt);
    });
}

// An NPC that hunts a player targets it at its next hunt (Npc.ts huntAll). A hunter that stands on one tile within
// its hunt range of the player's tile for its hunt rate plus QUIET_MARGIN ticks and targets no one cannot hunt the
// player there: a hunt check stops it. The state does not show every such check: walls that block sight carry no
// flag in the walker's collision data (Monkey Madness jail, mm_bamboo_wall between the monkey archers and the cell,
// 0 targets in 724 cell ticks of hosted run 50295358473), and an NPC stops hunting an AFK player (check_afk). Such a
// hunter is no threat until it or the player moves, or it targets someone. A hunter outside its hunt range counts
// the same way: the guard treats it as a threat because it can wander into range (activeHunterFor), and while it
// stays on its tile it cannot hunt (the second monkey archer at 2774,2787, 7 tiles from the cell, practice chain
// 50307881209 seed 9: 150 of 154 cell ticks with Protect from Missiles on).
export const QUIET_MARGIN = 3;

export class QuietHunters {
    private seen = new Map<number, { id: number; key: string; since: number }>();
    private now = 0;

    update(st: any, p: any, hunters: ReadonlyMap<number, Hunter> | undefined, now: number): void {
        this.now = now;
        const next = new Map<number, { id: number; key: string; since: number }>();
        if (hunters && p) for (const n of st?.nearbyNpcs ?? []) {
            const h = hunters.get(n.id);
            const x = n.tileX ?? n.x, z = n.tileZ ?? n.z;
            if (!h || (n.targetIndex ?? -1) >= 0 || typeof x !== 'number' || typeof z !== 'number') continue;
            if (Math.max(Math.abs(x - p.worldX), Math.abs(z - p.worldZ)) > HUNT_VIEW) continue;
            const key = `${x},${z},${p.worldX},${p.worldZ},${p.level}`;
            const prev = this.seen.get(n.index);
            next.set(n.index, prev && prev.id === n.id && prev.key === key ? prev : { id: n.id, key, since: now });
        }
        this.seen = next;
    }

    quiet(n: any, hunters: ReadonlyMap<number, Hunter> | undefined): boolean {
        const s = this.seen.get(n?.index), h = hunters?.get(n?.id);
        return !!s && !!h && s.id === n.id && (n.targetIndex ?? -1) < 0 && this.now - s.since >= (h.rate ?? 1) + QUIET_MARGIN;
    }
}

type ThreatOptions = Pick<PrayerGuardOptions, 'protect' | 'hunters'> & { quiet?: (n: any) => boolean };

function activeHunterFor(st: any, p: any, n: any, hasGreegree: boolean, wild: boolean, hunters: ReadonlyMap<number, Hunter>, protect?: PrayerGuardOptions['protect'], quiet?: (n: any) => boolean): Hunter | null {
    if (hasGreegree && APE_ATOLL_MONKEY_NPC_IDS.has(n.id)) return null;
    const h = hunters.get(n.id);
    if (!h || npcDead(n, st) || quiet?.(n)) return null;
    // A stationary thrower cannot wander past the walker's two-tile margin. Arm missiles one tile
    // outside it, keeping the normal reach check so an immediate attacker still takes priority.
    const lead = isThrowerTroll(n.id) ? 3 : 1;
    if (n.distance > Math.min(HUNT_VIEW, h.range + Math.max(lead, h.wander))) return null;
    if (h.tooStrong && !wild && p.combatLevel > h.level * 2) return null;
    if (n.reachable === false && (!protect || protect(n, st) === PROTECT_MELEE)) return null;
    return h;
}

const wearsMonkeyGreegree = (st: any): boolean =>
    (st?.equipment ?? []).some((e: any) => e?.id >= MONKEY_GREEGREE_MIN && e?.id <= MONKEY_GREEGREE_MAX);

export function nearestHunter(st: any, p: any, hunters?: ReadonlyMap<number, Hunter>, protect?: PrayerGuardOptions['protect'], quiet?: (n: any) => boolean): any | null {
    if (!hunters) return null;
    const wild = wildernessLevel(p.worldX, p.worldZ) > 0;
    const hasGreegree = wearsMonkeyGreegree(st);
    let best: any | null = null, bestImmediate = false, bestReaches = false;
    for (const n of st.nearbyNpcs ?? []) {
        const h = activeHunterFor(st, p, n, hasGreegree, wild, hunters, protect, quiet);
        if (!h) continue;
        // A ranged/magic NPC in range or an adjacent melee NPC can hit immediately and takes precedence over a
        // distant melee NPC that must walk first, even when both fall inside the melee NPC's hunt range.
        const reaches = n.distance <= h.range + 1;
        const immediate = reaches && immediateThreat(n, st, protect);
        if (!best
            || (immediate && !bestImmediate)
            || (immediate === bestImmediate && ((reaches && !bestReaches) || (reaches === bestReaches && n.distance < best.distance)))) {
            best = n; bestImmediate = immediate; bestReaches = reaches;
        }
    }
    return best;
}

// quest_mm.npc gives the level-38 jungle scorpion a 15 max hit (roll 9676) against
// the level-86 ravine archer's 12 (7616). The scorpion can hunt and hit before
// its target appears in state. Keep missiles for a volley, allowing a step for
// each mobile archer. The monkey archer attacks at 10 despite hunting at 6.
function scorpionContact(st: any, p: any, n: any, attacker: any): boolean {
    if (attacker.id !== 1457 || n.id !== 1477 || n.targetIndex !== -1) return false;
    if (Math.abs(n.tileX - p.worldX) + Math.abs(n.tileZ - p.worldZ) !== 1) return false;
    return !st.nearbyNpcs.some((other: any) => {
        if (other === attacker) return false;
        const reach = other.id === 1456 ? 11 : other.id === 1457 ? 16 : other.id === 1458 ? 6 : 0;
        return reach > 0 && meleeGap(other, st) <= reach && !npcDead(other, st);
    });
}

function strongestAdjacentMeleeHunter(st: any, p: any, self: unknown, hunters: ReadonlyMap<number, Hunter> | undefined, protect: PrayerGuardOptions['protect'] | undefined, attacker: any, quiet?: (n: any) => boolean): any | null {
    if (!protect) return null;
    const wild = wildernessLevel(p.worldX, p.worldZ) > 0;
    const hasGreegree = wearsMonkeyGreegree(st);
    const me = Number.isSafeInteger(self) ? 32768 + (self as number) : undefined;
    let best: any | null = null, bestLevel = hunters?.get(attacker.id)?.level ?? attacker.combatLevel ?? 0;
    for (const n of st.nearbyNpcs ?? []) {
        const h = hunters ? activeHunterFor(st, p, n, hasGreegree, wild, hunters, protect, quiet) : null;
        const attackingMe = me !== undefined && n.targetIndex === me && !npcDead(n, st) && n.reachable !== false && attackableNpc(n);
        if ((!h && !attackingMe) || protect(n, st) !== PROTECT_MELEE || meleeGap(n, st) > 2) continue;
        // The stationary guards flank the plateau path. Mere proximity must not drop missile
        // protection while rocks are being thrown. A guard actually attacking still competes.
        if (!attackingMe && (n.id === 1097 || n.id === 1098) && isThrowerTroll(attacker.id)) continue;
        if (h && !hasGreegree && scorpionContact(st, p, n, attacker)) return n;
        const level = h?.level ?? n.combatLevel ?? 0;
        if (level > bestLevel) { best = n; bestLevel = level; }
    }
    return best;
}

export function findAttackerNpc(st: any, me: number | undefined, ignoreNpcIndex?: number | null, protect?: PrayerGuardOptions['protect']): any | null {
    if (me === undefined) return null;
    let best: any | null = null, bestImmediate = false;
    for (const n of st.nearbyNpcs ?? []) {
        if (n.targetIndex !== me || n.index === ignoreNpcIndex || npcDead(n, st)) continue;
        if (n.reachable === false && (!protect || protect(n, st) === PROTECT_MELEE)) continue;
        if (!(n.optionsWithIndex ?? []).some((op: any) => /^Attack$/i.test(op.text))) continue;
        const immediate = immediateThreat(n, st, protect);
        if (!best || (immediate && !bestImmediate) || (immediate === bestImmediate && n.distance < best.distance)) {
            best = n; bestImmediate = immediate;
        }
    }
    return best;
}

export function autoAttackOf(n: any, st: any, selfSlot: unknown): Action | null {
    const op = n?.optionsWithIndex?.find((op: any) => /^Attack$/i.test(op.text));
    return n && op && !npcDead(n, st) && Number.isSafeInteger(selfSlot) && n.targetIndex === 32768 + (selfSlot as number)
        ? { type: 'interactNpc', npcIndex: n.index, optionIndex: op.opIndex, reason: 'SDK' }
        : null;
}

export function assessThreat(st: any, p: any, self: unknown, o: ThreatOptions & Pick<PrayerGuardOptions, 'players'>, hit: boolean, ignoreNpcIndex?: number | null): ThreatAssessment {
    if (o.protect === false) return { threatNow: false, rival: null, npc: null };
    const me = Number.isSafeInteger(self) ? 32768 + (self as number) : undefined;
    const rival = rivalPlayer(st, p, self, o.players);
    const attacker = findAttackerNpc(st, me, ignoreNpcIndex, o.protect);
    // An adjacent heavy melee hunter beats a distant ranged attacker so Monkey Guards do not hit through Protect from Missiles,
    // even when a weak spider/snake is closer in nearestHunter.
    const adjacentHeavyMelee = !rival && !!attacker && o.protect && o.protect(attacker, st) !== PROTECT_MELEE
        ? strongestAdjacentMeleeHunter(st, p, self, o.hunters, o.protect, attacker, o.quiet)
        : null;
    const hunter = rival ? null : nearestHunter(st, p, o.hunters, o.protect, o.quiet);
    // A player that attacks comes first, then an NPC that attacks, then a player that can attack.
    const npc = rival?.attacks ? null : (adjacentHeavyMelee ?? attacker ?? hunter);
    return { threatNow: Boolean(npc || rival || hit), rival, npc };
}

export const attackableNpc = (n: any): boolean =>
    !Array.isArray(n?.optionsWithIndex) || n.optionsWithIndex.some((op: any) => /^Attack$/i.test(op.text));

export function findDamageSourceNpc(st: any, selfSlot: unknown): any | undefined {
    if (!Number.isSafeInteger(selfSlot)) return undefined;
    const me = 32768 + (selfSlot as number);
    return (st?.nearbyNpcs ?? []).find((n: any) => n.targetIndex === me && !npcDead(n, st) && attackableNpc(n));
}

export function damageSourceName(st: any, p: any, selfSlot: unknown): string {
    const by = findDamageSourceNpc(st, selfSlot);
    return by?.name ?? (wildernessLevel(p.worldX, p.worldZ) > 0 ? 'player' : 'unknown');
}
