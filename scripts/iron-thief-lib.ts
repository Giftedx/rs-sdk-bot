// A thief who works alone: he picks the pockets of people who are awake, and later he leads one thug or bandit into a closed house of
// Pollnivneach, knocks him out himself and empties his pockets (skill_thieving/scripts/pickpocketing/blackjack.rs2).
// - A blow in tick k ends in the npc turn of tick k+5, before the player turn. Pockets run in k+1 and k+3, and the next blow in k+5.
// - After a failed pick or a failed blow the account logs out and in again: the board adds 6 ticks, and the stun would take 8. The
//   damage still comes: 1 from a man, 2 from a warrior, 4 from a blow. Ten ticks after a failed blow the npc attacks the player if he
//   is logged in (npc_retaliate(8)), so the account stays out until that tick has passed.
// - An awake one of the same gang within five tiles with a line of sight stops the blow, so the house holds one and its curtain is shut.
import type { Session } from '../packages/core/src/inprocess';
import { ATTACK_TICKS } from '../packages/core/src/hp-floor';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import { ClientProt } from '../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { SLEEP_TICKS, inBox, inDen, npcTile, type Den, type Tile } from './thieving-knockout-lib';

const CURTAIN_SHUT = 1528, CURTAIN_OPEN = 1529;
const LURE_PAGES = 3;
/** This long without a blow: a new login ends whatever holds the thief. */
const STUCK_TICKS = 90;
const BLOW_DAMAGE = 4, TOWN_KEBABS = 10;
/** The npc attacks 10 ticks after a failed blow, and the logout takes 3 of them. */
const ANGER_TICKS = 9;
const TRACE = process.argv.includes('THIEF_TRACE=1');

type Npc = { index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; distance: number; animId: number; combatLevel: number; reachable?: boolean; optionsWithIndex: { text: string; opIndex: number }[] };
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export interface ThiefOwner {
    session(): Session;
    /** Logs out, stays out for `away` ticks, logs in again, and gives the new session. */
    relog(away?: number): Promise<Session>;
    /** A pick or a blow failed now: its damage is part of the plan. */
    failed(): void;
    /** Throws when the run has to stop. */
    check(): void;
    level(): number;
    /** Eats between two good picks and not in the stun, where a meal makes the stun 3 ticks longer (consume.rs2: action_delay). */
    lateMeals?: boolean;
}
export interface ThiefStats { picks: number; fails: number; blows: number; glances: number; seen: number; lures: number; combat: number; busy: number }
export const thiefStats = (): ThiefStats => ({ picks: 0, fails: 0, blows: 0, glances: 0, seen: 0, lures: 0, combat: 0, busy: 0 });

/** The new game messages of a session, once each and in order. */
export class Messages {
    private last: number;
    constructor(private readonly s: Session) {
        this.last = Math.max(-1, ...(s.sdk.getState()?.gameMessages ?? []).map((m: any) => m.observationId ?? 0));
    }
    take(): string[] {
        const fresh = ((this.s.sdk.getState()?.gameMessages ?? []) as any[]).filter(m => (m.observationId ?? 0) > this.last).sort((a, b) => a.observationId - b.observationId);
        if (fresh.length) this.last = fresh.at(-1).observationId;
        return fresh.map(m => String(m.text));
    }
}

const people = (s: Session, name: RegExp): Npc[] => ((s.sdk.getState()?.nearbyNpcs ?? []) as unknown as Npc[]).filter(n => name.test(n.name)).sort((a, b) => a.distance - b.distance);
const click = (s: Session, n: Npc, op: RegExp): boolean => {
    const o = n.optionsWithIndex.find(x => op.test(x.text));
    if (o) void s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: o.opIndex, reason: 'SDK' });
    return !!o;
};

