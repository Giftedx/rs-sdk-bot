import { isMulti, isThrowerTroll, wildernessLevel } from '../danger';
import type { Action, AttackStyle, Hunter, PrayerGuardOptions, ThreatAssessment } from './types';

const PROTECT_MELEE = 14;

export const ANTI_DRAGON_SHIELD_ID = 1540;
/** Red, black, blue and green dragon. They breathe only from the next tile (dragon.rs2). */
export const CHROMATIC_DRAGON_IDS: ReadonlySet<number> = new Set([53, 54, 55, 941]);
/** The most that dragon fire hits with no shield, prayer or potion (dragon.rs2 dragon_fire). */
const DRAGON_FIRE = 50;
export const wearsDragonShield = (st: any): boolean => (st?.equipment ?? []).some((e: any) => e?.id === ANTI_DRAGON_SHIELD_ID);
/** The breath of a chromatic dragon that no shield absorbs, else 0. */
export const unshieldedBreath = (n: any, st: any): number => CHROMATIC_DRAGON_IDS.has(n?.id) && !wearsDragonShield(st) ? DRAGON_FIRE : 0;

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
    const nearby = st.nearbyPlayers;
    if (!nearby || nearby.length === 0) return null;
    let best: { player: any; attacks: boolean } | null = null;
    for (let i = 0; i < nearby.length; i++) {
        const q = nearby[i];
        if (players!.ignore?.has(String(q.name).toLowerCase())) continue;
        const level = Math.min(mine, wildernessLevel(q.worldX ?? q.x, q.worldZ ?? q.z));
        if (level < 1 || Math.abs(q.combatLevel - p.combatLevel) > level) continue;
        const attacks = q.combatTargetType === 'player' && q.combatTargetIndex === self;
        if (!best || (attacks && !best.attacks) || (attacks === best.attacks && q.distance < best.player.distance)) best = { player: q, attacks };
    }
    return best;
}

/** A rival who runs this far in one tick can still hit with a melee weapon on that tick: 2 tiles and the reach of 1. */
const MELEE_RUSH = 3;
/** A rival who held a melee weapon in this many ticks still has it in the pack. */
const SWAP_MEMORY = 50;
/**
 * The style to protect from, for a rival who swaps weapons. The weapon in view is the one of the last tick: a rival with a
 * staff can wield a whip and hit on the same tick, before a new prayer counts. A hold spell hits for little, so a rival
 * near enough for melee who showed a melee weapon counts as melee, with any weapon in the hand.
 */
export class RivalStyles {
    private readonly melee = new Map<number, number>();
    of(rival: { index: number; distance: number }, held: AttackStyle | null, tick: number): AttackStyle | null {
        if (held === 'melee') this.melee.set(rival.index, tick);
        const seen = this.melee.get(rival.index);
        return seen !== undefined && tick - seen <= SWAP_MEMORY && rival.distance <= MELEE_RUSH ? 'melee' : held;
    }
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

// A button that goes out in the view of tick T works in tick T + 1, before the NPCs move. An NPC steps one tile and hits
// from the next tile in that same turn, so a melee NPC needs the prayer when it is this near.
const MELEE_CONTACT = 2;

/** The NPC's gap to the player now or after the player's next step, the smaller one. A live input can arrive a tick late. */
const nearestGap = (n: any, st: any, step?: Step): number => {
    const p = st?.player, gap = meleeGap(n, st);
    // An NPC with no known tile counts as near.
    const now = Number.isFinite(gap) ? gap : 0;
    if (!Number.isFinite(gap) || !step || !p || (!step.x && !step.z)) return now;
    return Math.min(now, meleeGap(n, { player: { ...p, worldX: p.worldX + step.x, worldZ: p.worldZ + step.z } }));
};

/** An NPC that has the player as its target can hit in the next tick, or in the `held` ticks after it. Each tick of a prayer costs points (prayer.rs2). */
const canHitSoon = (n: any, st: any, protect?: PrayerGuardOptions['protect'], step?: Step, held = 0): boolean =>
    (!!protect && protect(n, st) !== PROTECT_MELEE) || nearestGap(n, st, step) <= MELEE_CONTACT + held;

const immediateThreat = (n: any, st: any, protect?: PrayerGuardOptions['protect']): boolean =>
    meleeGap(n, st) <= 2 || (!!protect && protect(n, st) !== PROTECT_MELEE);

export function protectsActiveThreat(st: any, selfSlot: unknown, worn: number, o: ThreatOptions): boolean {
    if (worn < 12 || !Number.isSafeInteger(selfSlot)) return false;
    const npcs = st.nearbyNpcs;
    if (!npcs || npcs.length === 0) return false;
    const me = 32768 + (selfSlot as number);
    const hunters = o.hunters;
    const hTable = hunters ? hunterTableOf(hunters) : null;
    for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i];
        const attackingMe = n.targetIndex === me;
        let h: Hunter | undefined;
        if (!attackingMe) {
            if (!hTable) continue;
            const id = n.id;
            h = typeof id === 'number' && id >= 0 && id <= hTable.maxId ? hTable.arr[id] : hunters!.get(id);
            if (!h || o.quiet?.(n)) continue;
        }
        if (npcDead(n, st)) continue;
        const style = o.protect ? o.protect(n, st) : PROTECT_MELEE;
        if (n.reachable === false && style === PROTECT_MELEE) continue;
        if (style !== worn) continue;
        const imm = style !== PROTECT_MELEE || meleeGap(n, st) <= 2;
        if (attackingMe) {
            if (imm) return true;
            if (!hTable) continue;
            const id = n.id;
            h = typeof id === 'number' && id >= 0 && id <= hTable.maxId ? hTable.arr[id] : hunters!.get(id);
            if (!h || o.quiet?.(n)) continue;
        }
        const wideMeleeHunt = style === PROTECT_MELEE && h!.range >= 3 && meleeGap(n, st) <= 5;
        if (n.distance <= Math.min(HUNT_VIEW, h!.range + Math.max(1, h!.wander)) && n.distance <= h!.range + 1 && (imm || wideMeleeHunt)) return true;
    }
    return false;
}

