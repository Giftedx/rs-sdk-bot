// Duel Arena: one account fights one named player again and again, with no stake.
// Each round: refit at the bank chest, drink the boost potions there (a duel keeps a boost), read the fight options,
// challenge, check both duel screens, fight, write one record. A stake or a duel rule on a screen ends the run.
// The fight options come from the build and from a JSON file that is read before each duel, so a change needs no restart and no release:
//   .practice/duel/<account>.json    {"label":"v2","options":{"eatAt":55}}   (added to the options of the build)
// The records go to .practice/duel/<account>.ndjson, one line for each duel.
// Usage: bun scripts/aio-pvp.ts <account> duel <rival> [duels, default 10] [KEY=value ...]
//   DUEL_KIT=<name>       a build of duel-book.ts, a kit (packages/core/src/pk-kits/kits.ts), or `book` (the default): before
//                         each duel, the build that beats the armour that the rival wears
//   DUEL_WAIT=<ticks>     how long the account waits for the rival's challenge or answer, default 1500
//   DUEL_PARTNER=1        practice: the rival is an own account of this process, and it runs the same loop
//   DUEL_PARTNER_KIT=<kit>  practice: the kit of the partner, default DUEL_KIT
//   DUEL_CUT=1            practice: the partner loses its connection in the last duel
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { transportParts, type Session } from '../../../core/src/inprocess';
import { depositAllFast, withdrawManyFast, type BankFastSession } from '../../../core/src/bank-fast';
import { PRAYER_ALTARS, rechargePrayerNearest } from '../../../core/src/altar';
import { leaveBank, openBankOrChest, type ChestBankSession } from '../../../core/src/bank-trip';
import { isGameText } from '../../../core/src/game-messages';
import { hpFloorOf } from '../../../core/src/hp-floor';
import { kitItems, kitOf, kitOptions, kitSwitches } from '../../../core/src/pk-kits/kits';
import { itemId } from '../../../core/src/pk-kits/model';
import { objPack, wearForms } from '../../../core/src/obj-pack';
import { PLANNED_WAIT_MAX_TICKS } from '../../../core/src/planned-wait';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { declarePlannedWait } from '../../../core/src/status';
import { isStopFilePresent } from '../stop';
import { CHALLENGE_OP, DUEL_OPTIONS_VARP, DUEL_POST, DUEL_UI, duelEnd, duelRefusal, duelScore, inReturnArea, pitMiddle, type DuelScreen, type DuelVerdict } from './duel-rules';
import { armourOf, canBring, chooseBuild, DUEL_BUILDS, STACK_LOW, type DuelArmour, type DuelBuild } from './duel-book';
import { fightPlayer, ITEMS, nextTick, observePlayer, type FightResult } from './fight';
import { countRoll, sparOptions, type Rolls } from './pk-spar';
import { REPO_ROOT } from './types';

const FOODS = ['mantaray', 'seaturtle', 'shark'] as const;
const VIAL = 229;
/** The varp of the open spellbook: 1 is the ancient one. */
const ANCIENT_BOOK = 439;
/** Doses of a potion, fullest first (fight.ts ITEMS has them in that order). */
const BOOSTS: readonly { name: string; skill?: string; ids: readonly number[] }[] = [
    { name: 'super strength', skill: 'Strength', ids: ITEMS.superStrength },
    { name: 'super attack', skill: 'Attack', ids: ITEMS.superAttack },
    { name: 'super defence', skill: 'Defence', ids: ITEMS.superDefence },
    { name: 'ranging potion', skill: 'Ranged', ids: ITEMS.rangingPotion },
    { name: 'magic potion', skill: 'Magic', ids: ITEMS.magicPotion },
    // It also stops a poisoned weapon for a time, so the pack needs no slot for it.
    { name: 'antipoison', ids: ITEMS.antipoison },
];
/** The fight ends at the arena's own limit of 6,000 ticks. */
const FIGHT_CAP = 6000;