export const BREAD = 2309, SHRIMPS = 315, KEBAB = 1971, WINE = 1993;
/** The meals of the way, the smallest first. */
const MEALS = [SHRIMPS, BREAD, KEBAB, WINE], KEBAB_LINE = 4;
export const mealsLeft = (s: Session): number => s.sdk.getInventory().filter(i => MEALS.includes(i.id)).length;
/** The kebabs in the pack when the last one was clicked. All tables of a session share it. */
const eating = new WeakMap<Session, { at: number; left: number }>();
/** The tick when any Table last clicked a kebab in `s`, or -Infinity. */
export const lastKebabAt = (s: Session): number => eating.get(s)?.at ?? -Infinity;
const kebabs = (s: Session): number => s.sdk.getInventory().filter(i => i.id === KEBAB).length;
/** One kebab in 32 takes up to 4 hitpoints and leaves 2, and one in 32 takes 3 (kebab.rs2). */
const afterBadKebab = (hp: number): number => hp > 2 ? Math.max(2, hp - 4) : hp;
/** Eats when the next failure could leave no hitpoints. The meal and a click fit in one tick. False: no meal is left. */
export class Table {
    private last = -99;
    constructor(private readonly s: Session) {}
    /** True when the next failure cannot take the last hitpoint, also after a bad kebab that is still on its way. */
    safe(damage: number): boolean {
        const hp = this.s.sdk.getState()?.player?.hp ?? 99, bite = eating.get(this.s);
        const coming = bite && this.s.tick() - bite.at < 3 && kebabs(this.s) >= bite.left;
        return (coming ? afterBadKebab(hp) : hp) > damage;
    }
    keep(over: number): boolean {
        const hp = this.s.sdk.getState()?.player?.hp ?? 99;
        if (hp > over) return true;
        const pack = this.s.sdk.getInventory();
        const meal = MEALS.map(id => pack.find(i => i.id === id)).find(i => !!i);
        if (!meal) return false;
        if (this.s.tick() - this.last >= 3) { this.last = this.s.tick(); if (meal.id === KEBAB) eating.set(this.s, { at: this.last, left: kebabs(this.s) }); void this.s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'SDK' }); }
        return true;
    }
}

/** Sends the answers of a talk whose pages are known in one tick: R goes on, a number is the component of a choice. */
export function answer(s: Session, tokens: readonly ('R' | number)[]): boolean {
    const c = s.client as { chatModalId?: number; resumedPauseButton?: boolean; writeOpcode?: (op: number) => void; out?: { p2(v: number): void }; flush?: () => void } | undefined;
    if (!c?.writeOpcode || !c.out || typeof c.chatModalId !== 'number' || c.chatModalId === -1) return false;
    for (const tok of tokens.slice(0, 5)) {
        if (tok === 'R') { c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON); c.out.p2(c.chatModalId); }
        else { c.writeOpcode(ClientProt.IF_BUTTON); c.out.p2(tok); }
    }
    c.flush?.();
    c.resumedPauseButton = tokens.at(-1) === 'R';
    return true;
}

/** Walks corner by corner on a known way, straight on: the way round weak monsters costs more hitpoints than they do. */
export async function walkCorners(
    s: Session,
    corners: readonly (readonly [number, number])[],
    tol = 2,
    stop: () => boolean = () => false,
    walker: (s: Session) => Promise<Parameters<typeof walkPath>[0]> = sessionWalker,
): Promise<boolean> {
    const base = await walker(s);
    const common = { ...base, hunters: () => [], danger: undefined, dangerAsync: undefined, prepare: undefined };
    const straight = { ...common, planAsync: undefined, plan: (_level: number, _from: { x: number; z: number }, to: { x: number; z: number }) => [to] };
    const r = await walkPath(straight as Parameters<typeof walkPath>[0], corners.map(([x, z]) => ({ x, z, tol })), { maxTicks: 60 + 25 * corners.length, reclickAt: 10, look: 22, stop });
    if (r.ok) return true;
    console.log(`WARN walk ${JSON.stringify(r)}`);
    const goal = corners.at(-1);
    if (!goal || stop() || /"reason":"hp_floor"/.test(r.detail ?? '')) return false;
    // A straight line failed on an obstacle or a start off the known road: route to the destination with the session pathfinder.
    const fb = await walkPath(common as Parameters<typeof walkPath>[0], [{ x: goal[0], z: goal[1], tol }], { maxTicks: 120 + 25 * corners.length, reclickAt: 10, look: 22, stop });
    if (!fb.ok) console.log(`WARN walk fallback ${JSON.stringify(fb)}`);
    return fb.ok;
}