type HunterTable = { arr: (Hunter | undefined)[]; maxId: number; size: number };
const hunterTables = new WeakMap<ReadonlyMap<number, Hunter>, HunterTable>();
const MAX_DENSE_ID = 8191;

function hunterTableOf(hunters: ReadonlyMap<number, Hunter>): HunterTable {
    const cached = hunterTables.get(hunters);
    if (cached && cached.size === hunters.size) return cached;
    let maxId = -1;
    for (const id of hunters.keys()) if (Number.isInteger(id) && id >= 0 && id <= MAX_DENSE_ID && id > maxId) maxId = id;
    const arr: (Hunter | undefined)[] = maxId >= 0 ? new Array(maxId + 1) : [];
    for (const [id, h] of hunters) if (Number.isInteger(id) && id >= 0 && id <= maxId) arr[id] = h;
    const built: HunterTable = { arr, maxId, size: hunters.size };
    hunterTables.set(hunters, built);
    return built;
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

type QuietEntry = { id: number; nx: number; nz: number; px: number; pz: number; plvl: unknown; since: number; gen: number };

export class QuietHunters {
    private readonly byIndex: (QuietEntry | undefined)[] = [];
    private readonly overflow = new Map<number, QuietEntry>();
    private gen = 0;
    private now = 0;

    update(st: any, p: any, hunters: ReadonlyMap<number, Hunter> | undefined, now: number, skipNpcScan = false): void {
        this.now = now;
        const prevGen = this.gen;
        const nextGen = prevGen + 1;
        this.gen = nextGen;
        if (skipNpcScan) return;
        const npcs = hunters && p ? st?.nearbyNpcs : undefined;
        if (!npcs || npcs.length === 0) return;
        const hTable = hunterTableOf(hunters!);
        const hArr = hTable.arr, hMax = hTable.maxId;
        const px = p.worldX, pz = p.worldZ, plvl = p.level;
        const byIndex = this.byIndex;
        for (let i = 0; i < npcs.length; i++) {
            const n = npcs[i];
            if ((n.targetIndex ?? -1) >= 0) continue;
            const id = n.id;
            const h = typeof id === 'number' && id >= 0 && id <= hMax ? hArr[id] : hunters!.get(id);
            if (!h) continue;
            const x = n.tileX ?? n.x, z = n.tileZ ?? n.z;
            if (typeof x !== 'number' || typeof z !== 'number') continue;
            if (Math.abs(x - px) > HUNT_VIEW || Math.abs(z - pz) > HUNT_VIEW) continue;
            const idx = n.index;
            const dense = Number.isInteger(idx) && idx >= 0 && idx <= MAX_DENSE_ID;
            let entry = dense ? byIndex[idx] : this.overflow.get(idx);
            if (entry) {
                if (entry.gen === prevGen && entry.id === id && entry.nx === x && entry.nz === z && entry.px === px && entry.pz === pz && entry.plvl === plvl) {
                    entry.gen = nextGen;
                } else {
                    entry.id = id; entry.nx = x; entry.nz = z; entry.px = px; entry.pz = pz; entry.plvl = plvl; entry.since = now; entry.gen = nextGen;
                }
            } else {
                entry = { id, nx: x, nz: z, px, pz, plvl, since: now, gen: nextGen };
                if (dense) byIndex[idx] = entry;
                else this.overflow.set(idx, entry);
            }
        }
    }

    quiet(n: any, hunters: ReadonlyMap<number, Hunter> | undefined): boolean {
        if (!n || (n.targetIndex ?? -1) >= 0 || !hunters) return false;
        const idx = n.index;
        const s = (Number.isInteger(idx) && idx >= 0 && idx <= MAX_DENSE_ID) ? this.byIndex[idx] : this.overflow.get(idx);
        if (!s || s.gen !== this.gen || s.id !== n.id) return false;
        const hTable = hunterTableOf(hunters);
        const id = n.id;
        const h = typeof id === 'number' && id >= 0 && id <= hTable.maxId ? hTable.arr[id] : hunters.get(id);
        return !!h && this.now - s.since >= (h.rate ?? 1) + QUIET_MARGIN;
    }
}

/** The tiles that the player moved in the last tick. */
export type Step = { x: number; z: number };
type ThreatOptions = Pick<PrayerGuardOptions, 'protect' | 'hunters' | 'npcThreats'> & { quiet?: (n: any) => boolean; step?: Step; held?: number };

function activeHunterFor(st: any, p: any, n: any, hasGreegree: boolean, wild: boolean, hunters: ReadonlyMap<number, Hunter>, hTable: HunterTable, protect?: PrayerGuardOptions['protect'], quiet?: (n: any) => boolean, step?: Step, held?: number): Hunter | null {
    if (hasGreegree && APE_ATOLL_MONKEY_NPC_IDS.has(n.id)) return null;
    const id = n.id;
    const h = typeof id === 'number' && id >= 0 && id <= hTable.maxId ? hTable.arr[id] : hunters.get(id);
    if (!h || npcDead(n, st) || quiet?.(n)) return null;
    // The range from the tile that the NPC stands on now. Its wander range is no reach: a Highwayman (huntrange 5,
    // wanderrange 8, max hit 1) that never came nearer than 9 tiles took 10 of 47 points.
    // A stationary thrower cannot wander past the walker's two-tile margin. Arm missiles one tile
    // outside it, keeping the normal reach check so an immediate attacker still takes priority.
    const lead = isThrowerTroll(id) ? 3 : 1;
    if (nearestGap(n, st, step) > Math.min(HUNT_VIEW, h.range + lead) || !canHitSoon(n, st, protect, step, held)) return null;
    if (h.tooStrong && !wild && p.combatLevel > h.level * 2) return null;
    if (n.reachable === false && (!protect || protect(n, st) === PROTECT_MELEE)) return null;
    return h;
}

const wearsMonkeyGreegree = (st: any): boolean => {
    const eq = st?.equipment;
    if (!eq) return false;
    for (let i = 0; i < eq.length; i++) {
        const id = eq[i]?.id;
        if (id >= MONKEY_GREEGREE_MIN && id <= MONKEY_GREEGREE_MAX) return true;
    }
    return false;
};

export function nearestHunter(st: any, p: any, hunters?: ReadonlyMap<number, Hunter>, protect?: PrayerGuardOptions['protect'], quiet?: (n: any) => boolean, step?: Step, held?: number): any | null {
    if (!hunters) return null;
    const npcs = st.nearbyNpcs;
    if (!npcs || npcs.length === 0) return null;
    const hTable = hunterTableOf(hunters);
    const wild = wildernessLevel(p.worldX, p.worldZ) > 0;
    const hasGreegree = wearsMonkeyGreegree(st);
    let best: any | null = null, bestImmediate = false, bestReaches = false, bestInRange = false;
    let thrower: any | null = null;
    for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i];
        const h = activeHunterFor(st, p, n, hasGreegree, wild, hunters, hTable, protect, quiet, step, held);
        if (!h) continue;
        // A ranged/magic NPC in range or an adjacent melee NPC can hit immediately and takes precedence over a
        // distant melee NPC that must walk first, even when both fall inside the melee NPC's hunt range.
        const reaches = n.distance <= h.range + 1;
        const immediate = reaches && immediateThreat(n, st, protect);
        if (immediate && n.distance <= h.range && isThrowerTroll(n.id)
            && (!thrower || n.distance < thrower.distance)) thrower = n;
        if (!best
            || (immediate && !bestImmediate)
            || (immediate === bestImmediate && ((reaches && !bestReaches) || (reaches === bestReaches && n.distance < best.distance)))) {
            best = n; bestImmediate = immediate; bestReaches = reaches;
            bestInRange = n.distance <= h.range;
        }
    }
    // A rock checks protection at launch. A hunter in the extra warning tile
    // cannot displace an in-range thrower before it can acquire the player.
    if (thrower && !bestInRange) return thrower;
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
    const npcs = st.nearbyNpcs;
    if (!npcs || npcs.length === 0) return null;
    const hTable = hunters ? hunterTableOf(hunters) : null;
    const wild = wildernessLevel(p.worldX, p.worldZ) > 0;
    const hasGreegree = wearsMonkeyGreegree(st);
    const me = Number.isSafeInteger(self) ? 32768 + (self as number) : undefined;
    const attH = hTable ? (attacker.id >= 0 && attacker.id <= hTable.maxId ? hTable.arr[attacker.id] : hunters!.get(attacker.id)) : undefined;
    let best: any | null = null, bestLevel = attH?.level ?? attacker.combatLevel ?? 0;
    for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i];
        if (meleeGap(n, st) > 2) continue;
        const h = hTable ? activeHunterFor(st, p, n, hasGreegree, wild, hunters!, hTable, protect, quiet) : null;
        const attackingMe = me !== undefined && n.targetIndex === me && !npcDead(n, st) && n.reachable !== false && attackableNpc(n);
        if ((!h && !attackingMe) || protect(n, st) !== PROTECT_MELEE) continue;
        // The stationary guards flank the plateau path. Mere proximity must not drop missile
        // protection while rocks are being thrown. A guard actually attacking still competes.
        if (!attackingMe && (n.id === 1097 || n.id === 1098) && isThrowerTroll(attacker.id)) continue;
        if (h && !hasGreegree && scorpionContact(st, p, n, attacker)) return n;
        const level = h?.level ?? n.combatLevel ?? 0;
        if (level > bestLevel) { best = n; bestLevel = level; }
    }
    return best;
}