type Stack = { id: number; count: number };
const DOSED: readonly (readonly number[])[] = Object.values(ITEMS).filter(ids => typeof ids !== 'number');
/** The doses that can stand in for a full potion, down to two. */
const bottlesOf = (id: number): readonly number[] => DOSED.find(ids => ids[0] === id)?.slice(0, 3) ?? [id];
const countOf = (rows: readonly Stack[] | undefined, id: number) => (rows ?? []).reduce((n, r) => n + (r.id === id ? r.count : 0), 0);
const countAny = (rows: readonly Stack[] | undefined, ids: readonly number[]) => ids.reduce((n, id) => n + countOf(rows, id), 0);

export type DuelPlan = {
    worn: readonly { id: number; count: number; slot: number }[];
    /** Non-food pack items with the count to start a duel with. */
    carried: readonly Stack[];
    food: number; foods: readonly number[];
};
export function duelPlan(kit: string): DuelPlan {
    const { equipment, inventory } = kitItems(kit), spec = kitOf(kit), first = itemId(spec.foodItem ?? 'shark');
    const carried = new Map<number, number>();
    for (const i of inventory) if (i.id !== first) carried.set(i.id, (carried.get(i.id) ?? 0) + i.count);
    return { worn: equipment, carried: [...carried].map(([id, count]) => ({ id, count })), food: spec.food, foods: [...new Set([first, ...FOODS.map(itemId)])] };
}

/** What a pack lacks for the next duel. A stack of runes or arrows is refilled when it is
 * under STACK_LOW: a long duel of barrages uses 90 casts, 360 of the kit's 800 death runes. */
export function duelNeeds(plan: DuelPlan, pack: readonly Stack[], worn: readonly Stack[], bank: readonly Stack[]): { id: number; amount: number }[] {
    const need: { id: number; amount: number }[] = [];
    const add = (id: number, amount: number) => { if (amount > 0) need.push({ id, amount }); };
    const take = (ids: readonly number[], amount: number) => {
        for (const id of ids) {
            const got = Math.min(Math.max(0, amount), countOf(bank, id));
            add(id, got);
            amount -= got;
        }
    };
    for (const w of plan.worn) {
        const forms = wearForms(w.id), have = countAny(pack, forms) + countAny(worn, forms);
        // The most used piece first: the wear stays on one piece.
        if (w.count > 1 ? have < w.count * STACK_LOW : have < 1) take([...forms].reverse(), w.count - have);
    }
    for (const c of plan.carried) {
        const have = countOf(pack, c.id) + countOf(worn, c.id);
        if (c.count > 10 ? have < c.count * STACK_LOW : have < c.count) take(bottlesOf(c.id), c.count - have);
    }
    take(plan.foods, plan.food - countAny(pack, plan.foods));
    return need;
}

/** The items of the kit that an account no longer has, or that wore out: a duel must cost supplies only. */
export function duelGearLost(plan: DuelPlan, had: ReadonlySet<number>, pack: readonly Stack[], worn: readonly Stack[]): number[] {
    const recoil = itemId('ring_of_recoil');
    const gear = [...plan.worn.filter(w => w.count === 1 && w.id !== recoil), ...plan.carried.filter(c => c.count === 1)].map(g => g.id);
    return [...new Set(gear)].filter(id => { const forms = wearForms(id); return forms.some(f => had.has(f)) && !countAny(pack, forms) && !countAny(worn, forms); });
}

/** The build that a DUEL_KIT value names; null is the book. */
export function buildOf(name: string): DuelBuild | null {
    return name === 'book' ? null : DUEL_BUILDS.find(b => b.name === name) ?? (duelPlan(name), { name, kit: name, options: {} });
}

export type DuelProfile = { label: string; json: string };
export const CHAMPION_PROFILE: DuelProfile = { label: 'champion', json: '{}' };
/** The fight options for the next duel. A missing file is the champion; a broken file keeps the last good profile. */
export function readDuelProfile(text: string | null, last: DuelProfile, check: (json: string) => unknown): { profile: DuelProfile; error?: string } {
    if (text === null) return { profile: CHAMPION_PROFILE };
    try {
        const raw = JSON.parse(text) as { label?: unknown; options?: unknown };
        if (!raw || typeof raw !== 'object' || !raw.options || typeof raw.options !== 'object' || Array.isArray(raw.options)) throw Error('no "options" object');
        const json = JSON.stringify(raw.options);
        check(json);
        return { profile: { label: typeof raw.label === 'string' && raw.label ? raw.label : createHash('sha256').update(json).digest('hex').slice(0, 8), json } };
    } catch (e) { return { profile: last, error: e instanceof Error ? e.message : String(e) }; }
}