/** East of the Al Kharid toll gate (border_gate.rs2: 3268,3227), including the west shore south of the fence. */
export const inAlKharid = (p: { x: number; z: number } | null | undefined): boolean =>
    !!p && (p.x >= 3268 || (p.x >= 3267 && p.z <= 3215));

export const TO_PALACE = [[3276, 3181], [3291, 3180], [3293, 3174]] as const;
export const insidePalace = (p: { x: number; z: number } | null | undefined): boolean =>
    !!p && p.x >= 3281 && p.x <= 3304 && p.z >= 3161 && p.z <= 3179;
export const palaceWay = (p: { x: number; z: number } | null | undefined): readonly (readonly [number, number])[] =>
    insidePalace(p) ? [[3293, 3174]] : p && p.x >= 3278 ? [[3291, 3180], [3293, 3174]] : TO_PALACE;
export const karimWay = (p: { x: number; z: number } | null | undefined): readonly (readonly [number, number])[] =>
    insidePalace(p) ? [[3291, 3180], [3276, 3181], [3274, 3183]] : [[3274, 3183]];

export type StartStage = 'lumbridge' | 'karim' | 'al-kharid-men' | 'palace' | 'after-warriors';
/** Entry stage for `from=start`, so a login already inside Al Kharid goes on without crossing back to Lumbridge. */
export function chooseStartStage(s: {
    pos: { x: number; z: number } | null; buy: boolean; level: number; coins: number; meals: number;
    warriorLevel: number; banditLevel: number; scimitarCoins: number; feudCoins: number;
}): StartStage {
    if (!inAlKharid(s.pos)) return 'lumbridge';
    const done = s.buy ? s.coins >= s.scimitarCoins : s.level >= s.banditLevel && s.coins >= s.feudCoins;
    if (done) return 'after-warriors';
    if (s.level < s.warriorLevel) return s.meals > 0 || s.coins < 1 ? 'al-kharid-men' : 'karim';
    return s.meals > 0 ? 'palace' : 'karim';
}

/** Covers the full HP-floor ATTACK_TICKS window after a failed pick, failed blow or bad kebab (~damage_self lands 1-3 ticks after the click). */
export const FAIL_COVER_TICKS = ATTACK_TICKS + 4;

/** True when a live NPC or player targets this session, matching hp-floor.ts attackersOf. */
export function underAttack(s: Session): boolean {
    const st = s.sdk.getState();
    const selfSlot = (s.client as unknown as { selfSlot?: unknown } | undefined)?.selfSlot;
    const resolved = typeof selfSlot === 'number' && selfSlot >= 0 ? selfSlot : (st?.player as unknown as { index?: number } | undefined)?.index;
    const hasSelf = typeof resolved === 'number' && resolved >= 0;
    const others = (st?.nearbyPlayers ?? []) as unknown as { index?: number; combatTargetType?: string; combatTargetIndex?: number }[];
    for (const n of (st?.nearbyNpcs ?? []) as unknown as { targetIndex?: number }[]) {
        if (typeof n?.targetIndex !== 'number' || n.targetIndex < 32768) continue;
        const slot = n.targetIndex - 32768;
        if (hasSelf ? slot === resolved : !others.some(p => p?.index === slot)) return true;
    }
    for (const q of others) {
        if (!q || q.combatTargetType !== 'player' || typeof q.combatTargetIndex !== 'number' || q.combatTargetIndex < 0) continue;
        if (hasSelf ? q.combatTargetIndex === resolved : !others.some(p => p?.index === q.combatTargetIndex)) return true;
    }
    return false;
}

/** True while low Hitpoints belong to the thief's own plan, without hiding a live attacker. */
export function thiefPlannedLowHp(o: { session: Session; leaving: boolean; planned: boolean; failedAt: number; hp: number; enough: number }): boolean {
    if (o.leaving) return true;
    const t = o.session.tick();
    if (!underAttack(o.session) && (t - o.failedAt <= FAIL_COVER_TICKS || t - lastKebabAt(o.session) <= FAIL_COVER_TICKS)) return true;
    return o.planned && (mealsLeft(o.session) > 0 || o.hp >= o.enough);
}