const isAttackText = (text: unknown): boolean => text === 'Attack' || (typeof text === 'string' && /^Attack$/i.test(text));

export function findAttackerNpc(st: any, me: number | undefined, ignoreNpcIndex?: number | null, protect?: PrayerGuardOptions['protect']): any | null {
    if (me === undefined) return null;
    const npcs = st.nearbyNpcs;
    if (!npcs || npcs.length === 0) return null;
    let best: any | null = null, bestImmediate = false;
    for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i];
        if (n.targetIndex !== me || n.index === ignoreNpcIndex || npcDead(n, st)) continue;
        if (n.reachable === false && (!protect || protect(n, st) === PROTECT_MELEE)) continue;
        const ops = n.optionsWithIndex;
        let canAtk = false;
        if (ops) for (let k = 0; k < ops.length; k++) if (isAttackText(ops[k].text)) { canAtk = true; break; }
        if (!canAtk) continue;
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

export function assessThreat(st: any, p: any, self: unknown, o: ThreatOptions & Pick<PrayerGuardOptions, 'players'>, hit: boolean, ignoreNpcIndex?: number | null, skipNpcScan = false): ThreatAssessment {
    if (o.protect === false) return { threatNow: false, rival: null, npc: null };
    const rival = rivalPlayer(st, p, self, o.players);
    if (skipNpcScan) return { threatNow: Boolean(rival || hit), rival, npc: null };
    const me = Number.isSafeInteger(self) ? 32768 + (self as number) : undefined;
    const attacker = findAttackerNpc(st, me, ignoreNpcIndex, o.protect);
    // An adjacent heavy melee hunter beats a distant ranged attacker so Monkey Guards do not hit through Protect from Missiles,
    // even when a weak spider/snake is closer in nearestHunter.
    const adjacentHeavyMelee = !rival && !!attacker && o.protect && o.protect(attacker, st) !== PROTECT_MELEE
        ? strongestAdjacentMeleeHunter(st, p, self, o.hunters, o.protect, attacker, o.quiet)
        : null;
    // An attacker that cannot reach the player in the next tick is no reason for a prayer yet.
    const near = attacker && canHitSoon(attacker, st, o.protect, o.step, o.held) ? attacker : null;
    const hunter = (rival || adjacentHeavyMelee || near) ? null : nearestHunter(st, p, o.hunters, o.protect, o.quiet, o.step, o.held);
    // A player that attacks comes first, then an NPC that attacks, then a player that can attack.
    const npc = rival?.attacks ? null : (adjacentHeavyMelee ?? near ?? hunter);
    // A hit without an NPC that can hit next: with the attacker in view and out of reach, the danger is past.
    return { threatNow: Boolean(npc || rival || (hit && !attacker)), rival, npc, attacks: npc !== null && (npc === attacker || npc === adjacentHeavyMelee) };
}