export type DuelRecord = {
    at: string; account: string; rival: string; build: string; kit: string;
    /** What the rival wore when the fight began. */
    rivalArmour: DuelArmour | null; rivalWorn: string[];
    profile: string; verdict: DuelVerdict; score: number;
    ticks: number; dealt: number; taken: number; eaten: number; specs: number; freezes: number; attacks: FightResult['attacks'];
    /** Attacks of the rival that this client saw, and how many met the right protect prayer. */
    rolls: Rolls;
    foodLeft: number;
    /** Ticks from the end of the last duel to "FIGHT!"; null for the first. */
    gap: number | null;
    /** Ticks of the walk to the bank, the drinks and the refill before this duel. */
    refit: number;
};
export type DuelRun = { records: DuelRecord[]; stop: string | null };
export type DuelConfig = {
    rival: string; duels: number;
    /** The one build to use, or null for the book. */
    build: DuelBuild | null;
    waitTicks: number; dir: string;
    log: (line: string) => void; halt: () => boolean;
    /** Called at the first tick of each fight. */
    onFight?: (duel: number) => void;
};

type ClientView = {
    var?: number[]; mainModalId?: number; localPlayer?: { chatMessage?: string | null } | null;
    ifType?(id: number): { text?: string | null; linkObjType?: ArrayLike<number> | null } | undefined;
};
const viewOf = (s: Session) => s.client as unknown as ClientView;
const modalOf = (s: Session) => viewOf(s).mainModalId ?? -1;
/** The item ids of an interface inventory, or null when the client has none. */
const panel = (c: ClientView, id: number): number[] | null => {
    const slots = c.ifType?.(id)?.linkObjType;
    return slots ? Array.from(slots).filter(raw => raw > 0).map(raw => raw - 1) : null;
};
export function readDuelScreen(c: ClientView, second: boolean): DuelScreen {
    const text = (id: number) => c.ifType?.(id)?.text ?? '';
    return {
        own: panel(c, second ? DUEL_UI.confirmOwn : DUEL_UI.selectOwn), other: panel(c, second ? DUEL_UI.confirmOther : DUEL_UI.selectOther),
        rules: c.var?.[DUEL_OPTIONS_VARP],
        ...(second ? { ownText: text(DUEL_UI.confirmOwnText), otherText: text(DUEL_UI.confirmOtherText) } : {}),
    };
}
const nameKey = (name: string) => name.trim().toLowerCase().replace(/[_\u00a0]/g, ' ');

async function useAll(s: Session, items: () => { slot: number; op: number }[], turns: number): Promise<void> {
    for (let turn = 0; turn < turns; turn++) {
        const now = items().slice(0, 5);
        if (!now.length) return;
        for (const i of now) void s.sdk.sendUseItem(i.slot, i.op);
        if (!await nextTick(s)) return;
    }
}
const packOp = (s: Session, ids: readonly number[], verb: RegExp) => {
    const item = s.sdk.getState()?.inventory.find(i => ids.includes(i.id));
    const op = item?.optionsWithIndex.find(o => verb.test(o.text));
    return item && op ? { slot: item.slot, op: op.opIndex } : null;
};
/** Wears each piece of the kit that lies in the pack: a duel puts the arrows that were shot back in the pack. */
const wearKit = (s: Session, plan: DuelPlan) => useAll(s, () => {
    const worn = s.sdk.getState()?.equipment ?? [];
    return plan.worn.filter(w => !countAny(worn, wearForms(w.id)) || w.slot === 13).flatMap(w => packOp(s, wearForms(w.id), /^(Wield|Wear)$/i) ?? []);
}, 6);

async function openChest(s: Session): Promise<string | null> {
    // The opener has a short tick budget and the way round the wall is long, so the account stands on the tile first.
    const there = (p: { worldX: number; worldZ: number } | null | undefined) => p?.worldX === DUEL_POST.x && p.worldZ === DUEL_POST.z;
    for (let attempt = 0; attempt < 3 && !there(s.sdk.getState()?.player); attempt++) {
        void s.sdk.sendWalk(DUEL_POST.x, DUEL_POST.z, true);
        await waitUntil(s, st => there(st.player), { timeoutTicks: 25 });
    }
    const opened = await openBankOrChest(s as unknown as ChestBankSession);
    return opened.success ? null : `bank not open: ${opened.message ?? 'no reason'}`;
}

