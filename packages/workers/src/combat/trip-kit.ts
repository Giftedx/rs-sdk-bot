import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { locWhenShown, waitTicks, waitUntil } from '../../../core/src/ticks';
import { FIRE_STAVES } from '../quest/fire-spells';
import { rechargeAtNatureGrotto } from '../quest/sweep-travel';
import { openBankFast } from '../../../core/src/bank-fast';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { objPack, objPackIds } from '../../../core/src/obj-pack';
import { combatTeleportAllowed, depositObserved, eatBetweenCasts } from './survivability';
import {
    canUseFastBankDirect,
    depositFastOrBot,
    equipBatchFastOrBot,
    rechargeCombatAltarIfLow,
    unequipBatchFastOrBot,
    withdrawFastOrBot,
} from './tick-combat';
import type { CombatSession } from './types';
import { carriedItemId, countById } from '../../../core/src/inventory-count';
import { gameText, messageCursor, type MessageLike } from '../../../core/src/game-messages';
import { holdSessionEater, questFoodDefinitions } from '../../../core/src/sustain';

export { combatTeleportAllowed };

export type CombatKit = { id: number; count: number; slot?: number; native?: string };

const CONTENT = resolve(import.meta.dir, '../../../../vendor/rs-sdk/server/content');
let cachedNativeItemIds: Set<number> | undefined;
let cachedTierRequirements: Map<string, { skill: string; level: number }> | undefined;

function ensureNativeItems(): { byName: ReadonlyMap<string, number>; ids: Set<number> } {
    const byName = objPackIds();
    cachedNativeItemIds ??= new Set(objPack().keys());
    return { byName, ids: cachedNativeItemIds };
}

function tierRequirements(): Map<string, { skill: string; level: number }> {
    if (cachedTierRequirements) return cachedTierRequirements;
    const map = new Map<string, { skill: string; level: number }>();
    for (const f of ['tier1.rs2', 'tier20.rs2', 'tier40.rs2', 'tier50.rs2', 'tier70.rs2']) {
        const text = readFileSync(resolve(CONTENT, 'scripts/levelrequire/scripts', f), 'utf8');
        for (const m of text.matchAll(/\[opheld2,([^\]]+)\]\s*@levelrequire_(attack|defence|ranged)(?:_lower|_and_defence)?\((\d+),/g)) {
            const name = m[1]!;
            if (!map.has(name)) {
                const rawSkill = m[2]!;
                map.set(name, { skill: rawSkill[0]!.toUpperCase() + rawSkill.slice(1), level: Number(m[3]) });
            }
        }
    }
    cachedTierRequirements = map;
    return map;
}

const kitItem = (native: string, count = 1, slot?: number): CombatKit => {
    const id = ensureNativeItems().byName.get(native);
    if (id === undefined) throw Error('native combat item missing ' + native);
    return { id, count, native, ...(slot === undefined ? {} : { slot }) };
};

// Where a combatTrip goes home: the teleport (magic_spells.dbrow levelrequired, runesrequired, tele_coord) and the bank
// it walks to after it. Varrock is the default for every trip.
export const TRIP_HOMES = {
    varrock: { spell: 'magic:varrock_teleport', magic: 25, runes: { lawrune: 1, airrune: 3, firerune: 1 }, square: { x: 3213, z: 3424 }, bank: { x: 3185, z: 3436 } },
    falador: { spell: 'magic:falador_teleport', magic: 37, runes: { lawrune: 1, airrune: 3, waterrune: 1 }, square: { x: 2965, z: 3378 }, bank: { x: 2946, z: 3368 } },
} as const;
export type TripHome = keyof typeof TRIP_HOMES;

const escapeRunes = (home: TripHome = 'varrock') => Object.entries(TRIP_HOMES[home].runes).map(([rune, n]) => kitItem(rune, n));

export const BLUE_KIT: CombatKit[] = [
    kitItem('crossbow', 1, 3),
    kitItem('antidragonbreathshield', 1, 5),
    kitItem('bolt', 500, 13),
    kitItem('dusty_key'),
    ...escapeRunes(),
    kitItem('shark', 6),
];

export const BLACK_BANK = { x: 2946, z: 3368, level: 0 } as const;
export const BLACK_ARROWS = ['bronze_arrow', 'iron_arrow', 'steel_arrow', 'mithril_arrow', 'adamant_arrow', 'rune_arrow'] as const;

export function blackKit(arrow: string = 'mithril_arrow', arrows = 700): CombatKit[] {
    if (!(BLACK_ARROWS as readonly string[]).includes(arrow) || !Number.isSafeInteger(arrows) || arrows < 100 || arrows > 5000) {
        throw Error('black dragon kit: an arrow of ' + BLACK_ARROWS.join(', ') + ' and 100 to 5000 of it');
    }
    return [kitItem('magic_shortbow', 1, 3), kitItem(arrow, arrows, 13), kitItem('dusty_key'), ...escapeRunes(), kitItem('shark', 6)];
}

export const BLACK_KIT: CombatKit[] = blackKit();

/** The blue dragon camp with the magic shortbow (runRangedCamp takes any arrow in ARROWS with it). The bow is
 *  two-handed (bows.obj wearpos2=lefthand), so the anti-dragon shield rides in the pack; the camp wears it for each
 *  loot walk off the safespot. */
export function blueBowKit(arrow: string = 'bronze_arrow', arrows = 500, sharks = 2, home: TripHome = 'varrock', teleportRunes = true): CombatKit[] {
    if (!(BLACK_ARROWS as readonly string[]).includes(arrow) || !Number.isSafeInteger(arrows) || arrows < 100 || arrows > 5000 || !Number.isSafeInteger(sharks) || sharks < 0) {
        throw Error('blue dragon bow kit: an arrow of ' + BLACK_ARROWS.join(', ') + ', 100 to 5000 of it and 0 or more sharks');
    }
    return [
        kitItem('magic_shortbow', 1, 3),
        kitItem('antidragonbreathshield'),
        kitItem(arrow, arrows, 13),
        kitItem('dusty_key'),
        ...(teleportRunes ? escapeRunes(home) : []),
        ...(sharks ? [kitItem('shark', sharks)] : []),
    ];
}

