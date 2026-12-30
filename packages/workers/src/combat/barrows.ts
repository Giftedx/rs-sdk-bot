import type { NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import { finish, openBot } from '../../../core/src/bot';
import { hpFloorOf } from '../../../core/src/hp-floor';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { holdSessionEater } from '../../../core/src/sustain';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { isStopFilePresent } from '../stop';
import { countById } from '../../../core/src/inventory-count';
import { findAttackOp } from './tick-combat';
import type { CombatSession } from './types';

// The Barrows: six crypts, the tunnels under them and the chest. The rules are those of the server scripts in
// vendor/rs-sdk/server/content/scripts/minigames/game_barrows. The server sends both run variables to the client.
export const BARROWS_VARP = 452;
export const BARROWS_KILLS_VARP = 453;

type Tile = { x: number; z: number };
export type Brother = 'ahrim' | 'dharok' | 'guthan' | 'karil' | 'torag' | 'verac';
export const BROTHERS: readonly Brother[] = ['ahrim', 'dharok', 'guthan', 'karil', 'torag', 'verac'];

const SURFACE = { x: 3520, z: 3264 };
const UNDER = { x: 3520, z: 9664 };

const PROTECT_MAGIC = 12;
const PROTECT_MISSILES = 13;
const PROTECT_MELEE = 14;

/** dig: the zone of the hill (barrows_crypts.rs2). crypt: where the dig lands, on level 3. A melee brother has Magic 1,
 *  so any spell hits him, and his armour stops arrows. Ahrim and Karil are the other way round. */
export const BROTHER_DATA: Record<Brother, { npc: number; dig: readonly [number, number, number, number]; crypt: Tile; protect: number; spell: boolean; eatAt: number }> = {
    ahrim: { npc: 2025, dig: [42, 22, 47, 28], crypt: { x: 37, z: 39 }, protect: PROTECT_MAGIC, spell: false, eatAt: 50 },
    dharok: { npc: 2026, dig: [52, 31, 57, 36], crypt: { x: 36, z: 54 }, protect: PROTECT_MELEE, spell: true, eatAt: 65 },
    guthan: { npc: 2027, dig: [54, 16, 60, 20], crypt: { x: 14, z: 40 }, protect: PROTECT_MELEE, spell: true, eatAt: 50 },
    karil: { npc: 2028, dig: [43, 9, 49, 15], crypt: { x: 26, z: 20 }, protect: PROTECT_MISSILES, spell: false, eatAt: 50 },
    torag: { npc: 2029, dig: [32, 17, 36, 20], crypt: { x: 48, z: 19 }, protect: PROTECT_MELEE, spell: true, eatAt: 50 },
    verac: { npc: 2030, dig: [35, 31, 39, 36], crypt: { x: 58, z: 42 }, protect: PROTECT_MELEE, spell: true, eatAt: 50 },
};

/** The prayer points of the altar pay for the brothers that hit hardest, so those come first. */
export const BROTHER_ORDER: readonly Brother[] = ['dharok', 'karil', 'verac', 'guthan', 'torag', 'ahrim'];

const MONSTERS: ReadonlySet<number> = new Set([2031, 2032, 2033, 2034, 2035, 2036, 2037]);
const BROTHER_NPCS: ReadonlySet<number> = new Set(BROTHERS.map(b => BROTHER_DATA[b].npc));

export interface BarrowsRun {
    /** Whose sarcophagus hides the tunnel. Null before the first dig of an account. */
    tunnel: Brother | null;
    ladder: Room | null;
    locked: ReadonlySet<Edge>;
    collapsing: boolean;
    puzzleSolved: boolean;
    killed: ReadonlySet<Brother>;
    /** The number that a chest roll goes up to: the levels of all kills, and 2 for each brother. */
    potential: number;
    kills: number;
}

export type Room = 'a' | 't' | 'c' | 'l' | 'chest' | 'r' | 'g' | 'b' | 'i';
export const EDGES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p'] as const;
export type Edge = (typeof EDGES)[number];
export type TunnelNode = Room | `#${Edge}`;

// Rooms of 12 by 12 tiles, 5 tiles apart, in rows from south to north. The first tile is 9,8 of the map square.
const GRID: readonly (readonly Room[])[] = [['g', 'b', 'i'], ['l', 'chest', 'r'], ['a', 't', 'c']];
const ACROSS: readonly (readonly Edge[])[] = [['n', 'o'], ['i', 'j'], ['d', 'f']];
const UPWARD: readonly (readonly Edge[])[] = [['k', 'l', 'm'], ['c', 'e', 'g']];

/** The two leaves of the door at each end of a passage, as tiles of the map square. */
export const DOORS: Readonly<Record<Edge, Partial<Record<Room, readonly [readonly [number, number], readonly [number, number]]>>>> = {
    a: { a: [[14, 54], [15, 54]], c: [[48, 54], [49, 54]] },
    b: { a: [[8, 47], [8, 48]], g: [[8, 13], [8, 14]] },
    c: { a: [[14, 41], [15, 41]], l: [[14, 37], [15, 37]] },
    d: { a: [[21, 47], [21, 48]], t: [[25, 47], [25, 48]] },
    e: { t: [[31, 41], [32, 41]], chest: [[31, 37], [32, 37]] },
    f: { t: [[38, 47], [38, 48]], c: [[42, 47], [42, 48]] },
    g: { c: [[48, 41], [49, 41]], r: [[48, 37], [49, 37]] },
    h: { c: [[55, 47], [55, 48]], i: [[55, 13], [55, 14]] },
    i: { l: [[21, 30], [21, 31]], chest: [[25, 30], [25, 31]] },
    j: { chest: [[38, 30], [38, 31]], r: [[42, 30], [42, 31]] },
    k: { l: [[14, 24], [15, 24]], g: [[14, 20], [15, 20]] },
    l: { chest: [[31, 24], [32, 24]], b: [[31, 20], [32, 20]] },
    m: { r: [[48, 24], [49, 24]], i: [[48, 20], [49, 20]] },
    n: { g: [[21, 13], [21, 14]], b: [[25, 13], [25, 14]] },
    o: { b: [[38, 13], [38, 14]], i: [[42, 13], [42, 14]] },
    p: { g: [[14, 7], [15, 7]], i: [[48, 7], [49, 7]] },
};

const bit = (v: number, n: number) => ((v >>> n) & 1) === 1;

export function decodeRun(barrows: number, kills: number): BarrowsRun {
    const killed = new Set(BROTHERS.filter((_, i) => bit(kills, i)));
    const ladder = (['a', 'c', 'g', 'i'] as const).find((_, i) => bit(barrows, 6 + i));
    return {
        tunnel: BROTHERS.find((_, i) => bit(barrows, i)) ?? null,
        ladder: ladder ?? null,
        locked: new Set(EDGES.filter((_, i) => bit(barrows, 10 + i))),
        collapsing: bit(barrows, 26),
        puzzleSolved: barrows >>> 29 === 3,
        killed,
        potential: ((kills >>> 6) & 0x7ff) + killed.size * 2,
        kills: kills >>> 17,
    };
}

/** The room or the passage (`#` and its door letter) of a tunnel tile. */
export function tunnelNode(p: Tile): TunnelNode | null {
    const x = p.x - UNDER.x;
    const z = p.z - UNDER.z;
    if (x < 0 || x > 63 || z < 0 || z > 63) return null;
    if (z >= 54) return '#a';
    if (z <= 7) return '#p';
    if (x <= 8) return '#b';
    if (x >= 55) return '#h';
    const col = Math.floor((x - 9) / 17);
    const row = Math.floor((z - 8) / 17);
    const inX = (x - 9) % 17 < 12;
    const inZ = (z - 8) % 17 < 12;
    if (inX && inZ) return GRID[row]![col]!;
    if (inZ) return `#${ACROSS[row]![col]!}`;
    if (inX) return `#${UPWARD[row]![col]!}`;
    return null;
}

const near = (node: TunnelNode, locked: ReadonlySet<Edge>): TunnelNode[] =>
    node.startsWith('#')
        ? (Object.keys(DOORS[node.slice(1) as Edge]) as Room[])
        : EDGES.filter(e => !locked.has(e) && (node as Room) in DOORS[e]).map(e => `#${e}` as const);

/** The shortest way through the open doors, without the first node. Null when no way is open. */
export function tunnelRoute(from: TunnelNode, to: Room, locked: ReadonlySet<Edge>): TunnelNode[] | null {
    const back = new Map<TunnelNode, TunnelNode | null>([[from, null]]);
    const queue: TunnelNode[] = [from];
    for (let i = 0; i < queue.length; i++) {
        const at = queue[i]!;
        if (at === to) {
            const path: TunnelNode[] = [];
            for (let n: TunnelNode | null = at; n && n !== from; n = back.get(n) ?? null) path.unshift(n);
            return path;
        }
        for (const next of near(at, locked)) {
            if (back.has(next)) continue;
            back.set(next, at);
            queue.push(next);
        }
    }
    return null;
}

/** The door leaves between a room and a passage. */
export function doorTiles(a: TunnelNode, b: TunnelNode): Tile[] {
    const [edge, room] = a.startsWith('#') ? [a.slice(1) as Edge, b as Room] : [b.slice(1) as Edge, a as Room];
    return (DOORS[edge][room] ?? []).map(([x, z]) => ({ x: UNDER.x + x, z: UNDER.z + z }));
}

/** Six models for each puzzle (barrows_puzzle.rs2): the first is the right answer. */
export function puzzleAnswer(options: readonly { componentId: number; modelId?: number }[]): number | null {
    return options.find(o => o.modelId !== undefined && o.modelId >= 6713 && o.modelId <= 6736 && (o.modelId - 6713) % 6 === 0)?.componentId ?? null;
}

export function nextBrother(run: BarrowsRun, order: readonly Brother[] = BROTHER_ORDER): Brother | null {
    return order.find(b => !run.killed.has(b) && b !== run.tunnel) ?? run.tunnel;
}

const inDig = (b: Brother, p: Tile) => {
    const [x0, z0, x1, z1] = BROTHER_DATA[b].dig;
    const x = p.x - SURFACE.x;
    const z = p.z - SURFACE.z;
    return x >= x0 && x <= x1 && z >= z0 && z <= z1;
};

const cryptOf = (p: Tile): Brother =>
    BROTHERS.toSorted((a, b) => {
        const d = (k: Brother) => Math.max(Math.abs(BROTHER_DATA[k].crypt.x + UNDER.x - p.x), Math.abs(BROTHER_DATA[k].crypt.z + UNDER.z - p.z));
        return d(a) - d(b);
    })[0]!;

export const BARROWS_FOOD = [385, 373, 379] as const;
const SPADE = 952;
/** Prayer potion (4), (3), (2) and (1), then the empty vial. */
const PRAYER_DOSES = [2434, 139, 141, 143] as const;
const SUPPLIES = [562, 556, 554, 558, 560, 565, ...PRAYER_DOSES, 229] as const;
/** One of these in the pack pays the fire runes of the casts. It takes the place of the bow, which needs both hands. */
const FIRE_STAVES = [1387, 1393, 1401] as const;
const WIELD = /^(wield|wear|equip)$/i;
/** Ticks without experience after which the player leaves a tunnel monster: it stands behind a door, or another monster
 *  has the player in single-way combat. */
const STALL_TICKS = 12;
/** How long the player then does not go back to it. */
const PASS_TICKS = 60;
/** The food and the prayer points for one more chest. The points of the altar are gone after the first one: four runs
 *  that began a second chest with 11 to 17 sharks and no points ran out of food before it. */
const CHEST_FOOD = 14;
const CHEST_POINTS = 90;
/** Without food the run leaves below this part of the hitpoints, or at the floor of the session when that is higher. The
 *  escape of the floor ends the job before the bank, so the run has to go first. */
const LEAVE_HP = 0.65;
/** The floor stands back for the teleport out, and for the walk to the bank after it. */
const LEAVE_TICKS = 15;
/** A hit counts as recent for this long (ATTACK_TICKS in hp-floor.ts). */
const HURT_TICKS = 16;
const WALK_HOME_TICKS = 90;

/** The rule for the floor of the session after a run: its own, or none until the bank when the run left without food. */
export const afterRun = (leftAt: number, tick: () => number): (() => boolean) | undefined =>
    leftAt < 0 ? undefined : () => tick() - leftAt <= WALK_HOME_TICKS;

/** Whether the run has to leave. `floor` is the line of the session's floor, 0 when nothing hit the account lately. */
export const mustLeave = (hp: number, base: number, food: number, floor = 0): boolean => food === 0 && hp > 0 && (hp < base * LEAVE_HP || hp <= floor);
/** The prayer points that one fight with Karil takes. He does the most damage of the six, so the others do not get them. */
const KARIL_PRAYER = 48;

/** The points that stay for Karil in the fight with another brother. When he guards the tunnel he comes last, and the
 *  crypts drain all points before that (barrows_prayer_drain in barrows.rs2), so nothing is kept. */
export function prayerReserve(b: Brother, run: Pick<BarrowsRun, 'killed' | 'tunnel'>): number {
    return b === 'karil' || run.killed.has('karil') || run.tunnel === 'karil' ? 0 : KARIL_PRAYER;
}
/** Karil as the brother of the tunnel comes when the crypts have drained all points. Without the prayer he took up to 343
 *  hitpoints, 17 sharks. With it a fight takes this many points: 5 for each 25 ticks of the prayer, and 13 each 30 ticks. */
const KARIL_TUNNEL_POINTS = 90;
const KARIL_FOOD = { prayed: 4, unprayed: 17 } as const;
/** A dose is due below this: one drain of the tunnels takes 13 and turns the prayer off at 0. */
const DOSE_BELOW = 18;

/** Whether a prayer dose is due in the fight with `b`. The potion is for Karil in the tunnel only: from the others the
 *  same hitpoints cost less in sharks. */
export function doseDue(b: Brother, run: Pick<BarrowsRun, 'tunnel'>, points: number): boolean {
    return b === 'karil' && run.tunnel === 'karil' && points < DOSE_BELOW;
}

/** Whether the pack covers Karil in the tunnel. If not, the chest opens without him. */
export function tunnelFits(run: Pick<BarrowsRun, 'killed' | 'tunnel'>, have: { points: number; doses: number; perDose: number; food: number }): boolean {
    if (run.tunnel !== 'karil' || run.killed.has('karil')) return true;
    return have.food >= (have.points + have.doses * have.perDose >= KARIL_TUNNEL_POINTS ? KARIL_FOOD.prayed : KARIL_FOOD.unprayed);
}
const CAST_TICKS = 5;

export interface BarrowsOptions {
    chests: number;
    cap: number;
    stop?: () => boolean;
    /** The spell for the four melee brothers, as `magic:<component>`. */
    spell?: string;
    /** Kill what the doors bring until a chest roll can go this high. A death rune roll is 631 to 755. */
    potential?: number;
    /** Doors to open for the last brother before the chest is opened without him. */
    maxOpens?: number;
}

export interface BarrowsChest {
    ticks: number;
    brothers: number;
    potential: number;
    opens: number;
    foods: number;
    hpLost: number;
    loot: Record<number, number>;
}

/** Chests from the six hills until the count, the supplies or the time end. The caller stages and goes home. */
export async function runBarrows(s: CombatSession, o: BarrowsOptions) {
    if (!Number.isSafeInteger(o.chests) || o.chests < 1 || !Number.isSafeInteger(o.cap) || o.cap < 1) throw Error('barrows: invalid chests or cap');
    const spell = o.spell ?? 'magic:fire_bolt';
    const wantPotential = o.potential ?? 755;
    const maxOpens = o.maxOpens ?? 40;
    const sess = s as Session;
    const eatHold = holdSessionEater(s.sdk);
    const st = () => s.sdk.getState();
    const me = () => st()?.player;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const baseHp = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0;
    const inv = () => s.sdk.getInventory();
    const vars = () => (s.client as { var?: ArrayLike<number> } | undefined)?.var;
    const run = () => decodeRun(vars()?.[BARROWS_VARP] ?? 0, vars()?.[BARROWS_KILLS_VARP] ?? 0);
    const own = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const p0 = me();
    if (!p0) throw Error('barrows: player state unknown');
    if (!vars()) throw Error('barrows: the client variables are not readable');
    if (!inv().some(i => i.id === SPADE)) throw Error('barrows: no spade in the pack');
    const initialRetaliate = st()?.autoRetaliateEnabled;
    let ended = false;
    void s.ended.then(() => {
        ended = true;
    });
    const start = s.tick();
    const runes0 = SUPPLIES.map(id => countById(inv(), id));
    const alive = () => {
        const p = me();
        return !ended && !!p && !p.isDead && p.lifeId === p0.lifeId && hp() > 0;
    };
    let reason = '';
    let leaving = '';
    const over = () => !alive() || !!reason || !!o.stop?.() || s.tick() - start >= o.cap;
    let hpMin = hp();
    let lastHp = hp();
    let hpLost = 0;
    let foods = 0;
    let opens = 0;
    let chestStart = s.tick();
    let failure = '';
    const chests: BarrowsChest[] = [];
    const fights: { npc: number; ticks: number; hpLost: number; foods: number; prayed: boolean; killed: boolean }[] = [];
    let leftAt = -1;
    let hurtAt = -Infinity;
    const floor = hpFloorOf(s);
    const checkLeave = () => {
        if (leftAt >= 0) return;
        if (hp() < lastHp) hurtAt = s.tick();
        if (!mustLeave(hp(), baseHp(), foodCount(), s.tick() - hurtAt <= HURT_TICKS ? floor?.line().floor : 0)) return;
        leftAt = s.tick();
        reason ||= 'out of food';
    };
    const off = s.onTick(() => {
        const v = hp();
        checkLeave();
        if (v < lastHp) hpLost += lastHp - v;
        lastHp = v;
        hpMin = Math.min(hpMin, v);
    });
    // The floor asks this before it acts, and its tick comes before that of the run: the decision to leave falls here.
    floor?.configure({
        plannedLowHp: () => {
            checkLeave();
            return leftAt >= 0 && s.tick() - leftAt <= ((me()?.worldZ ?? 0) > 9000 ? LEAVE_TICKS : WALK_HOME_TICKS);
        },
    });
    const points = () => st()?.prayers?.prayerPoints ?? 0;
    const praying = (i: number) => !!st()?.prayers?.activePrayers?.[i];
    const setPrayer = async (want: number | null) => {
        for (const i of [PROTECT_MAGIC, PROTECT_MISSILES, PROTECT_MELEE]) {
            if (i !== want && praying(i)) await s.sdk.sendTogglePrayer(i);
        }
        if (want !== null && points() > 0 && !praying(want)) await s.sdk.sendTogglePrayer(want);
    };
    const mayPray = (b: Brother) => points() > prayerReserve(b, run());
    const food = () => inv().find(i => (BARROWS_FOOD as readonly number[]).includes(i.id));
    const foodCount = () => inv().filter(i => (BARROWS_FOOD as readonly number[]).includes(i.id)).length;
    let ateAt = -99;
    const eatBelow = async (below: number) => {
        const row = food();
        if (hp() >= below || !row || s.tick() - ateAt < 3) return false;
        ateAt = s.tick();
        foods++;
        await s.sdk.sendUseItem(row.slot, 1);
        return true;
    };
    const potion = () => inv().filter(i => (PRAYER_DOSES as readonly number[]).includes(i.id)).sort((a, b) => b.id === 2434 ? -1 : a.id === 2434 ? 1 : b.id - a.id)[0];
    const doses = () => inv().reduce((n, i) => { const at = PRAYER_DOSES.indexOf(i.id as never); return at < 0 ? n : n + PRAYER_DOSES.length - at; }, 0);
    const perDose = Math.floor((s.sdk.getSkill('Prayer')?.baseLevel ?? 1) / 4) + 7;
    const drink = async () => {
        const row = potion();
        if (!row || s.tick() - ateAt < 3) return false;
        const before = points();
        ateAt = s.tick();
        await s.sdk.sendUseItem(row.slot, row.optionsWithIndex.find(v => /^drink$/i.test(v.text))?.opIndex ?? 1);
        await waitUntil(s, () => points() > before || !alive(), { timeoutTicks: 4 });
        return true;
    };
    const targetsMe = (n: NearbyNpc) => Number.isInteger(own) && n.targetIndex === 32768 + own!;
    const attackers = (ids: ReadonlySet<number>) =>
        (st()?.nearbyNpcs ?? []).filter(n => ids.has(n.id) && n.hp !== 0 && targetsMe(n)).sort((a, b) => a.distance - b.distance);

    const worn = () => s.sdk.getEquipment().find(i => i.slot === 3)?.id;
    const bow = worn();
    const staff = inv().find(i => (FIRE_STAVES as readonly number[]).includes(i.id))?.id;
    const shield = inv().find(i => /shield/i.test(i.name))?.id;
    const ammoLeft = () => s.sdk.getEquipment().find(i => i.slot === 13)?.count ?? 0;
    const ammo0 = ammoLeft();
    const ammo = s.sdk.getEquipment().find(i => i.slot === 13)?.id;
    const setRapid = async () => {
        const rapid = st()?.combatStyle?.styles.find(v => /rapid/i.test(v.name));
        if (ammo0 > 0 && rapid && st()?.combatStyle?.currentStyle !== rapid.index) await s.sdk.sendSetCombatStyle(rapid.index);
    };
    const wield = async (id: number | undefined) => {
        const row = id === undefined || worn() === id ? undefined : inv().find(i => i.id === id);
        if (!row) return;
        await s.sdk.sendUseItem(row.slot, row.optionsWithIndex.find(v => WIELD.test(v.text))?.opIndex ?? 2);
        await waitUntil(s, () => worn() === id || !alive(), { timeoutTicks: 3 });
        if (id === bow) await setRapid();
        // The bow takes both hands. With the staff the shield goes back on.
        const guard = id === staff && shield !== undefined ? inv().find(i => i.id === shield) : undefined;
        if (guard) {
            await s.sdk.sendUseItem(guard.slot, guard.optionsWithIndex.find(v => WIELD.test(v.text))?.opIndex ?? 2);
            await waitUntil(s, () => !inv().some(i => i.id === shield) || !alive(), { timeoutTicks: 3 });
        }
    };
    const passed = new Map<number, number>();

    const fight = async (first: NearbyNpc) => {
        const brother = BROTHERS.find(b => BROTHER_DATA[b].npc === first.id);
        const data = brother ? BROTHER_DATA[brother] : null;
        const began = s.tick();
        const lost0 = hpLost;
        const foods0 = foods;
        const prayed = !!brother && mayPray(brother);
        const xp = () => (st()?.skills ?? []).reduce((n, k) => n + k.experience, 0);
        let lastXp = xp();
        let acted = -99;
        let gained = -99;
        let killed = false;
        await wield(data?.spell ? staff : bow);
        while (!over()) {
            const npc = (st()?.nearbyNpcs ?? []).find(n => n.index === first.index && n.id === first.id);
            if (!npc) break;
            if (npc.hp === 0) {
                killed = true;
                await waitTicks(s, 1);
                continue;
            }
            if (!data && s.tick() - Math.max(began, gained) >= STALL_TICKS) {
                passed.set(first.index, s.tick());
                break;
            }
            const drank = !!brother && doseDue(brother, run(), points()) && hp() > data!.eatAt && await drink();
            await setPrayer(data && mayPray(brother!) ? data.protect : null);
            const ate = drank || await eatBelow(data ? (praying(data.protect) ? 45 : data.eatAt) : 45);
            if (xp() > lastXp) {
                lastXp = xp();
                gained = s.tick();
                if (!data?.spell) acted = s.tick();
            }
            // A click on an open fight keeps it; the swing or cast itself waits for the weapon.
            if (data?.spell && !ate && s.tick() - acted >= CAST_TICKS) {
                const xp0 = xp();
                const sent = s.tick();
                await s.direct({ type: 'spellOnNpc', npcIndex: npc.index, spellComponent: componentId(spell), reason: 'barrows brother' });
                await waitUntil(s, () => xp() > xp0 || !alive(), { timeoutTicks: 3 });
                if (xp() > xp0) acted = s.tick() - 1;
                else if (s.tick() - began > 40 && s.tick() - sent >= 3 && fights.length === 0 && acted < 0) throw Error('barrows: the spell does not start');
                lastXp = xp();
                continue;
            }
            if (!data?.spell && (ate || s.tick() - acted >= 8)) {
                const op = findAttackOp(npc);
                if (op !== undefined) await s.sdk.sendInteractNpc(npc.index, op);
                acted = s.tick();
            }
            await waitTicks(s, 1);
        }
        if (brother) {
            killed = await waitUntil(s, () => run().killed.has(brother) || !!reason || !alive(), { timeoutTicks: 4 });
            await setPrayer(null);
        }
        fights.push({ npc: first.id, ticks: s.tick() - began, hpLost: hpLost - lost0, foods: foods - foods0, prayed, killed });
        console.log('BARROWS fight ' + JSON.stringify({ t: s.tick() - start, ...fights.at(-1), hp: hp(), points: points() }));
        return killed;
    };

    const locAt = (tiles: readonly Tile[], option: RegExp) =>
        (st()?.nearbyLocs ?? [])
            .filter(l => tiles.some(t => t.x === l.x && t.z === l.z) && l.optionsWithIndex.some(v => option.test(v.text)))
            .sort((a, b) => a.distance - b.distance)[0];
    const locNamed = (name: RegExp, option: RegExp) =>
        (st()?.nearbyLocs ?? []).filter(l => name.test(l.name) && l.optionsWithIndex.some(v => option.test(v.text))).sort((a, b) => a.distance - b.distance)[0];
    const useLoc = async (l: NonNullable<ReturnType<typeof locNamed>>, option: RegExp) => {
        await s.sdk.sendInteractLoc(l.x, l.z, l.id, l.optionsWithIndex.find(v => option.test(v.text))!.opIndex);
    };

    const surface = async () => {
        const b = nextBrother(run()) ?? BROTHER_ORDER[0]!;
        const here = me()!;
        if (!inDig(b, { x: here.worldX, z: here.worldZ })) {
            const [x0, z0, x1, z1] = BROTHER_DATA[b].dig;
            const to = { x: SURFACE.x + Math.floor((x0 + x1) / 2), z: SURFACE.z + Math.floor((z0 + z1) / 2) };
            await setPrayer(null);
            await walkPath(await sessionWalker(sess), [{ ...to, tol: 1 }], { maxTicks: 300, stop: () => over() || (!!me() && inDig(b, { x: me()!.worldX, z: me()!.worldZ })) });
        }
        const p = me();
        if (!p || !inDig(b, { x: p.worldX, z: p.worldZ })) return;
        await eatBelow(baseHp() - 25);
        const spade = inv().find(i => i.id === SPADE);
        if (!spade) throw Error('barrows: the spade is gone');
        await s.sdk.sendUseItem(spade.slot, spade.optionsWithIndex.find(v => /dig/i.test(v.text))?.opIndex ?? 1);
        await waitUntil(s, () => me()?.level === 3 || !alive(), { timeoutTicks: 8 });
    };

    const crypt = async () => {
        const p = me()!;
        const b = cryptOf({ x: p.worldX, z: p.worldZ });
        const risen = attackers(BROTHER_NPCS)[0];
        if (risen) {
            await fight(risen);
            return;
        }
        const r = run();
        const others = BROTHERS.filter(k => k !== r.tunnel);
        const enter = !leaving && b === r.tunnel && others.every(k => r.killed.has(k));
        if (enter || (!leaving && !r.killed.has(b) && b !== r.tunnel)) {
            const box = locNamed(/sarcophagus/i, /search/i);
            if (!box) throw Error('barrows: no sarcophagus in the crypt');
            // His first hit comes with him.
            if (!enter && mayPray(b)) await setPrayer(BROTHER_DATA[b].protect);
            await useLoc(box, /search/i);
            await waitUntil(s, () => attackers(BROTHER_NPCS).length > 0 || !!st()?.dialog?.isOpen || over(), { timeoutTicks: 14 });
            if (!enter) return;
            for (let i = 0; i < 12 && me()?.level === 3 && !over(); i++) {
                const d = st()?.dialog;
                if (d?.isOpen) {
                    const yes = d.options.find(v => /fearless/i.test(v.text));
                    if (yes) await s.sdk.clickDialogByText(/fearless/i);
                    else await s.sdk.sendClickDialog(0);
                }
                await waitTicks(s, 1);
            }
            return;
        }
        const stairs = locNamed(/staircase/i, /climb-up/i);
        if (!stairs) throw Error('barrows: no staircase in the crypt');
        await useLoc(stairs, /climb-up/i);
        await waitUntil(s, () => me()?.level === 0 || !alive(), { timeoutTicks: 14 });
    };

    const node = () => {
        const p = me();
        return p && p.level === 0 ? tunnelNode({ x: p.worldX, z: p.worldZ }) : null;
    };
    let lost = 0;
    /** Go through the door between two nodes. Each opened door can bring a brother or a monster. */
    const throughDoor = async (from: TunnelNode, to: TunnelNode) => {
        const door = locAt(doorTiles(from, to), /open/i);
        if (!door) {
            // The outer passages are longer than the view. Each leaf lies on the passage side of its door.
            const leaf = doorTiles(from, to)[0]!;
            const at = s.tick();
            const r = await walkPath(await sessionWalker(sess), [{ ...leaf, tol: 2 }], { maxTicks: 60, stop: () => over() || attackers(BROTHER_NPCS).length > 0 || !!locAt(doorTiles(from, to), /open/i) });
            if (!r.ok && s.tick() - at <= 1 && ++lost > 20) throw Error(`barrows: no way to the door ${leaf.x},${leaf.z}: ${r.detail}`);
            return false;
        }
        lost = 0;
        await useLoc(door, /open/i);
        const puzzle = () => (st()?.interface?.isOpen ? puzzleAnswer(st()!.interface!.options) : null);
        await waitUntil(s, () => node() !== from || puzzle() !== null || attackers(BROTHER_NPCS).length > 0 || over(), { timeoutTicks: 40 });
        const answer = puzzle();
        if (answer !== null) {
            await s.sdk.sendClickComponent(answer);
            await waitUntil(s, () => run().puzzleSolved || !alive(), { timeoutTicks: 5 });
            return false;
        }
        if (node() === from) return false;
        opens++;
        return true;
    };

    const tunnels = async () => {
        const brother = attackers(BROTHER_NPCS)[0];
        if (brother) {
            await fight(brother);
            return;
        }
        const r = run();
        const at = node();
        if (!at) throw Error('barrows: position is not in the tunnels');
        if (r.collapsing) {
            if (!r.ladder) throw Error('barrows: no ladder chamber');
            const way = tunnelRoute(at, r.ladder, r.locked);
            if (!way) throw Error('barrows: no open way to the ladder');
            if (way.length) {
                await throughDoor(at, way[0]!);
                return;
            }
            const ladder = locNamed(/ladder/i, /climb-up/i);
            if (!ladder) throw Error('barrows: no ladder in its chamber');
            await useLoc(ladder, /climb-up/i);
            await waitUntil(s, () => me()?.level === 3 || !alive(), { timeoutTicks: 14 });
            return;
        }
        const monster = attackers(MONSTERS).find(n => s.tick() - (passed.get(n.index) ?? -PASS_TICKS) >= PASS_TICKS);
        if (monster && r.potential < wantPotential) {
            await fight(monster);
            return;
        }
        await eatBelow(55);
        const ready = !tunnelFits(r, { points: points(), doses: doses(), perDose, food: foodCount() }) || (r.killed.size === 6 && r.potential >= wantPotential) || opens >= maxOpens;
        const way = tunnelRoute(at, 'chest', r.locked);
        if (!way) throw Error('barrows: no open way to the chest');
        if (way.length === 0) {
            if (!ready) {
                // Out through the door again: the opened door is what brings him.
                const out = near(at, r.locked)[0]!;
                await throughDoor(at, out);
                return;
            }
            const before = new Map<number, number>();
            for (const i of inv()) before.set(i.id, (before.get(i.id) ?? 0) + i.count);
            const chest = locNamed(/chest/i, /open|search/i);
            if (!chest) throw Error('barrows: no chest in its room');
            await useLoc(chest, /open|search/i);
            if (!(await waitUntil(s, () => run().collapsing || !alive(), { timeoutTicks: 6 }))) return;
            await waitTicks(s, 1);
            const loot: Record<number, number> = {};
            for (const i of inv()) loot[i.id] = (loot[i.id] ?? 0) + i.count;
            for (const id of Object.keys(loot).map(Number)) {
                loot[id]! -= before.get(id) ?? 0;
                if (loot[id]! <= 0) delete loot[id];
            }
            const done = chests.reduce((n, c) => ({ foods: n.foods + c.foods, hpLost: n.hpLost + c.hpLost }), { foods: 0, hpLost: 0 });
            chests.push({ ticks: s.tick() - chestStart, brothers: r.killed.size, potential: r.potential, opens, foods: foods - done.foods, hpLost: hpLost - done.hpLost, loot });
            console.log('BARROWS chest ' + JSON.stringify(chests.at(-1)));
            chestStart = s.tick();
            opens = 0;
            // The ladder leads to a crypt and its staircase to the hills: the trip home starts there.
            if (chests.length >= o.chests) leaving = 'chests met';
            else if (foodCount() < CHEST_FOOD) leaving = 'food low';
            // The potion is for Karil alone, so it does not count.
            else if (points() < CHEST_POINTS) leaving = 'prayer low';
            return;
        }
        await throughDoor(at, way[0]!);
    };

    try {
        if (initialRetaliate) {
            // A swing between two casts would delay the next cast.
            await s.direct({ type: 'clickComponent', componentId: 151, reason: 'barrows chooses its attacks' });
            await waitUntil(s, () => st()?.autoRetaliateEnabled === false, { timeoutTicks: 8 });
        }
        await setRapid();
        while (!over()) {
            const p = me()!;
            const t0 = s.tick();
            if (p.level === 3) await crypt();
            else if (p.worldZ > 9000) await tunnels();
            else if (leaving) reason = leaving;
            else await surface();
            if (s.tick() === t0) await waitTicks(s, 1);
        }
        if (!reason) reason = o.stop?.() ? 'stopped' : !alive() ? 'life lost' : 'cap';
    } catch (e) {
        failure = String(e);
    } finally {
        off();
        eatHold.release();
        // The floor gets its own rule back. A run that left without food keeps it away until the bank.
        floor?.configure({ plannedLowHp: afterRun(leftAt, () => s.tick()) });
        if (alive()) {
            await setPrayer(null);
            if (initialRetaliate) await s.direct({ type: 'clickComponent', componentId: 150, reason: 'restore auto-retaliate' });
        }
    }
    const loot: Record<number, number> = {};
    for (const c of chests) for (const [id, n] of Object.entries(c.loot)) loot[Number(id)] = (loot[Number(id)] ?? 0) + n;
    // What the casts and the ghasts of the swamp took; the runes of the chests are in the loot.
    const supplies: Record<number, number> = {};
    SUPPLIES.forEach((id, i) => {
        const used = countById(inv(), id) - (loot[id] ?? 0) - runes0[i]!;
        if (used) supplies[id] = used;
    });
    return { ok: !failure && alive() && chests.length > 0, ammo, supplies, drops: loot, chests, fights, loot, foods, hpMin, hpLost, reason, failure, ammoUsed: ammo0 - ammoLeft(), run: { ...run(), killed: [...run().killed], locked: [...run().locked] }, ticks: s.tick() - start };
}


/** The Barrows job of the worker and of the command line. STAGED=1 starts on the hills and has no bank trip. */
export async function runBarrowsJob(s: CombatSession, o: { chests: number; cap: number; stop: () => boolean }, env: Record<string, string | undefined>) {
    const run = (stop: () => boolean) =>
        runBarrows(s, {
            chests: o.chests,
            cap: o.cap,
            stop,
            ...(env.SPELL ? { spell: env.SPELL } : {}),
            ...(env.POTENTIAL ? { potential: Number(env.POTENTIAL) } : {}),
            ...(env.MAX_OPENS ? { maxOpens: Number(env.MAX_OPENS) } : {}),
        });
    if (env.STAGED === '1') return run(o.stop);
    const { combatTrip } = await import('./trip-kit');
    return combatTrip(s, 'barrows', tripStop => run(() => tripStop() || o.stop()), { cap: o.cap, stop: o.stop });
}

/** The text of the RESULT line. The controller reads only this line: `units` is its count, and a run without food has to
 *  name the missing supply, or the controller takes it for a defect of the worker. */
export function barrowsResultText(result: { ticks?: number; failure?: string; banked?: boolean; result?: unknown }): string {
    const r = (result.result ?? result) as Partial<Awaited<ReturnType<typeof runBarrows>>>;
    const failure = result.failure ? ` failure=${result.failure}` : '';
    if (!r.chests) return `barrows chests=0${failure}`;
    // The status file cuts the line at 300 characters.
    const missing = r.reason === 'out of food' && !r.chests.length ? 'missing supply: food ' : '';
    return `barrows chests=${r.chests.length} units=${r.chests.length} ${missing}ticks=${result.ticks} per=${r.chests.map(c => c.ticks).join('/')} foods=${r.foods} ammoUsed=${r.ammoUsed} supplies=${JSON.stringify(r.supplies)} hpMin=${r.hpMin} banked=${result.banked ?? '-'} loot=${JSON.stringify(r.loot)} reason=${r.reason}${failure}`;
}

export async function runBarrowsCli(args: readonly string[], env: Record<string, string | undefined> = process.env) {
    const name = args[0];
    if (!name) throw Error('account required');
    let stopped = false;
    const s = await openBot(name, {
        onStop: async () => {
            stopped = true;
        },
    }).catch(e => finish([], false, `login: ${String(e)}`));
    try {
        const result = await runBarrowsJob(s, { chests: Number(env.CHESTS ?? 1), cap: Number(env.CAP ?? args[1] ?? 5000), stop: () => stopped || isStopFilePresent(name) }, env);
        console.log('BARROWS_RESULT ' + JSON.stringify(result));
        await finish([s], result.ok, barrowsResultText(result));
    } catch (e) {
        await finish([s], false, String(e));
    }
}