const rivalWorn = (s: Session, rival: string): number[] => {
    const p = s.sdk.getState()?.nearbyPlayers.find(x => nameKey(x.name) === nameKey(rival));
    return (p ? observePlayer(s.client, p.index)?.worn ?? [] : []).filter((id): id is number => id !== undefined && id >= 0);
};
/** Changes the worn gear to the kit's, with the bank open at the start and at the end. */
async function changeGear(s: Session, plan: DuelPlan): Promise<string | null> {
    const bankS = s as unknown as BankFastSession, state = () => s.sdk.getState()!;
    const missing = plan.worn.filter(w => !countAny(state().equipment, wearForms(w.id)));
    const spare = state().equipment.filter(e => e.slot !== 13 && !plan.worn.some(w => w.slot === e.slot));
    if (!missing.length && !spare.length) return null;
    const stay = new Set(missing.flatMap(w => wearForms(w.id)));
    const away = [...new Set(state().inventory.map(i => i.id))].filter(id => !stay.has(id));
    if (away.length) await depositAllFast(bankS, away.map(id => ({ id })) as never);
    const need = duelNeeds({ worn: missing, carried: [], food: 0, foods: [] }, state().inventory, [], state().bank?.items ?? []);
    if (need.length) await withdrawManyFast(bankS, need);
    await leaveBank(s as never);
    await wearKit(s, plan);
    for (const e of (s.sdk.getState()?.equipment ?? []).filter(e => e.slot !== 13 && !plan.worn.some(w => w.slot === e.slot))) void s.sdk.sendUseEquipmentItem(e.slot, 1);
    await waitTicks(s, 1);
    return openChest(s);
}

/** Drinks the boosts from the bank, wears the chosen kit and fills the pack. Returns the build, or why the account cannot fight. */
async function refit(s: Session, last: DuelPlan | null, choose: (held: ReadonlyMap<number, number>, ancient: boolean) => DuelBuild | null, log: (line: string) => void): Promise<DuelBuild | string> {
    const bankS = s as unknown as BankFastSession;
    if (modalOf(s) !== -1) { void s.sdk.sendCloseModal(); await waitTicks(s, 1); }
    if (last) await wearKit(s, last);
    let shut = await openChest(s);
    if (shut) return shut;
    const state = () => s.sdk.getState()!;
    const bank = () => state().bank?.items ?? [];
    const held = new Map<number, number>();
    for (const i of [...bank(), ...state().inventory, ...state().equipment]) held.set(i.id, (held.get(i.id) ?? 0) + i.count);
    const build = choose(held, viewOf(s).var?.[ANCIENT_BOOK] === 1);
    if (!build) return 'no build of the book is complete in the bank';
    // Without a piece that the account does not own, else each refit changes the gear again to look for it.
    const whole = duelPlan(build.kit), plan = { ...whole, worn: whole.worn.filter(w => wearForms(w.id).some(id => held.has(id))) };
    shut = await changeGear(s, plan);
    if (shut) return shut;
    const low = (b: (typeof BOOSTS)[number]) => { const k = state().skills.find(x => x.name === b.skill); return !b.skill || !k || k.level < k.baseLevel + 3; };
    // The emptiest potion first, so the bank keeps no pile of single doses.
    const drinks = BOOSTS.filter(low).flatMap(b => { const id = [...b.ids].reverse().find(i => countOf(bank(), i) > 0); return id === undefined ? [] : [{ ...b, id }]; });
    if (drinks.length) {
        if (28 - state().inventory.length < drinks.length) await depositAllFast(bankS, plan.foods.map(id => ({ id })) as never);
        await withdrawManyFast(bankS, drinks.map(d => ({ id: d.id, amount: 1 })));
        await leaveBank(s as never);
        for (const d of drinks) {
            const op = packOp(s, d.ids, /^Drink$/i);
            if (!op) { log(`DUEL no ${d.name} to drink`); continue; }
            const before = JSON.stringify(state().inventory.find(i => i.slot === op.slot));
            void s.sdk.sendUseItem(op.slot, op.op);
            await waitUntil(s, st => JSON.stringify(st.inventory.find((i: { slot: number }) => i.slot === op.slot)) !== before, { timeoutTicks: 4 });
            await waitTicks(s, 2);
        }
        shut = await openChest(s);
        if (shut) return shut;
    }
    const keep = new Set([...plan.carried.map(c => c.id), ...plan.worn.flatMap(w => wearForms(w.id)), ...plan.foods]);
    const waste = [...new Set(state().inventory.map(i => i.id))].filter(id => !keep.has(id) || id === VIAL);
    if (waste.length) await depositAllFast(bankS, waste.map(id => ({ id })) as never);
    const need = duelNeeds(plan, state().inventory, state().equipment, bank());
    if (need.length) await withdrawManyFast(bankS, need);
    await leaveBank(s as never);
    await wearKit(s, plan);
    const food = countAny(state().inventory, plan.foods);
    if (food < Math.ceil(plan.food / 2)) return `only ${food} food for a duel`;
    const bare = whole.worn.filter(w => w.slot !== 12 && !countAny(state().equipment, wearForms(w.id)));
    if (bare.length) log(`DUEL not worn: ${bare.map(b => b.id).join(',')}`);
    return build;
}