/** The King Black Dragon camp (runKbdCamp). The bow needs both hands, so Protect from Magic takes the
 *  place of the shield, on the ticks of the breath only. An antifire dose lasts for more than one kill. At Ranged 99 a
 *  mithril arrow hits for 14 and an iron arrow for 12. Lowe in Varrock sells both. */
export function kbdKit(arrow: string = 'iron_arrow', arrows = 700): CombatKit[] {
    if (!(BLACK_ARROWS as readonly string[]).includes(arrow) || !Number.isSafeInteger(arrows) || arrows < 100 || arrows > 5000) {
        throw Error('King Black Dragon kit: an arrow of ' + BLACK_ARROWS.join(', ') + ' and 100 to 5000 of it');
    }
    return [
        kitItem('magic_shortbow', 1, 3),
        kitItem(arrow, arrows, 13),
        kitItem('black_dragonhide_body', 1, 4),
        kitItem('black_dragonhide_chaps', 1, 7),
        kitItem('black_dragon_vambraces', 1, 9),
        kitItem('4dose1antidragon', 2),
        kitItem('4doseprayerrestore'),
        kitItem('3doseantipoison'),
        ...escapeRunes(),
        // A trip of 6 kills takes about 150 to 180 hitpoints.
        kitItem('shark', 8),
    ];
}

export const KBD_KIT: CombatKit[] = kbdKit();

/** One kill beside the dragon with a sword (runKbdOne, STYLE=melee). */
export const KBD_MELEE_KIT: CombatKit[] = [
    kitItem('rune_sword', 1, 3),
    kitItem('antidragonbreathshield', 1, 5),
    kitItem('rune_chainbody', 1, 4),
    kitItem('rune_platelegs', 1, 7),
    kitItem('4dose2antipoison'),
    kitItem('4dose1antidragon'),
    kitItem('4dose2attack'),
    kitItem('4dose2strength'),
    kitItem('4doseprayerrestore', 2),
    ...escapeRunes(),
    kitItem('shark', 12),
];

/** One Barrows chest (runBarrows) from the bank of Canifis: the bow for Ahrim, Karil and the monsters, the staff and the
 *  shield with fire bolts for the four melee brothers. The runes of a Varrock teleport are for an escape only. */
export const BARROWS_KIT: CombatKit[] = [
    kitItem('magic_shortbow', 1, 3),
    kitItem('iron_arrow', 500, 13),
    kitItem('rune_full_helm', 1, 0),
    kitItem('black_dragonhide_body', 1, 4),
    kitItem('black_dragonhide_chaps', 1, 7),
    kitItem('black_dragon_vambraces', 1, 9),
    kitItem('spade'),
    kitItem('staff_of_fire'),
    kitItem('rune_kiteshield'),
    // A chest takes about 80 casts of Fire Bolt.
    kitItem('chaosrune', 200),
    kitItem('airrune', 600),
    kitItem('lawrune'),
    kitItem('firerune'),
    // For Karil in the tunnel (doseDue in barrows.ts).
    kitItem('4doseprayerrestore'),
    kitItem('shark', 20),
];

/** From the bank of Canifis through the gate of Mort Myre and the swamp to the hills. The gate opens after Priest in
 *  Peril, once Nature Spirit is started (quest_druidspirit.rs2). */
const ROTTEN_FOOD = 2959;
/** The point of BARROWS_WAY beside the Nature Grotto. */
const GROTTO_STOP = 2;
/** Below this part of the prayer level a Barrows trip visits the altar. */
const ALTAR_BELOW = 0.9;
const BARROWS_WAY = [[3512, 3480], [3444, 3457], [3425, 3335], [3432, 3292], [3507, 3291], [3565, 3300]] as const;

export function validateCombatKit(kit: readonly CombatKit[]) {
    const { byName, ids } = ensureNativeItems();
    const tiers = tierRequirements();
    const requirements: { skill: string; level: number }[] = [];
    for (const i of kit) {
        if (!ids.has(i.id) || (i.native && byName.get(i.native) !== i.id) || !Number.isSafeInteger(i.count) || i.count < 1) {
            throw Error('invalid native combat kit item ' + i.id);
        }
        if (i.slot === undefined || i.slot === 13 || i.native === 'antidragonbreathshield' || i.native === 'amulet_of_accuracy' || i.native === 'amulet_of_power') continue;
        if (!i.native) throw Error('native equipped item name required ' + i.id);
        const req = tiers.get(i.native);
        if (!req) throw Error('native kit wield handler unsupported ' + i.native);
        requirements.push({ skill: req.skill, level: req.level });
    }
    return requirements;
}

export function combatKitTotals(kit: readonly CombatKit[]): Record<number, number> {
    const out: Record<number, number> = {};
    for (const i of kit) out[i.id] = (out[i.id] ?? 0) + i.count;
    return out;
}

export function combatAssetIssues(before: Record<number, number>, after: Record<number, number>, delta: Record<number, number>) {
    return [...new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(delta)].map(Number))]
        .filter(id => (after[id] ?? 0) - (before[id] ?? 0) !== (delta[id] ?? 0))
        .map(id => ({ id, actual: (after[id] ?? 0) - (before[id] ?? 0), expected: delta[id] ?? 0 }));
}