const talking = (s: Session) => { const d = s.sdk.getDialog(); return !!d?.isOpen && !d.isWaiting; };
/** Pays 10 coins at the gate of Al Kharid. */
export async function passTollGate(s: Session, check: () => void): Promise<void> {
    const through = () => { const p = s.sdk.getState()?.player; return inAlKharid(p ? { x: p.worldX, z: p.worldZ } : null); };
    for (let i = 0; i < 6 && !through(); i++) {
        check();
        const gate = s.sdk.getState()!.nearbyLocs.filter(l => (l.id === 2882 || l.id === 2883) && l.x === 3268).sort((a, b) => a.distance - b.distance)[0];
        const op = gate?.optionsWithIndex.find(o => /^open$/i.test(o.text));
        if (!gate || !op) { await waitTicks(s, 1); continue; }
        await s.direct({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: op.opIndex, reason: 'SDK' });
        await waitUntil(s, () => talking(s) || through(), { timeoutTicks: 10 });
        if (talking(s)) answer(s, ['R', 'R', TOLL_YES, 'R']);
        await waitUntil(s, through, { timeoutTicks: 6 });
    }
    if (!through()) throw Error('the gate of Al Kharid stays shut');
}
const TOLL_YES = 2473, KEBAB_YES = 2462;
/** Buys kebabs from Karim, one coin each. */
export async function buyKebabs(s: Session, count: number, check: () => void): Promise<void> {
    const have = () => s.sdk.getInventory().filter(i => i.id === KEBAB).length;
    for (let i = 0; i < 4 * count + 10 && have() < count; i++) {
        check();
        if (talking(s)) {
            const before = have();
            answer(s, ['R', KEBAB_YES, 'R']);
            await waitUntil(s, () => have() > before, { timeoutTicks: 3 });
            continue;
        }
        const karim = people(s, /^kebab seller$|^karim$/i)[0];
        if (karim) click(s, karim, /^talk-to$/i);
        await waitUntil(s, () => talking(s), { timeoutTicks: karim && karim.distance > 2 ? 8 : 3 });
    }
}

/** The scimitars of Zeke that beat the starter sword, the best first: mithril (1,040 coins, one on the shelf) and steel (400, two). */
export const ZEKE_SCIMITARS: readonly number[] = [1329, 1325];
/** Buys the best scimitar on the shelf of Zeke in Al Kharid. False: another player bought them all, and the starter sword stays. */
export async function buyScimitar(s: Session, check: () => void): Promise<boolean> {
    const have = () => s.sdk.getInventory().some(i => ZEKE_SCIMITARS.includes(i.id));
    for (let i = 0; i < 20 && !have(); i++) {
        check();
        const shop = s.sdk.getState()?.shop;
        if (!shop?.isOpen) {
            const zeke = people(s, /^zeke$/i)[0];
            if (zeke) click(s, zeke, /^trade$/i);
            await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 10 });
            continue;
        }
        const item = ZEKE_SCIMITARS.map(id => shop.shopItems.find(x => x.id === id && x.count > 0)).find(x => !!x);
        if (!item) break;
        await s.bot.buyFromShop(item, 1);
        await waitUntil(s, have, { timeoutTicks: 4 });
    }
    if (s.sdk.getState()?.shop?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
    return have();
}