/** Challenges the rival and accepts both screens. Returns null when the server took the duel, else the reason to stop. */
export async function agree(s: Session, cfg: DuelConfig): Promise<string | null> {
    const start = s.tick(), want = nameKey(cfg.rival);
    // The wait for a rival is no stall.
    declarePlannedWait(s, 'duel rival', Math.min(cfg.waitTicks, PLANNED_WAIT_MAX_TICKS));
    let challengeAt = start, acceptAt = start, walkAt = start, shown = -1, badSince = -1;
    for (;;) {
        if (!await nextTick(s)) return 'session ended';
        const now = s.tick(), state = s.sdk.getState(), modal = modalOf(s);
        if (!state?.player) continue;
        if (state.gameMessages.some(m => m.tick >= start && isGameText(m) && /^accepted stake and duel options\.$/i.test(m.text.trim()))) return null;
        const second = modal === DUEL_UI.confirm;
        if (modal === DUEL_UI.select || second) {
            // The panels arrive with the screen: the check runs from the next tick on.
            if (modal !== shown) { shown = modal; acceptAt = now + 1; badSince = -1; continue; }
            const refusal = duelRefusal(readDuelScreen(viewOf(s), second));
            if (refusal) {
                if (badSince < 0) { badSince = now; cfg.log(`DUEL not accepted: ${refusal}`); }
                // The rival can clear its stake or rule on the first screen. The second screen is final.
                if (second || now - badSince > 25) { void s.sdk.sendCloseModal(); return refusal; }
                continue;
            }
            badSince = -1;
            if (now >= acceptAt) { void s.sdk.sendClickComponent(second ? DUEL_UI.confirmAccept : DUEL_UI.selectAccept); acceptAt = now + 5; }
            continue;
        }
        shown = -1;
        if (now - start > cfg.waitTicks) return `no duel with ${cfg.rival} in ${cfg.waitTicks} ticks`;
        if (cfg.halt()) return 'stop requested';
        if (modal !== -1) { void s.sdk.sendCloseModal(); continue; }
        const rival = state.nearbyPlayers.find(p => nameKey(p.name) === want);
        if (rival && now >= challengeAt) { void s.sdk.sendInteractPlayer(rival.index, CHALLENGE_OP); challengeAt = now + 6; }
        // The altar is 17 tiles from the chest: an account that waits there never sees a rival at the chest.
        if (!rival && now >= walkAt && Math.max(Math.abs(state.player.worldX - DUEL_POST.x), Math.abs(state.player.worldZ - DUEL_POST.z)) > 3) {
            void s.sdk.sendWalk(DUEL_POST.x, DUEL_POST.z, true); walkAt = now + 10;
        }
    }
}

/** The options of one fight: the champion, then the build, then the profile file. */
const duelOptions = (build: DuelBuild, json: string) => sparOptions('champion', JSON.stringify({ ...build.options, ...JSON.parse(json) as object }), kitSwitches(build.kit), FIGHT_CAP, kitOptions(build.kit));