export async function withdrawFireOwned(s: CombatSession, id: number, amount: number) {
    const n = () => countById(s.sdk.getInventory(), id);
    const before = n();
    const observed = s.bankObservation?.();
    const summary = observed?.items.find(i => i.id === id);
    const item = s.sdk.getState()?.bank.items.find(i => i.id === id);
    if (!summary || !item || summary.count < amount || item.count < amount || summary.count !== item.count) {
        throw Error(`no fire access progress: OWN bank item/count unknown ${id}:${amount}`);
    }
    if (
        !(await s.bot.withdrawItem(item, amount, { asNote: false })).success
        || !(await waitUntil(s, () => n() === before + amount, { timeoutTicks: 10 }))
    ) {
        throw Error(`no fire access progress: OWN withdrawal unobserved ${id}:${amount}`);
    }
}

type CombatPosition = { worldX: number; worldZ: number; level: number };

export const inKbdEntrancePit = (p: CombatPosition | undefined) =>
    !!p && p.level === 0 && p.worldX >= 3008 && p.worldX < 3072 && p.worldZ >= 10240 && p.worldZ < 10304;

export const inNativeKbdLair = (p: CombatPosition | undefined) =>
    !!p && p.level === 0 && p.worldX >= 2688 && p.worldX < 2752 && p.worldZ >= 9792 && p.worldZ < 9856;

export async function leaveKbdEntrancePit(d: {
    position: () => CombatPosition | undefined;
    locs: () => readonly { id: number; x: number; z: number; optionsWithIndex: readonly { text: string; opIndex: number }[] }[];
    interact: (x: number, z: number, id: number, op: number) => Promise<boolean>;
    wait: (test: () => boolean, ticks: number) => Promise<boolean>;
}) {
    if (!inKbdEntrancePit(d.position())) return;
    for (const id of [1816, 1766]) {
        const loc = d.locs().find(l => l.id === id);
        const op = loc?.optionsWithIndex.find(v => (id === 1816 ? /^pull$/i.test(v.text) : /^climb.up$/i.test(v.text)));
        if (!loc || !op) continue;
        const arrived = () =>
            id === 1816
                ? inNativeKbdLair(d.position())
                : !!d.position() && d.position()!.level === 0 && Math.max(Math.abs(d.position()!.worldX - 3017), Math.abs(d.position()!.worldZ - 3849)) <= 3;
        if ((await d.interact(loc.x, loc.z, id, op.opIndex)) && (await d.wait(arrived, 20)) && arrived()) return;
        if (!inKbdEntrancePit(d.position())) throw Error('KBD pit cleanup reached unknown destination');
    }
    throw Error('KBD pit cleanup needs observed lever or climb-out ladder');
}

export async function blueDungeonEntry(io: {
    walk: (x: number, z: number) => Promise<void>;
    interact: (id: number, x: number, z: number, arrived: () => boolean, key?: number) => Promise<void>;
    position: () => { worldX: number; worldZ: number; level: number } | null | undefined;
    settle: () => Promise<void>;
    safe?: { x: number; z: number };
}) {
    const near = (x: number, z: number) => {
        const p = io.position();
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= 3;
    };
    await io.walk(2884, 3397);
    await io.interact(1759, 2884, 3397, () => near(2884, 9797));
    await io.walk(2886, 9817);
    await io.walk(2889, 9831);
    await io.walk(2910, 9830);
    await io.walk(2924, 9803);
    const gateX = io.position()!.worldX;
    await io.interact(
        2623,
        2924,
        9803,
        () => {
            const p = io.position();
            return !!p && p.worldX !== gateX && [2923, 2924].includes(p.worldX) && p.worldZ === 9803;
        },
        1590,
    );
    await io.settle();
    await io.walk(2904, 9803);
    await io.walk(io.safe?.x ?? 2895, io.safe?.z ?? 9792);
}

/** The blue dragon entry in reverse, from the safespot to the Taverley ladder top (2884,3397). From the inside the
 *  dusty key gate opens with a click (jail_doors.rs2 unlock_taverley_jaildoor asks the key only when entering). */
export async function blueDungeonExit(io: Parameters<typeof blueDungeonEntry>[0] & { locAt: (x: number, z: number, name: RegExp) => number | undefined }) {
    const near = (x: number, z: number) => {
        const p = io.position();
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= 3;
    };
    await io.walk(2904, 9803);
    await io.walk(2923, 9803);
    // The gate tile is 2924; the inside is west of it, so the account is out once it stands on 2924 or east of it.
    await io.interact(2623, 2924, 9803, () => {
        const p = io.position();
        return !!p && p.level === 0 && p.worldX >= 2924 && p.worldZ === 9803;
    });
    await io.settle();
    await io.walk(2910, 9830);
    await io.walk(2889, 9831);
    await io.walk(2886, 9817);
    await io.walk(2884, 9798);
    // ladder_from_cellar (knowledge/transports.json: 2884,9797 -> 2884,3397).
    const ladder = io.locAt(2884, 9797, /ladder/i);
    if (ladder === undefined) throw Error('blue dungeon exit ladder missing');
    await io.interact(ladder, 2884, 9797, () => near(2884, 3397));
}

export const BLACK_ALTAR = { id: 410, x: 2925, z: 3483 };
export const BLACK_PRAYER = 50;
export const blackPrayerShort = (points: number, level: number) => points < Math.min(level, BLACK_PRAYER);
export const BLACK_ENTRY: readonly (readonly [number, number])[] = [
    [2893, 9788],
    [2893, 9777],
    [2885, 9769],
    [2878, 9772],
    [2877, 9788],
    [2870, 9797],
    [2860, 9799],
    [2850, 9809],
    [2839, 9814],
    [2835, 9818],
];

export async function blackDragonEntry(io: Parameters<typeof blueDungeonEntry>[0]) {
    await blueDungeonEntry(io);
    for (const [x, z] of BLACK_ENTRY) await io.walk(x, z);
}

export const TELEPORT_TRIES = 6;
export const TELEPORT_WAIT = 8;

export const inVarrockSquare = (p: { worldX: number; worldZ: number; level: number } | null | undefined) =>
    !!p && p.level === 0 && Math.max(Math.abs(p.worldX - 3213), Math.abs(p.worldZ - 3424)) <= 5;