/**
 * The NPCs that a pulse of Protect from Melee can cover: each has the player as its target and stands in reach, and hits with
 * melee. Null when another NPC can hit too, or when one attacks from a distance: the prayer then stays on. Outside the
 * multi-combat zones a second NPC does not attack a player in a fight (npc_combat.rs2 npc_check_notcombat).
 */
export function pulseAttackers(st: any, p: any, self: unknown, o: ThreatOptions): { index: number; id: number }[] | null {
    if (!Number.isSafeInteger(self)) return null;
    const me = 32768 + (self as number), hTable = o.hunters ? hunterTableOf(o.hunters) : null;
    const wild = wildernessLevel(p.worldX, p.worldZ) > 0, greegree = wearsMonkeyGreegree(st);
    const out: { index: number; id: number }[] = [];
    let other = false;
    for (const n of st?.nearbyNpcs ?? []) {
        const mine = n.targetIndex === me && !npcDead(n, st) && attackableNpc(n) && n.reachable !== false && canHitSoon(n, st, o.protect, o.step);
        if (!mine && !(hTable && activeHunterFor(st, p, n, greegree, wild, o.hunters!, hTable, o.protect, o.quiet, o.step))) continue;
        if (!mine) { other = true; continue; }
        if (o.protect && o.protect(n, st) !== PROTECT_MELEE) return null;
        out.push({ index: n.index, id: n.id });
    }
    return out.length && !(other && isMulti(p.level ?? 0, p.worldX, p.worldZ)) ? out : null;
}