/**
 * The HP floor of the session gives way to the fight while the account stands in a pit and the duel goes on: it eats at two
 * max hits (66 of 99 in the first live duel) and runs from the rival when the food is gone. A lost duel costs no items.
 * Returns the function that gives the session back to the floor.
 */
export function ownEating(s: Pick<Session, 'sdk'>, over: () => boolean): () => void {
    const floor = hpFloorOf(s);
    floor?.configure({ plannedLowHp: () => {
        const p = s.sdk.getState()?.player;
        return !over() && !!p && !!pitMiddle({ x: p.worldX, z: p.worldZ });
    } });
    return () => floor?.configure({ plannedLowHp: undefined });
}

/** Waits for "FIGHT!", fights to the end of the duel and returns to the challenge area. */
async function fightDuel(s: Session, cfg: DuelConfig, build: DuelBuild, profile: DuelProfile, duel: number): Promise<(Omit<DuelRecord, 'gap' | 'refit'> & { from: number; to: number }) | string> {
    const agreed = s.tick();
    let walkAt = 0;
    /** Walks to the middle of the pit while the rival is out of view. Returns true when the rival is in view. */
    const meet = (): boolean => {
        const state = s.sdk.getState(), at = state?.player && pitMiddle({ x: state.player.worldX, z: state.player.worldZ });
        if (state?.nearbyPlayers.some(p => nameKey(p.name) === nameKey(cfg.rival))) return true;
        if (at && s.tick() >= walkAt) { void s.sdk.sendWalk(at.x, at.z, true); walkAt = s.tick() + 5; }
        return false;
    };
    // The countdown is 8 ticks after the jump into the arena (duel_arena_start.rs2). A missed text starts the fight late, not never.
    if (!await waitUntil(s, () => { meet(); return /^fight!$/i.test(viewOf(s).localPlayer?.chatMessage ?? ''); }, { timeoutTicks: 14 })) cfg.log(`DUEL no "FIGHT!" seen by tick ${s.tick() - agreed}`);
    const from = s.tick(), rolls: Rolls = { n: 0, met: 0 }, theirs = rivalWorn(s, cfg.rival);
    let verdict: DuelVerdict | undefined, seen = 0, taken = 0, hp = s.sdk.getState()?.player?.hp ?? 0;
    cfg.onFight?.(duel);
    const off = s.onTick(() => {
        const state = s.sdk.getState();
        if (!state?.player || verdict) return;
        if (state.player.hp < hp) taken += hp - state.player.hp;
        hp = state.player.hp;
        const rival = state.nearbyPlayers.find(p => nameKey(p.name) === nameKey(cfg.rival));
        if (rival) countRoll(rolls, s.client, rival.index, state.prayers.activePrayers);
        for (const m of state.gameMessages) {
            const id = m.observationId ?? m.tick;
            if (id <= seen || m.tick < from) continue;
            seen = id;
            const end = isGameText(m) ? duelEnd(m.text, cfg.rival) : null;
            if (end) verdict = end === 'kill' ? 'win' : end === 'died' ? 'loss' : 'draw';
        }
        // A rival that left the game gives no text, only the winner's window.
        if (modalOf(s) === DUEL_UI.win) verdict = 'win';
    });
    const floorBack = ownEating(s, () => verdict !== undefined);
    const sum = { dealt: 0, eaten: 0, specs: 0, freezes: 0, attacks: { magic: 0, ranged: 0, melee: 0 } };
    let foodLeft = 0;
    try {
        while (!verdict && s.tick() - from < FIGHT_CAP + 50) {
            if (!meet()) { if (!await nextTick(s)) return 'session ended'; continue; }
            const options = duelOptions(build, profile.json);
            const r = await fightPlayer(s, cfg.rival, { ...options, arena: true, stop: () => verdict !== undefined, log: cfg.log });
            sum.dealt += r.dealt; sum.eaten += r.eaten; sum.specs += r.specs; sum.freezes += r.freezes;
            for (const style of ['magic', 'ranged', 'melee'] as const) sum.attacks[style] += r.attacks[style];
            if (r.outcome === 'session ended') return 'session ended';
            if (r.outcome === 'died') verdict ??= 'loss';
            if (!verdict && !await nextTick(s)) return 'session ended';
        }
        const foods = new Set(FOODS.map(itemId));
        foodLeft = (s.sdk.getState()?.inventory ?? []).filter(i => foods.has(i.id)).length;
    } finally { off(); floorBack(); }
    const to = s.tick();
    if (!verdict) return 'the duel did not end';
    if (!await waitUntil(s, st => inReturnArea({ x: st.player.worldX, z: st.player.worldZ }) && st.player.hp > 0, { timeoutTicks: 20 })) return `not back in the challenge area after a ${verdict}`;
    return { at: new Date().toISOString(), account: s.name, rival: cfg.rival, build: build.name, kit: build.kit, rivalArmour: armourOf(theirs), rivalWorn: theirs.map(id => objPack().get(id) ?? String(id)), profile: profile.label, verdict, score: duelScore(verdict, sum.dealt, taken), ticks: to - from, taken, rolls, foodLeft, ...sum, from, to };
}