export const inHomeSquare = (home: TripHome, p: { worldX: number; worldZ: number; level: number } | null | undefined) =>
    !!p && p.level === 0 && Math.max(Math.abs(p.worldX - TRIP_HOMES[home].square.x), Math.abs(p.worldZ - TRIP_HOMES[home].square.z)) <= 5;

export async function homeTeleport(s: CombatSession, home: TripHome, stop: () => boolean = () => false) {
    const there = () => inHomeSquare(home, s.sdk.getState()?.player);
    for (let i = 0; i < TELEPORT_TRIES && !there() && !stop(); i++) {
        await s.sdk.sendCloseModal();
        await s.direct({ type: 'clickComponent', componentId: componentId(TRIP_HOMES[home].spell), reason: 'finite combat emergency return' });
        await waitUntil(s, () => there() || stop(), { timeoutTicks: TELEPORT_WAIT });
    }
    return there();
}

export const varrockTeleport = (s: CombatSession, stop: () => boolean = () => false) => homeTeleport(s, 'varrock', stop);

// Staging heal foods, cheapest stock first: [id, HP healed].
export const STAGING_FOODS: readonly (readonly [number, number])[] = [
    [333, 7], // trout
    [329, 9], // salmon
    [361, 10], // tuna
    [379, 12], // lobster
    [365, 13], // bass
    [373, 14], // swordfish
    [385, 20], // shark
];

/** Foods to withdraw to lift hp to floor: cheapest first, each count capped by stock and free slots. */
export function stagingFoodPlan(bank: readonly { id: number; count: number }[], hp: number, floor: number, freeSlots: number, foods = STAGING_FOODS): { id: number; n: number }[] {
    const out: { id: number; n: number }[] = [];
    let need = floor - hp;
    let slots = freeSlots;
    for (const [id, heal] of foods) {
        if (need <= 0 || slots <= 0) break;
        const stock = countById(bank, id);
        const n = Math.min(stock, Math.ceil(need / heal), slots);
        if (n <= 0) continue;
        out.push({ id, n });
        need -= n * heal;
        slots -= n;
    }
    return out;
}

/** The kit after the staging heal ate from the same bank: a food row of `eaten` keeps what `stock` still holds. */
export function kitAfterHeal(kit: readonly CombatKit[], eaten: readonly number[], stock: Readonly<Record<number, number>>): readonly CombatKit[] {
    return kit.flatMap(row => {
        const count = eaten.includes(row.id) ? Math.min(row.count, stock[row.id] ?? 0) : row.count;
        return count > 0 ? [{ ...row, count }] : [];
    });
}

// Both the session HP guard and the worker can eat. Match new game messages
// against pack changes so an unreported loss or deposit cannot count as a meal.
export function tripMeals(read: () => { inventory: readonly { id: number; name: string; count: number }[]; gameMessages?: readonly MessageLike[] }) {
    const initial = read(), cursor = messageCursor(initial.gameMessages);
    const foods = questFoodDefinitions();
    let before = initial.inventory;
    const delta: Record<number, number> = {};
    const observe = () => {
        const { inventory, gameMessages } = read();
        for (const msg of gameText(cursor.next(gameMessages))) {
            if (!/^You eat /i.test(msg.text ?? '')) continue;
            const meal = before.find(i => foods.has(i.id) && countById(before, i.id) > countById(inventory, i.id)
                && (msg.text?.toLowerCase().endsWith(i.name.toLowerCase() + '.') ||
                    ([1891,1893,1895].includes(i.id) && /cake\.$/i.test(msg.text!))));
            if (!meal) continue;
            delta[meal.id] = (delta[meal.id] ?? 0) - 1;
            const next = foods.get(meal.id)?.next;
            if (next !== undefined) delta[next] = (delta[next] ?? 0) + 1;
        }
        before = inventory;
    };
    return { observe, delta };
}

// A blue trip resumes in the camp when the account already stands on (or beside) the safespot inside Taverley Dungeon:
// a walk out to the bank and back to restock a kit it carries costs about 450 ticks (live IronKilt plan-45 rerun).
export function blueTripResumes(
    kind: 'blue' | 'kbd' | 'black' | 'barrows',
    o: { resumeAtSafe?: boolean; safe?: { x: number; z: number } },
    p: { worldX: number; worldZ: number; level: number },
): boolean {
    const safe = o.safe ?? { x: 2895, z: 9792 };
    return kind === 'blue' && !!o.resumeAtSafe && p.level === 0 && p.worldZ > 4000
        && Math.max(Math.abs(p.worldX - safe.x), Math.abs(p.worldZ - safe.z)) <= 3;
}