/**
 * The NPCs that swing at the player in this tick: the player is their target and they show an animation. A melee hit lands
 * in the tick of its animation. Undefined for an unknown player slot.
 */
export function swungNpcs(st: any, self: unknown): number[] | undefined {
    if (!Number.isSafeInteger(self) || (self as number) < 0) return undefined;
    const me = 32768 + (self as number), out: number[] = [];
    for (const n of st?.nearbyNpcs ?? []) if (n.targetIndex === me && (n.animId ?? -1) >= 0) out.push(n.index);
    return out;
}

/** The sum of the max hits of the NPCs that can hit the player in the next tick, `npc` first. Undefined when `npc` has no known max hit. */
export function incomingMaxHit(st: any, self: unknown, npc: any, o: ThreatOptions): number | undefined {
    // The table has the melee hit of a dragon, not its breath.
    const hitOf = (n: any): number => Math.max(o.npcThreats?.get(n?.id)?.maxHit ?? 0, unshieldedBreath(n, st));
    const first = hitOf(npc);
    if (!first) return undefined;
    const me = Number.isSafeInteger(self) ? 32768 + (self as number) : undefined;
    let sum = first;
    if (me !== undefined) for (const n of st?.nearbyNpcs ?? []) {
        if (n.index === npc.index || n.targetIndex !== me || npcDead(n, st) || !attackableNpc(n) || !canHitSoon(n, st, o.protect, o.step, o.held)) continue;
        sum += hitOf(n);
    }
    return sum;
}

export const attackableNpc = (n: any): boolean => {
    const ops = n?.optionsWithIndex;
    if (!Array.isArray(ops)) return true;
    for (let i = 0; i < ops.length; i++) if (isAttackText(ops[i].text)) return true;
    return false;
};

export function findDamageSourceNpc(st: any, selfSlot: unknown): any | undefined {
    if (!Number.isSafeInteger(selfSlot)) return undefined;
    const me = 32768 + (selfSlot as number);
    return (st?.nearbyNpcs ?? []).find((n: any) => n.targetIndex === me && !npcDead(n, st) && attackableNpc(n));
}

export function damageSourceName(st: any, p: any, selfSlot: unknown): string {
    const by = findDamageSourceNpc(st, selfSlot);
    return by?.name ?? (wildernessLevel(p.worldX, p.worldZ) > 0 ? 'player' : 'unknown');
}