/**
 * Fills Prayer at the altar beside the arena, so that each dose is left for the fight. The server fills every skill after a
 * duel (duel_arena_finish.rs2 duel_reset_all), so only a start with points missing makes the walk. A failed walk does not end the duels.
 */
export async function fullPrayer(s: Session, log: (line: string) => void, recharge: typeof rechargePrayerNearest = rechargePrayerNearest): Promise<void> {
    const st = s.sdk.getState(), base = st?.skills.find(k => k.name === 'Prayer')?.baseLevel ?? 1, points = st?.prayers.prayerPoints ?? base;
    if (points >= base) return;
    const { getWorld } = await import('../../../core/src/bot');
    const altars = PRAYER_ALTARS.filter(a => a.name === 'Duel Arena Altar');
    const r = await recharge(s, await getWorld(), { altars });
    log(`DUEL prayer ${r.before} to ${r.after} of ${r.base} in ${r.ticks} ticks${r.ok ? '' : ` (${r.detail ?? 'not full'})`}`);
}

/** Fights up to `cfg.duels` duels. The reason for an early end is in `stop`. */
export async function runDuels(s: Session, cfg: DuelConfig): Promise<DuelRun> {
    const records: DuelRecord[] = [], file = join(cfg.dir, `${s.name.toLowerCase()}.json`);
    let profile = CHAMPION_PROFILE, lastEnd: number | null = null, plan: DuelPlan | null = null, seen: DuelArmour | null = null;
    const done = (stop: string | null): DuelRun => ({ records, stop });
    while (records.length < cfg.duels) {
        if (cfg.halt()) return done('stop requested');
        // What the rival wears now; out of view, what it wore in the last duel.
        const look = () => { seen = armourOf(rivalWorn(s, cfg.rival)) ?? seen; return seen; };
        const refitFrom = s.tick();
        const build = await refit(s, plan, (held, ancient) => cfg.build ? (canBring(cfg.build, held, ancient) || !cfg.build.options.rotation ? cfg.build : null) : chooseBuild(look(), held, ancient), cfg.log);
        const refitTicks = s.tick() - refitFrom;
        if (typeof build === 'string') return done(build);
        plan = duelPlan(build.kit);
        cfg.log(`DUEL build ${build.name} against ${seen ?? 'unknown armour'}`);
        let text: string | null = null;
        try { text = readFileSync(file, 'utf8'); } catch { /* no file: the champion */ }
        const read = readDuelProfile(text, profile, json => duelOptions(build, json));
        if (read.error) cfg.log(`DUEL profile ${file} not used (${read.error}): the last good one stays`);
        profile = read.profile;
        const st = s.sdk.getState()!, had = new Set([...st.inventory, ...st.equipment].map(i => i.id));
        await fullPrayer(s, cfg.log);
        const refused = await agree(s, cfg);
        if (refused) return done(refused);
        const fought = await fightDuel(s, cfg, build, profile, records.length + 1);
        if (typeof fought === 'string') return done(fought);
        const { from, to, ...row } = fought, record: DuelRecord = { ...row, gap: lastEnd === null ? null : from - lastEnd, refit: refitTicks };
        lastEnd = to; seen = record.rivalArmour ?? seen;
        records.push(record);
        cfg.log(`DUEL ${JSON.stringify(record)}`);
        mkdirSync(cfg.dir, { recursive: true });
        appendFileSync(join(cfg.dir, `${s.name.toLowerCase()}.ndjson`), `${JSON.stringify(record)}\n`);
        await wearKit(s, plan);
        const now = s.sdk.getState(), lost = now ? duelGearLost(plan, had, now.inventory, now.equipment) : [];
        if (lost.length) return done(`gear lost: ${lost.join(',')}`);
    }
    return done(null);
}