export async function combatTrip(
    s: CombatSession,
    kind: 'blue' | 'kbd' | 'black' | 'barrows',
    fight: (stopped: () => boolean) => Promise<{ ok: boolean; failure: string }>,
    o: {
        cap: number; stop: () => boolean; kit?: readonly CombatKit[]; home?: TripHome; returnBy?: 'teleport' | 'walk'; safe?: { x: number; z: number };
        /** A blue trip that starts on its safespot fights at once and banks only on the way out (blueTripResumes). */
        resumeAtSafe?: boolean;
        /** King Black Dragon: runs in front of the lever of the lair (antifire, prayer). The trip then does not look for
         *  the dragon, because a fight from the safe tile lets it come. */
        prime?: () => Promise<void>;
        /** True when the fight ended for a logged-out rest: the account stays on its safespot, and the next login resumes there. */
        stay?: () => boolean;
    },
) {
    const home = TRIP_HOMES[o.home ?? 'varrock'];
    // returnBy 'walk': the blue trip walks back out (blueDungeonExit) and reads no teleport runes, for an account that
    // has no runes of its own yet; the other trips always teleport home.
    const walkHome = o.returnBy === 'walk';
    if (walkHome && kind !== 'blue') throw Error('combat trip walks home only from the blue dragons');
    if (!Number.isSafeInteger(o.cap) || o.cap < 1 || o.cap > 10000) throw Error('invalid combat trip cap');
    const sess = s as Session;
    const start = s.tick();
    const state = () => s.sdk.getState();
    const p0 = state()?.player;
    const resumed = !!p0 && blueTripResumes(kind, o, p0);
    if (!p0 || p0.level !== 0 || (p0.worldZ > 4000 && !resumed)) throw Error('combat trip needs a surface bank');
    const initialRetaliate = state()?.autoRetaliateEnabled;
    if (typeof initialRetaliate !== 'boolean') throw Error('combat trip auto-retaliate state unknown');
    let ended = false;
    void s.ended.then(() => {
        ended = true;
    });
    const alive = () => {
        const p = state()?.player;
        return !ended && !!p && !p.isDead && p.lifeId === p0.lifeId && (s.sdk.getSkill('Hitpoints')?.level ?? 0) > 0;
    };
    const over = () => !alive() || o.stop() || s.tick() - start >= o.cap;
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const near = (x: number, z: number, r = 3) => {
        const p = state()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= r;
    };
    const trace: unknown[] = [];
    const mark = (phase: string) => {
        const p = state()?.player;
        const event = { phase, tick: s.tick() - start, position: p && [p.worldX, p.worldZ, p.level], hp: s.sdk.getSkill('Hitpoints')?.level };
        trace.push(event);
        console.log('COMBAT_TRIP ' + JSON.stringify(event));
    };
    let meals: ReturnType<typeof tripMeals> | undefined;
    let stopMeals: (() => void) | undefined;
    const walk = async (x: number, z: number, cleanup = false, until?: () => boolean) => {
        if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) <= 70) {
            await eatBetweenCasts(s, { food: [385], eatAt: 70, timeoutTicks: 5, attempts: 2 });
        }
        mark('walk ' + x + ',' + z);
        const r = await walkPath(await sessionWalker(sess), [{ x, z, tol: 1 }], {
            maxTicks: 500,
            // After the teleport home nothing attacks, and the way to the bank is the way to food.
            stop: () => !alive() || (!escaped && (s.sdk.getSkill('Hitpoints')?.level ?? 0) < 35) || (!cleanup && over()) || !!until?.(),
        });
        if (!r.ok && !until?.()) throw Error('combat route ' + r.detail);
    };
    const open = async () => {
        if (state()?.bank.isOpen && s.bankObservation?.()) return;
        await s.bot.dismissBlockingUI();
        if (state()?.bank.isOpen && !s.bankObservation?.()) {
            await s.sdk.sendCloseModal();
            if (!(await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 8 }))) throw Error('combat stale bank close unobserved');
        }
        const generation = s.bankObservation?.()?.generation ?? -1;
        if (!state()?.bank.isOpen) {
            const booth = state()
                ?.nearbyLocs.filter(l => l.distance <= 3 && /bank|booth|chest/i.test(l.name) && l.optionsWithIndex.some(v => /^bank$|use.quickly/i.test(v.text)))
                .sort((a, b) => a.distance - b.distance)[0];
            const option = booth?.optionsWithIndex.find(v => /^bank$|use.quickly/i.test(v.text));
            // The booths of Canifis are not in the list of nearby locations. Its bankers are.
            const banker = booth ? undefined : s.sdk.findNearbyNpc?.(/banker/i);
            if ((!booth || !option) && !(banker && banker.distance <= 5)) throw Error('combat stand beside usable bank booth');
            mark('bank-open');
            if (booth && option) await s.sdk.sendInteractLoc(booth.x, booth.z, booth.id, option.opIndex);
            else await openBankFast(sess, { timeoutTicks: 12 });
            if (!(await waitUntil(s, () => !!state()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation, { timeoutTicks: 15 }))) {
                throw Error('combat fresh bank unavailable');
            }
        }
        if (!s.bankObservation?.()) throw Error('combat bank unknown');
    };
    const deposit = async () => {
        await open();
        const ids = [...new Set(s.sdk.getInventory().map(i => i.id))];
        if (!ids.length) return;
        if (canUseFastBankDirect(s)) {
            const res = await depositFastOrBot(s, ids.map(id => ({ id, amount: -1 })), { timeoutTicks: 8 });
            if (!res.ok) throw Error('combat batch deposit unknown');
            return;
        }
        for (const id of ids) {
            const item = s.sdk.getInventory().find(i => i.id === id);
            if (item) await depositObserved(sess, item);
        }
    };
    const close = async () => {
        await s.bot.closeBank();
        if (!(await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 8 }))) throw Error('combat bank close unknown');
    };
    const interact = async (id: number, x: number, z: number, arrived: () => boolean, key?: number) => {
        const loc = await locWhenShown(s, () => state()?.nearbyLocs.find(l => l.id === id && l.x === x && l.z === z));
        const op = loc?.optionsWithIndex[0];
        if (over() || !loc || !op) throw Error('combat entry loc missing ' + id);
        const item = key === undefined ? undefined : s.sdk.getInventory().find(i => i.id === key);
        if (key !== undefined && !item) throw Error('combat entry key missing');
        const reply = item ? await s.sdk.sendUseItemOnLoc(item.slot, x, z, id) : await s.sdk.sendInteractLoc(x, z, id, op.opIndex);
        if (!reply.success || !(await waitUntil(s, () => arrived() || over(), { timeoutTicks: 20 })) || !arrived()) {
            throw Error('combat entry effect missing ' + id);
        }
        mark('entered ' + id);
    };
    const prayer = () => state()?.prayers.prayerPoints ?? 0;
    const needsAltar = () => prayer() < (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) * ALTAR_BELOW;
    const setRetaliate = async (value: boolean) => {
        if (state()?.autoRetaliateEnabled === value) return;
        await s.direct({ type: 'clickComponent', componentId: value ? 150 : 151, reason: 'finite combat trip ownership' });
        if (!(await waitUntil(s, () => state()?.autoRetaliateEnabled === value, { timeoutTicks: 8 }))) {
            throw Error('combat trip auto-retaliate unobserved');
        }
    };
    const canonical = (id: number) => {
        const base = carriedItemId(id);
        const d = (s.client as { objType?: (id: number) => { certtemplate: number; certlink: number } }).objType?.(base);
        return d && d.certtemplate !== -1 && d.certlink >= 0 ? d.certlink : base;
    };
    const totals = () => {
        const out: Record<number, number> = {};
        for (const i of [...s.sdk.getInventory(), ...s.sdk.getEquipment(), ...(s.bankObservation?.()?.items ?? [])]) {
            out[canonical(i.id)] = (out[canonical(i.id)] ?? 0) + i.count;
        }
        return out;
    };
    let initial: Record<number, number> | undefined;
    let final: Record<number, number> | undefined;
    let failure = '';
    let banked = false;
    let escaped = false;
    /** A fire staff in the hand pays the fire runes of the teleport. */
    let fireStaff = false;
    let result: Awaited<ReturnType<typeof fight>> | undefined;
    // A trip that starts under HP70 (an earlier flee) eats owned bank food to the floor instead of failing staging:
    // natural regen is 1 HP a minute. It eats before the trip's asset snapshot, so the food is not a kit loss.
    const healForStaging = async (floor: number): Promise<number[]> => {
        const hpNow = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
        if (hpNow() >= floor) return [];
        const plan = stagingFoodPlan(s.bankObservation?.()?.items ?? [], hpNow(), floor, 28 - s.sdk.getInventory().length);
        if (plan.length === 0) return [];
        const eaten = plan.map(f => f.id);
        for (const { id, n } of plan) {
            if (over()) return eaten;
            await withdrawFireOwned(s, id, n);
        }
        await close();
        const eatHold = holdSessionEater(s.sdk);
        try {
            for (const { id, n } of plan) {
                // The server drops an eat sent inside the 3-tick eat delay: resend after 2 quiet ticks, do not give up.
                for (let k = 0; k < n * 4 && hpNow() < floor && !over(); k++) {
                    const food = s.sdk.getInventory().find(i => i.id === id);
                    if (!food) break;
                    const before = held(id);
                    await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'combat trip staging heal' });
                    await waitUntil(s, () => held(id) < before, { timeoutTicks: 2 });
                }
            }
        } finally {
            eatHold.release();
        }
        mark('healed ' + hpNow());
        await open();
        return eaten;
    };
    try {
        if (resumed) {
            // No bank in reach: no asset snapshot, so this trip has no asset audit; the fight checks its own kit.
            await setRetaliate(false);
            mark('resumed');
            meals = tripMeals(() => ({ inventory: s.sdk.getInventory(), gameMessages: state()?.gameMessages }));
            stopMeals = s.onTick(meals.observe);
        } else {
            if (over()) throw Error('combat trip stopped at bank');
            await open();
            const eaten = await healForStaging(70);
            initial = totals();
            const wanted = o.kit ?? (kind === 'blue' ? BLUE_KIT : kind === 'black' ? BLACK_KIT : kind === 'barrows' ? BARROWS_KIT : KBD_KIT);
            // The caller chose the food before the heal. The safespot camp starts with less food, a boss trip does not.
            const kit = kind === 'blue' ? kitAfterHeal(wanted, eaten, initial) : wanted;
            const needs = combatKitTotals(kit);
            const requirements = validateCombatKit(kit);
            for (const r of requirements) {
                if ((s.sdk.getSkill(r.skill)?.level ?? 0) < r.level) throw Error('combat native wield requirement ' + r.skill + r.level);
            }
            for (const [id, n] of Object.entries(needs)) {
                if ((initial[Number(id)] ?? 0) < n) throw Error('combat OWN stock missing ' + id + ':' + n);
            }
            if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < 70) throw Error('combat needs HP70 staging');
            if (!walkHome && (s.sdk.getSkill('Magic')?.level ?? 0) < home.magic) throw Error('combat needs Magic' + home.magic + ' escape');
            if (kind === 'kbd' && ((state()?.prayers.prayerLevel ?? 0) < 43 || (state()?.prayers.prayerPoints ?? 0) < 30)) {
                throw Error('combat needs Prayer43 and 30 points');
            }
            if (kind === 'blue' && (s.sdk.getSkill('Ranged')?.level ?? 0) < 40) throw Error('combat needs Ranged40');
            const wornKit = kit.filter(i => i.slot !== undefined);
            const unwantedGear = s.sdk.getEquipment().filter(
                e => !wornKit.some(w => w.slot === e.slot && w.id === e.id && e.count >= w.count),
            );
            await deposit();
            await close();
            await setRetaliate(false);
            if (unwantedGear.length > 0) {
                const okUnequip = await unequipBatchFastOrBot(s, unwantedGear, { timeoutTicks: 8, stop: over });
                if (!okUnequip) throw Error('combat unequip unknown');
            }
            await deposit();
            const alreadyWornCount = (id: number) =>
                countById(s.sdk.getEquipment(), id);
            const wornIds = new Set(wornKit.map(i => i.id));
            // The Barrows kit fills the pack without its worn pieces, so those come out first and go on.
            const rounds = kind === 'barrows' ? [(id: number) => wornIds.has(id), (id: number) => !wornIds.has(id)] : [() => true];
            for (const inRound of rounds) {
                const withdrawReqs: { id: number; amount: number }[] = [];
                for (const [idStr, n] of Object.entries(needs)) {
                    const id = Number(idStr);
                    const remaining = Math.max(0, n - alreadyWornCount(id));
                    if (remaining > 0 && inRound(id)) withdrawReqs.push({ id, amount: remaining });
                }
                if (over()) throw Error('combat staging stopped');
                if (withdrawReqs.length > 0) {
                    await open();
                    if (canUseFastBankDirect(s)) {
                        const wRes = await withdrawFastOrBot(s, withdrawReqs, { timeoutTicks: 8 });
                        if (!wRes.ok) throw Error('combat batch withdraw failed ' + (wRes.missing ?? 'unknown'));
                    } else {
                        for (const req of withdrawReqs) {
                            if (over()) throw Error('combat staging stopped');
                            await withdrawFireOwned(s, req.id, req.amount);
                        }
                    }
                }
                await close();
                const toEquip = wornKit.filter(
                    item => inRound(item.id) && !s.sdk.getEquipment().some(i => i.slot === item.slot && i.id === item.id && i.count >= item.count),
                );
                if (toEquip.length > 0) {
                    const stackIds = new Set(toEquip.filter(i => i.slot === 13 || i.count > 1).map(i => i.id));
                    for (const item of toEquip) {
                        if (!s.sdk.getInventory().some(i => i.id === item.id)) throw Error('combat kit disappeared');
                    }
                    const eRes = await equipBatchFastOrBot(s, toEquip.map(i => i.id), { timeoutTicks: 8, stop: over, stackIds });
                    if (!eRes.ok) throw Error('combat equip unknown ' + (eRes.missing[0] ?? ''));
                    for (const item of toEquip) {
                        if (!s.sdk.getEquipment().some(i => i.slot === item.slot && i.id === item.id && i.count >= item.count)) {
                            throw Error('combat equip unknown ' + item.id);
                        }
                    }
                }
            }
            mark('staged');
            meals = tripMeals(() => ({ inventory: s.sdk.getInventory(), gameMessages: state()?.gameMessages }));
            stopMeals = s.onTick(meals.observe);
            if (kind === 'blue') {
                if (!over() && (state()?.prayers.prayerLevel ?? 0) >= 10) {
                    await rechargeCombatAltarIfLow(s, { threshold: 0.7, stop: over, label: 'blue-dragon-trip' });
                }
                await blueDungeonEntry({ walk, interact, position: () => state()?.player, settle: () => waitTicks(s, 3), ...(o.safe ? { safe: o.safe } : {}) });
            } else if (kind === 'black') {
                const points = () => state()?.prayers.prayerPoints ?? 0;
                const level = () => state()?.prayers.prayerLevel ?? 0;
                if (!over() && level() >= 10 && !blackPrayerShort(points(), level())) {
                    await rechargeCombatAltarIfLow(s, { threshold: 0.7, stop: over, label: 'black-dragon-trip' });
                }
                if (blackPrayerShort(points(), level())) {
                    await walk(BLACK_ALTAR.x, BLACK_ALTAR.z - 1);
                    await interact(BLACK_ALTAR.id, BLACK_ALTAR.x, BLACK_ALTAR.z, () => !blackPrayerShort(points(), level()));
                    mark('prayed ' + points());
                }
                const pray = async (on: boolean) => {
                    if (!!state()?.prayers.activePrayers[14] === on || (on && ((state()?.prayers.prayerLevel ?? 0) < 43 || (state()?.prayers.prayerPoints ?? 0) <= 0))) return;
                    await s.sdk.sendTogglePrayer(14);
                    await waitUntil(s, () => !!state()?.prayers.activePrayers[14] === on, { timeoutTicks: 5 });
                };
                await blackDragonEntry({
                    walk,
                    interact,
                    position: () => state()?.player,
                    settle: async () => {
                        await waitTicks(s, 3);
                        await pray(true);
                    },
                });
                await pray(false);
            } else if (kind === 'barrows') {
                for (const [i, [x, z]] of BARROWS_WAY.entries()) {
                    if (!i) continue;
                    await walk(x, z);
                    // Beside the Nature Grotto: the brothers of the crypts take all the points of an altar.
                    if (i === GROTTO_STOP && needsAltar() && !over()) {
                        const altar = await rechargeAtNatureGrotto(sess);
                        mark(`altar ${prayer()}`);
                        if (!altar.ok) throw Error('combat route ' + altar.detail);
                    }
                }
            } else {
                if (!over() && (state()?.prayers.prayerLevel ?? 0) >= 10) {
                    await rechargeCombatAltarIfLow(s, { threshold: 0.7, stop: over, label: 'kbd-trip' });
                }
                for (const [x, z] of [
                    [3094, 3535],
                    [3080, 3580],
                    [3055, 3625],
                    [3025, 3670],
                    [3000, 3715],
                    [3000, 3760],
                    [3000, 3805],
                    [3017, 3849],
                ]) {
                    await walk(x!, z!);
                }
                if (!state()!.prayers.activePrayers[14]) {
                    if (!(await s.sdk.sendTogglePrayer(14)).success || !(await waitUntil(s, () => !!state()?.prayers.activePrayers[14], { timeoutTicks: 5 }))) {
                        throw Error('KBD route melee protection unobserved');
                    }
                }
                await interact(1765, 3017, 3849, () => near(3069, 10255));
                await walk(3067, 10253);
                await o.prime?.();
                await interact(1816, 3067, 10253, () => near(2717, 9802));
                const seen = () => !!state()?.nearbyNpcs.some(n => n.id === 50);
                for (const [x, z] of o.prime ? [] : [
                    [2717, 9812],
                    [2717, 9826],
                    [2705, 9836],
                    [2735, 9836],
                    [2735, 9807],
                    [2701, 9807],
                ]) {
                    if (seen()) break;
                    if (over()) throw Error('KBD search stopped');
                    const at = state()?.player;
                    if (!at) throw Error('KBD search player missing');
                    const path = (await sessionWalker(sess)).plan(at.level, { x: at.worldX, z: at.worldZ }, { x: x!, z: z! });
                    const end = path.at(-1);
                    if (!end || Math.max(Math.abs(end.x - x!), Math.abs(end.z - z!)) > 1) {
                        if (at && Math.max(Math.abs(at.worldX - x!), Math.abs(at.worldZ - z!)) <= 1) await waitTicks(s, 2);
                        continue;
                    }
                    await walk(x!, z!, false, seen);
                }
                if (!o.prime && (!seen() && !(await waitUntil(s, () => seen() || over(), { timeoutTicks: 15 }))) || (!o.prime && !seen())) {
                    throw Error('KBD native target not visible after bounded search');
                }
            }
        }
        if (over()) throw Error('combat trip stopped after entry');
        mark('combat');
        result = await fight(over);
        if (!result.ok) failure = result.failure || 'combat incomplete';
    } catch (e) {
        failure = String(e);
    } finally {
        if (alive() && !(kind === 'blue' && !failure && o.stay?.())) {
            try {
                if (kind === 'kbd' && inKbdEntrancePit(state()?.player ?? undefined)) {
                    await leaveKbdEntrancePit({
                        position: () => state()?.player ?? undefined,
                        locs: () => state()?.nearbyLocs ?? [],
                        interact: async (x, z, id, op) => {
                            if (!alive()) throw Error('combat cleanup life changed');
                            await s.sdk.sendCloseModal();
                            return (await s.sdk.sendInteractLoc(x, z, id, op)).success;
                        },
                        wait: (test, ticks) => waitUntil(s, () => test() || !alive(), { timeoutTicks: ticks }),
                    });
                }
                if (walkHome && alive() && state()!.player!.worldZ > 4000) {
                    await blueDungeonExit({
                        walk: (x, z) => walk(x, z, true),
                        interact,
                        position: () => state()?.player,
                        settle: () => waitTicks(s, 3),
                        locAt: (x, z, name) => state()?.nearbyLocs.find(l => l.x === x && l.z === z && name.test(l.name))?.id,
                    });
                }
                // Hurt and without food, the hills are no place to walk from: the ghasts of the swamp are on the way.
                const hurt = kind === 'barrows' && (result as { reason?: string } | undefined)?.reason === 'out of food';
                if (!near(home.square.x, home.square.z, 5) && (hurt || state()!.player!.worldZ > 4000)) {
                    if (!combatTeleportAllowed(state()!.player!)) throw Error('combat return blocked in high Wilderness; use observed exit');
                    fireStaff = FIRE_STAVES.includes(s.sdk.getEquipment().find(i => i.slot === 3)?.id ?? -1);
                    if (!(await homeTeleport(s, o.home ?? 'varrock', () => !alive()))) throw Error('combat emergency return missing');
                    escaped = true;
                }
                if (state()!.player!.worldZ < 4000) {
                    if (kind === 'kbd' && state()!.player!.worldZ > 3500) {
                        for (const [x, z] of [
                            [3000, 3805],
                            [3000, 3760],
                            [3000, 3715],
                            [3025, 3670],
                            [3055, 3625],
                            [3080, 3580],
                            [3094, 3535],
                            [3096, 3495],
                        ]) {
                            if (z! < state()!.player!.worldZ) await walk(x!, z!, true);
                        }
                        await walk(home.bank.x, home.bank.z, true);
                    } else if (kind === 'barrows' && !escaped && !near(p0.worldX, p0.worldZ, 4)) {
                        for (const [x, z] of BARROWS_WAY.toReversed().slice(1)) await walk(x, z, true);
                    } else if (!near(p0.worldX, p0.worldZ, 4)) {
                        await walk(home.bank.x, home.bank.z, true);
                    }
                    await deposit();
                    final = totals();
                    await close();
                    banked = true;
                    mark('banked');
                    await setRetaliate(initialRetaliate);
                }
            } catch (e) {
                failure += [failure ? '; ' : '', String(e)].join('');
            }
        }
    }
    stopMeals?.();
    const delta: Record<number, number> = { ...meals?.delta };
    const detail = result as { ammo?: number; ammoUsed?: number; ammoUsedById?: Record<number, number>; escaped?: boolean; drops?: Record<number, number>; potions?: Record<number, number>; supplies?: Record<number, number> } | undefined;
    // The trip's own teleport home reads the home's runes; a fight that escaped by itself read a Varrock teleport.
    if (escaped || detail?.escaped) {
        for (const [rune, n] of Object.entries(escaped ? home.runes : TRIP_HOMES.varrock.runes)) if (!(fireStaff && rune === 'firerune')) delta[kitItem(rune).id] = -n;
    }
    if (detail?.ammoUsedById) {
        for (const [id, n] of Object.entries(detail.ammoUsedById)) {
            if (n) delta[Number(id)] = (delta[Number(id)] ?? 0) - n;
        }
    } else if (detail?.ammoUsed) {
        delta[detail.ammo ?? 877] = -detail.ammoUsed;
    }
    if (detail?.drops) for (const [id, n] of Object.entries(detail.drops)) delta[canonical(Number(id))] = (delta[canonical(Number(id))] ?? 0) + n;
    if (kind === 'kbd') for (const [id, n] of Object.entries(detail?.potions ?? {})) delta[Number(id)] = (delta[Number(id)] ?? 0) + n;
    for (const [id, n] of Object.entries(detail?.supplies ?? {})) delta[Number(id)] = (delta[Number(id)] ?? 0) + n;
    if (kind === 'barrows' && initial && final) {
        // A ghast of the swamp turns food into rotten food.
        const rotten = (final[ROTTEN_FOOD] ?? 0) - (initial[ROTTEN_FOOD] ?? 0);
        if (rotten > 0) {
            delta[ROTTEN_FOOD] = rotten;
            delta[385] = (delta[385] ?? 0) - rotten;
        }
    }
    const assets = initial && final ? combatAssetIssues(initial, final, delta) : [];
    if (assets.length) failure += [failure ? '; ' : '', 'combat asset mismatch ' + JSON.stringify(assets)].join('');
    return { ok: !failure && !!result?.ok && banked && alive(), kind, failure, banked, escaped, initial, final, delta, assets, result, trace, ticks: s.tick() - start };
}