/** The talk of a kebab goes round these pages: the words of each page, and its answer (R goes on, a number is the component of the choice). */
const KEBAB_RING: readonly { page: RegExp; answer: 'R' | number }[] = [
    { page: /could i have an extra-hot kebab/i, answer: 2494 }, { page: /^i want a kebab, please/i, answer: 'R' }, { page: /three gold coins/i, answer: 'R' },
    { page: /here you go/i, answer: 'R' }, { page: /^thanks/i, answer: 'R' }, { page: /anything else i can do/i, answer: 'R' },
    { page: /no thanks, i'm good/i, answer: 2461 }, { page: /^yes, thanks/i, answer: 'R' },
];
/** Kebabs of Ali in Pollnivneach, three coins each. The five inputs of a tick answer five pages, and a kebab takes eight. */
export async function buyTownKebabs(s: Session, den: Den | undefined, count: number, check: () => void): Promise<void> {
    const have = () => s.sdk.getInventory().filter(i => i.id === KEBAB).length, room = () => 28 - s.sdk.getInventory().length;
    const seller = { x: 3352, z: 2973 }, want = have() + Math.min(count, room()), from = s.tick();
    for (let i = 0; i < 60 + 10 * count && have() < want; i++) {
        check();
        const p = s.sdk.getState()!.player!, here = { x: p.worldX, z: p.worldZ };
        const dialog = s.sdk.getDialog() as { isOpen: boolean; isWaiting?: boolean; text?: string[]; options?: { index: number; text: string }[] } | undefined;
        if (dialog?.isOpen) {
            const words = [...(dialog.options ?? []).map(o => o.text), (dialog.text ?? []).join(' ')];
            const at = KEBAB_RING.findIndex(r => words.some(w => r.page.test(w.trim())));
            if (!dialog.isWaiting) {
                if (at < 0) void s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
                else answer(s, [0, 1, 2, 3, 4].map(k => KEBAB_RING[(at + k) % KEBAB_RING.length]!.answer));
                if (TRACE) console.log(`KEBAB t=${s.tick()} page=${at} kebabs=${have()} ${JSON.stringify(words).slice(0, 120)}`);
            }
        } else if (den && inDen(den, here)) {
            const c = s.sdk.getState()!.nearbyLocs.find(l => l.x === den.curtain.x && l.z === den.curtain.z && l.id === CURTAIN_SHUT);
            const op = c?.optionsWithIndex.find(o => /open/i.test(o.text));
            if (c && op) { if (i % 3 === 0) void s.direct({ type: 'interactLoc', x: c.x, z: c.z, locId: c.id, optionIndex: op.opIndex, reason: 'SDK' }); }
            else void s.direct({ type: 'walkTo', x: den.approach[0]!.x, z: den.approach[0]!.z, running: true, reason: 'SDK' });
        } else {
            const ali = people(s, /^ali the kebab seller$/i)[0];
            if (ali && ali.distance <= 8) { if (i % 4 === 0) click(s, ali, /^talk-to$/i); }
            else if (i % 2 === 0) void s.direct({ type: 'walkTo', ...seller, running: true, reason: 'SDK' });
        }
        await waitTicks(s, 1);
    }
    if (s.sdk.getDialog()?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
    console.log(`THIEF_MEALS ${JSON.stringify({ kebabs: have(), want, ticks: s.tick() - from })}`);
}


/** The ticks from "You've been stunned!" to the first click that the server takes. */
const STUN_TICKS = 6;
/** A pick has its answer within this many ticks of the click, or the server refused it. */
const PICK_TICKS = 4;
/** From here on the 3 ticks of a meal end before the next click counts. */
const MEAL_FREE_TICKS = 10;
/**
 * Picks the pockets of people who are awake until `done`. A failed pick costs `damage` hitpoints and 8 ticks. A relog costs as much, so
 * the thief stays and eats. False: he is out of meals, and has no more than `leaveAt` hitpoints, or the next
 * failure could take the last one.
 */
export async function pickAwake(owner: ThiefOwner, name: RegExp, damage: number, done: () => boolean, stats: ThiefStats, leaveAt?: number): Promise<boolean> {
    let s = owner.session(), log = new Messages(s), sent = -99, target = -1, wait = 0, stunned = -99, blocked = 0;
    const table = new Table(s);
    while (!done()) {
        owner.check();
        const t = s.tick(), msgs = log.take();
        if (msgs.some(m => /you fail to pick/i.test(m))) { stats.fails++; stunned = t + 2; owner.failed(); }
        if (msgs.some(m => /been stunned/i.test(m))) stunned = t;
        const still = t - stunned < STUN_TICKS, ending = t - stunned >= STUN_TICKS && t - stunned <= STUN_TICKS + 2;
        // A kebab hurts only a thief with more than 4 hitpoints, and it heals 3 to 7: nothing is wasted at 4.
        // Without a meal more hitpoints stay, because the one he robbed can hit back, and the next meal is a walk away.
        const spare = mealsLeft(s) ? damage : leaveAt ?? damage + 1;
        // A bad kebab and the damage of a failure are together the death of a thief with 3 to 6 hitpoints. So he eats at that line only
        // when no pick is without an answer and the damage of the last failure has come, and no new pick goes out before the meal.
        const picked = msgs.some(m => /^you pick the/i.test(m)), open = t - sent < PICK_TICKS && !(picked && t - sent >= 2);
        const free = owner.lateMeals ? t - stunned >= MEAL_FREE_TICKS : still && t >= stunned;
        const hungry = free && !still && mealsLeft(s) > 0 && !table.safe(KEBAB_LINE);
        const fed = table.keep(free && (still || !open) ? Math.max(damage, KEBAB_LINE) : damage);
        // With a limit he goes at once: to stand here until the hitpoints grow back costs 100 ticks for each.
        if ((!fed || (leaveAt !== undefined && !mealsLeft(s))) && !table.safe(spare)) return false;
        if (picked) stats.picks++;
        // Somebody attacks: the server refuses each pick for 8 ticks after a hit, and a logout ends the attack.
        if (msgs.some(m => /during combat/i.test(m)) && ++blocked >= 2) { stats.combat++; s = await owner.relog(); return pickAwake(owner, name, damage, done, stats, leaveAt); }
        const near = people(s, name).filter(n => n.reachable !== false);
        const npc = near.find(n => n.index === target && n.distance <= 1) ?? near[0];
        if (!npc || still || hungry || !table.safe(spare)) stats.busy++;
        else if (picked || ending || t - sent >= wait || npc.index !== target) {
            if (click(s, npc, /^pickpocket$/i)) { sent = t; target = npc.index; wait = npc.distance <= 1 ? 2 : Math.max(3, Math.ceil(npc.distance / 2) + 1); }
        }
        await waitTicks(s, 1);
    }
    return true;
}

/** Knocks out one of the gang alone in a closed house and picks his pockets until `done`. */
export async function knockOutAlone(owner: ThiefOwner, den: Den, done: () => boolean, stats: ThiefStats): Promise<void> {
    let s = owner.session(), log = new Messages(s), table = new Table(s);
    let gainAt = s.tick(), blowAt = -99, struckAt = -99, moved = -99, pulled = -99, pulledTo: { t: Tile; open: boolean } | undefined, following: number | undefined, lureAt = -99, pages = 0, stop = 0, stopSince = 0, lines = 0;
    const note = (text: string) => { if (TRACE && lines++ < 3000) console.log(`THIEF t=${s.tick()} ${text}`); };
    const reset = () => { log = new Messages(s); table = new Table(s); blowAt = struckAt = moved = pulled = lureAt = -99; following = undefined; pages = 0; stop = 0; gainAt = s.tick(); };
    const st = () => s.sdk.getState() as any;
    const me = (): Tile => ({ x: st().player.worldX, z: st().player.worldZ });
    const curtain = (t: Tile) => (st()?.nearbyLocs ?? []).find((l: any) => l.x === t.x && l.z === t.z && (l.id === CURTAIN_SHUT || l.id === CURTAIN_OPEN));
    const isOpen = (t: Tile = den.curtain) => curtain(t)?.id === CURTAIN_OPEN;
    /** True when a click went out, or one is on its way. */
    const pull = (t: Tile, want: 'open' | 'shut'): boolean => {
        const c = curtain(t), op = c?.optionsWithIndex.find((o: any) => /open|close/i.test(o.text));
        if (!op || (c.id === CURTAIN_SHUT) === (want === 'shut')) return false;
        if (s.tick() - pulled >= 3) { pulled = s.tick(); pulledTo = { t, open: want === 'open' }; void s.direct({ type: 'interactLoc', x: c.x, z: c.z, locId: c.id, optionIndex: op.opIndex, reason: 'SDK' }); }
        return true;
    };
    const followerAt = () => { const n = people(s, den.npc).find(x => x.index === following); return n ? `@${npcTile(n).x},${npcTile(n).z}` : ''; };
    const walk = (t: Tile): void => {
        if (far(me(), t) === 0 || s.tick() - moved < 2) return;
        moved = s.tick();
        void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
    };
    const held = new Set<number>();
    let misses = 0, stoodAt: { at: Tile; since: number } | undefined;
    const candidates = (gang: Npc[]) => { const near = gang.filter(x => useful(x) && x.reachable !== false && far(npcTile(x), den.curtain) <= den.reach), free = near.filter(x => !held.has(x.index)); return free.length ? free : near; };
    const useful = (n: Npc) => owner.level() >= (den.pocketLevel[n.combatLevel] ?? 1);

    /** True while this one follows. Else the talk goes on. */
    const lured = (n: Npc): boolean => {
        const dialog = s.sdk.getDialog() as any;
        if (dialog?.isOpen) {
            if (!dialog.isWaiting) { pages++; void s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }); }
            return false;
        }
        if (pages > 0) {
            following = pages >= LURE_PAGES ? n.index : undefined;
            note(`lure ${n.index} pages=${pages} ${following === undefined ? 'refused' : 'follows'}`);
            pages = 0; lureAt = -99; stop = 0; stopSince = s.tick(); misses = 0; stoodAt = undefined;
        }
        if (following === n.index) {
            if (far(npcTile(n), me()) <= 7) return true;
            following = undefined; note(`lost ${n.index}`);
        }
        if (s.tick() - lureAt >= 8) { lureAt = s.tick(); stats.lures++; click(s, n, /^lure$/i); }
        return false;
    };

    /** Out of the house with a follower, tile by tile: he stops at a wall that stands between him and the leader. */
    const wayOut = [den.within, ...[...den.approach].reverse(), den.away];
    const leadOut = (guest: Npc): void => {
        if (!lured(guest)) return;
        const spot = wayOut[Math.min(stop, wayOut.length - 1)]!;
        if (far(me(), spot) > 0) { walk(spot); return; }
        if (far(npcTile(guest), me()) <= 1) { stopSince = s.tick(); walk(wayOut[Math.min(++stop, wayOut.length - 1)]!); }
        else if (s.tick() - stopSince > 10) { following = undefined; stop = 0; stopSince = s.tick(); }
    };

    while (!done()) {
        owner.check();
        const t = s.tick(), here = me(), gang = people(s, den.npc);
        let relog = false, away = 0;
        for (const m of log.take()) {
            if (/render them unconscious/i.test(m)) { stats.blows++; blowAt = t; following = undefined; }
            else if (/only glances off/i.test(m)) { stats.glances++; relog = true; away = ANGER_TICKS; owner.failed(); }
            else if (/will see me/i.test(m)) { stats.seen++; struckAt = -99; note('seen'); }
            else if (/during combat/i.test(m)) { stats.combat++; relog = true; }
            else if (/^you pick the/i.test(m)) stats.picks++;
        }
        if (blowAt === t) gainAt = t;
        if (t - gainAt > STUCK_TICKS) { note('stuck'); relog = true; }
        if (relog) { note('relog'); s = await owner.relog(away); reset(); continue; }
        if (!table.keep(BLOW_DAMAGE)) {
            await buyTownKebabs(s, den, TOWN_KEBABS, () => owner.check());
            following = undefined; gainAt = s.tick();
            if (!table.keep(BLOW_DAMAGE)) throw Error('no meal left for the next failed blow');
        }
        const inside = gang.filter(n => inDen(den, npcTile(n)));
        // A click on the curtain is on its way: another walk would take it back.
        const pulling = t - pulled < 3 && !!pulledTo && isOpen(pulledTo.t) !== pulledTo.open;
        const phase = t - blowAt;
        if (TRACE && phase > SLEEP_TICKS) note(`at ${here.x},${here.z} inside=${inside.map(n => `${n.index}@${npcTile(n).x},${npcTile(n).z}`)} follows=${following}${followerAt()} open=${isOpen()} stop=${stop} gang=${gang.length}`);
        step: {
            if (pulling) break step;
            // The click that shuts the inner curtain can leave the thief behind it.
            if (den.inner && den.back && inBox(here, den.back.min, den.back.max)) { if (!isOpen(den.inner)) pull(den.inner, 'open'); else walk(den.within); break step; }
            // A bandit of level 56 cannot be knocked out before level 55, so he counts as a guest too.
            const mine = inside.length === 1 && useful(inside[0]!) ? inside[0]! : undefined;
            if (mine && inDen(den, here)) {
                if (phase >= 0 && phase < SLEEP_TICKS - 1) {
                    // Asleep: pockets in the ticks after the blow, and the curtain in the place of one of them.
                    if (phase % 2 !== 0) break step;
                    if (isOpen() && pull(den.curtain, 'shut')) break step;
                    click(s, mine, /^pickpocket$/i);
                    break step;
                }
                if (isOpen() && pull(den.curtain, 'shut')) break step;
                if (den.inner && isOpen(den.inner) && phase > SLEEP_TICKS + 2 && pull(den.inner, 'shut')) break step;
                // The server sends a player off the tile of the npc first, and that takes some ticks.
                if (phase > SLEEP_TICKS && far(here, npcTile(mine)) === 0) {
                    const free = [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([x, z]) => ({ x: here.x + x!, z: here.z + z! })).find(n => inDen(den, n) && !den.furniture.some(o => far(o, n) === 0));
                    if (free) { walk(free); break step; }
                }
                if (table.safe(BLOW_DAMAGE) && (phase === SLEEP_TICKS - 1 || t - struckAt >= 2)) { struckAt = t; click(s, mine, /^knock-out$/i); }
                break step;
            }
            stats.busy++;
            if (inside.length === 1 && useful(inside[0]!)) {
                // One waits in the house already: in, and the curtain shut behind.
                const guest = following === inside[0]!.index ? undefined : gang.find(n => n.index === following);
                if (guest && far(npcTile(guest), den.curtain) < 3 && far(here, den.away) > 1) { leadOut(guest); break step; }
                if (following !== undefined && following !== inside[0]!.index) { note('leaves a follower'); s = await owner.relog(); reset(); continue; }
                if (!isOpen()) { if (far(here, den.curtain) > 2) walk(den.approach[1]!); else pull(den.curtain, 'open'); }
                else walk(den.within);
                break step;
            }
            if (inside.length > 0) {
                // Two of them see each other. One follows out, and the relog in the street leaves him there.
                const guest = inside.find(n => n.index === following) ?? inside.find(n => !useful(n)) ?? inside.reduce((a, b) => far(npcTile(b), den.curtain) < far(npcTile(a), den.curtain) ? b : a);
                if (!isOpen()) { if (far(here, den.curtain) > 2 && !inDen(den, here)) walk(den.approach[1]!); else pull(den.curtain, 'open'); break step; }
                leadOut(guest);
                break step;
            }
            // Nobody inside: lead one in from the street, corner by corner.
            const n = gang.find(x => x.index === following) ?? candidates(gang)[0];
            if (!n) { if (inDen(den, here) && !isOpen()) pull(den.curtain, 'open'); else walk(den.approach[0]!); break step; }
            if (n.reachable === false && inDen(den, here) && !isOpen()) { pull(den.curtain, 'open'); break step; }
            // He follows straight at the leader and stops at a wall, so the talk and the way in start in the street.
            if (following === undefined && pages === 0 && inDen(den, here)) { if (!isOpen()) pull(den.curtain, 'open'); else walk(den.approach[0]!); break step; }
            if (!lured(n)) break step;
            if (stop >= den.approach.length || inDen(den, here)) {
                // He steps sideways before he steps in. So the leader stays in line with the door until he stands in it.
                const outside = !inDen(den, npcTile(n)) && far(npcTile(n), den.curtain) > 0, spot = outside ? den.within : den.straight;
                if (far(here, spot) > 0) walk(spot);
                if (t - stopSince > 10) { note('left outside'); following = undefined; stop = 0; stopSince = t; }
                break step;
            }
            const spot = den.approach[stop]!;
            if (far(here, spot) > 0) { walk(spot); break step; }
            if (!isOpen()) { pull(den.curtain, 'open'); break step; }
            if (far(npcTile(n), here) > 1) {
                const tile = npcTile(n);
                if (!stoodAt || far(tile, stoodAt.at) > 0) stoodAt = { at: tile, since: t };
                if (t - stopSince > 8 || t - stoodAt.since >= 4) {
                    stopSince = t; stop = stop === 0 ? 1 : 0;
                    // A table or a plant holds him: another one takes his place.
                    if (++misses > 1 || t - stoodAt.since >= 4) { note(`held ${n.index}`); held.add(n.index); s = await owner.relog(); reset(); continue; }
                }
                break step;
            }
            stopSince = t;
            walk(den.approach[++stop] ?? den.within);
        }
        await waitTicks(s, 1);
    }
}