export async function runDuelCli(argv: readonly string[], env: Record<string, string | undefined> = process.env): Promise<number> {
    const [account, rival, count] = argv;
    if (!account || !rival) { console.log('RESULT fail usage: bun scripts/aio-pvp.ts <account> duel <rival> [duels] [DUEL_KIT=kit]'); return 2; }
    const duels = Number(count ?? 10), kit = env.DUEL_KIT ?? 'book', waitFor = Number(env.DUEL_WAIT ?? 1500);
    if (!Number.isSafeInteger(duels) || duels < 1 || !Number.isSafeInteger(waitFor) || waitFor < 1) { console.log('RESULT fail duel: the duels and DUEL_WAIT must be whole numbers from 1'); return 2; }
    const partnerKit = env.DUEL_PARTNER_KIT ?? kit;
    const build = buildOf(kit), partnerBuild = buildOf(partnerKit);
    const { openBot, finish } = await import('../../../core/src/bot');
    let halted: string | undefined;
    // A lost duel is part of the plan: the account plays on, and it writes no death alert.
    const cut = env.DUEL_CUT === '1';
    const open = (name: string, mayDrop = false) => openBot(name, {
        continueAfterDeath: true, plannedDeath: at => at.x >= 3328 && at.x < 3392 && at.z >= 3200 && at.z < 3267,
        onStop: async (_s, reason) => { halted ??= reason; }, stopLimit: false,
        // A partner that is cut on purpose ends alone: the other side still has its duel to win.
        ...(mayDrop ? { onSessionEnd: async () => {} } : {}),
    });
    const s = await open(account), partner = env.DUEL_PARTNER === '1' ? await open(rival, cut) : null;
    const config = (me: Session, against: string): DuelConfig => ({
        rival: against, duels, build, waitTicks: waitFor, dir: env.DUEL_DIR ?? join(REPO_ROOT, '.practice', 'duel'),
        log: line => console.log(partner ? `[${me.name}] ${line}` : line), halt: () => halted !== undefined || isStopFilePresent(me.name),
    });
    const [run, other] = await Promise.all([
        runDuels(s, config(s, rival)),
        partner ? runDuels(partner, { ...config(partner, account), build: partnerBuild, ...(cut ? { onFight: duel => { if (duel === duels) cutSession(partner); } } : {}) }) : null,
    ]);
    const { records, stop } = run, wins = records.filter(r => r.verdict === 'win').length, losses = records.filter(r => r.verdict === 'loss').length;
    const gaps = records.flatMap(r => r.gap ?? []).sort((a, b) => a - b);
    const otherOk = !other || other.stop === null || cut && other.records.length >= duels - 1;
    const ok = stop === null && records.length === duels && otherOk;
    await finish(partner && !cut ? [s, partner] : [s], ok, `duels=${records.length} of=${duels} wins=${wins} losses=${losses} draws=${records.length - wins - losses} kit=${kit} builds=${records.map(r => r.build).join(',')} `
        + `gapMedian=${gaps[gaps.length >> 1] ?? 'none'} gapMax=${gaps.at(-1) ?? 'none'} score=${records.length ? Math.round(records.reduce((n, r) => n + r.score, 0) / records.length) : 'none'} `
        + `nets=${records.map(r => ((r.dealt - r.taken) * 100 / Math.max(1, r.ticks)).toFixed(1)).join(',')}`
        + `${stop ? ` stop=${JSON.stringify(stop)}` : ''}${other?.stop ? ` partnerStop=${JSON.stringify(other.stop)}` : ''}`);
    return ok ? 0 : 1;
}

/** Practice only: closes the partner's connection with no logout, as a lost network does. */
function cutSession(s: Session): void {
    const socket = transportParts(s.client).socket as { close?: () => void } | undefined;
    if (typeof socket?.close !== 'function') throw Error('duel: the connection of the partner is not in reach');
    console.log(`DUEL_CUT ${s.name}`);
    socket.close();
}
