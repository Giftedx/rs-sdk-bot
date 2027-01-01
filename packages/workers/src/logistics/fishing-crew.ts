// The helpers of a Fishing 1 to 99 run by Sea Slug, and the run of the new account between them. A caster sends the account
// to Camelot with Teleother, at the start and after the quest. A guard kills the bear near Caroline and then the
// highwayman at the Seers' river, which both attack an account of combat level 3. The account reaches Firemaking 30 on
// the run to Caroline: a tinderbox on a log of the backpack rolls in the input step, so a walk click of the same tick
// keeps the account in motion.
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { componentId } from '../../../core/src/logout';
import { loadPathfinding } from '../../../core/src/pathcache';
import { waitTicks } from '../../../core/src/ticks';
import { expandPath } from '../../../core/src/walk/path';
import { CAMELOT_LANDING, castTeleother } from './smithing-relay';

type Tile = { x: number; z: number };
type Stop = () => boolean;

const TINDERBOX = 590, LOGS = 1511, OAK_LOGS = 1521, FLY_ROD = 309, FEATHER = 314, TORCH = 596, KNIFE = 946, SWAMP_PASTE = 1941;
const SOUL = 566, LAW = 563, AIR = 556;

/** What the supplier trades. With the tinderbox of the tutorial it fills the backpack. 5% of the runs use up these logs below Firemaking 30. */
export const FISHING_CREW_SUPPLIES: Readonly<Record<number, number>> = {
    [FLY_ROD]: 1, [FEATHER]: 1200, [TORCH]: 1, [KNIFE]: 1, [SWAMP_PASTE]: 1, [LOGS]: 15, [OAK_LOGS]: 7,
};
/** Two casts of Teleother Camelot, one spare, and the caster's own Camelot Teleport. */
export const FISHING_CASTER_RUNES: Readonly<Record<number, number>> = { [SOUL]: 6, [LAW]: 4, [AIR]: 5 };
export const FISHING_CASTER_MAGIC = 90;

export const CAROLINE_TILE = { x: 2717, z: 3303 } as const;
export const SEERS_RIVER_TILE = { x: 2728, z: 3525 } as const;
export const BEAR_POST = { x: 2718, z: 3330 } as const;
export const RIVER_POST = { x: 2729, z: 3525 } as const;
const BEAR = /^(brown )?bear$/i, HIGHWAYMAN = /^highwayman$/i;
// The guard stays near the account at the river. A chase to the far side of the houses leaves the account open.
const BEAR_REACH = 12, RIVER_REACH = 7;

const QUEST_ITEMS: ReadonlySet<number> = new Set([FLY_ROD, FEATHER, TORCH, KNIFE, SWAMP_PASTE, TINDERBOX]);
const FISHING_ITEMS: ReadonlySet<number> = new Set([FLY_ROD, FEATHER, KNIFE]);

const at = (s: Session): Tile => { const p = s.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const send = (s: Session, action: Record<string, unknown>) => void s.direct({ ...action, reason: 'SDK' } as Parameters<Session['direct']>[0]);
const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const slotOf = (s: Session, id: number) => s.sdk.getInventory().find(i => i.id === id)?.slot;
const firemaking = (s: Session) => s.sdk.getSkill('Firemaking')?.baseLevel ?? 1;
const lower = (x: string) => x.toLowerCase().replace(/[\s_\u00a0-]+/g, ' ');
const RUN_ON = 153, RUN_VARP = 173, RETALIATE_ON = 150;
const runIsOn = (s: Session) => ((s.client as { var?: number[] } | undefined)?.var?.[RUN_VARP] ?? 0) === 1;

/** Every tile of the shortest way, with the start. Call loadPathfinding() first. */
export async function tilesBetween(from: Tile, to: Tile): Promise<Tile[]> {
    await loadPathfinding();
    const { findLongPath } = await import('../../../../vendor/rs-sdk/sdk/pathfinding');
    const way = [{ x: from.x, z: from.z }, ...expandPath(from, findLongPath(0, from.x, from.z, to.x, to.z, 500, []))];
    if (far(way.at(-1)!, to) > 1) throw Error(`no way from ${from.x},${from.z} to ${to.x},${to.z}`);
    return way;
}

/** The log for the next try. One normal log stays in the backpack: the knife needs it at the river. */
export function logToLight(level: number, logs: number, oaks: number): number | undefined {
    if (level >= 30) return undefined;
    if (level >= 15 && oaks > 0) return OAK_LOGS;
    return logs > 1 ? LOGS : undefined;
}

/** The first tick for the next try. The server sets a pause of 3 ticks for the first try of a fire and 4 for the others
 *  (firemaking.rs2). `sentAt` is the tick of the click. A click that used no log did nothing, so the next one goes at once. */
export function nextTryTick(now: number, sentAt: number, seen: { lit: boolean; logUsed: boolean; firstTry: boolean }): number {
    if (seen.lit) return sentAt + 4;
    if (seen.logUsed) return sentAt + (seen.firstTry ? 3 : 4);
    return now;
}

/** The slots to drop: everything outside `keep`, and all normal logs but one. */
export function spareSlots(items: readonly { id: number; slot: number }[], keep: ReadonlySet<number>, limit: number): number[] {
    const log = items.find(i => i.id === LOGS)?.slot;
    return items.filter(i => (i.id === LOGS ? i.slot !== log : !keep.has(i.id))).slice(0, limit).map(i => i.slot);
}

interface RunOptions { stop: Stop; tol?: number; light?: boolean; keep?: ReadonlySet<number>; until?: Stop }

/** Run along `tiles`. `light` trains Firemaking to 30 on the way. `keep` drops the other items when no log burns. */
export async function runTiles(s: Session, tiles: readonly Tile[], o: RunOptions): Promise<{ ticks: number; tries: number }> {
    const goal = tiles.at(-1)!, start = s.tick(), limit = start + tiles.length + 60;
    const attemptTick = () => Math.max(-1, ...(s.sdk.getState()?.gameMessages ?? []).filter(m => /^You attempt to light/.test(m.text)).map(m => m.tick));
    let i = 0, tries = 0, nextTry = start;
    let sent: { tick: number; xp: number; logs: number; attempt: number } | undefined;
    const logCount = () => held(s, LOGS) + held(s, OAK_LOGS), xp = () => s.sdk.getSkillXp('Firemaking') ?? 0;
    while (!o.stop() && !o.until?.()) {
        if (s.tick() > limit) throw Error(`run to ${goal.x},${goal.z} stopped at ${at(s).x},${at(s).z}`);
        const me = at(s);
        for (let k = Math.min(tiles.length - 1, i + 12); k >= i; k--) if (far(me, tiles[k]!) <= 1) { i = k; break; }
        if (sent) {
            nextTry = nextTryTick(s.tick(), sent.tick, { lit: xp() > sent.xp, logUsed: logCount() < sent.logs, firstTry: attemptTick() > sent.attempt });
            sent = undefined;
        }
        const log = o.light ? logToLight(firemaking(s), held(s, LOGS), held(s, OAK_LOGS)) : undefined;
        if (log === undefined && far(me, goal) <= (o.tol ?? 1)) break;
        if (log !== undefined) {
            const from = slotOf(s, TINDERBOX), to = slotOf(s, log);
            if (from === undefined) throw Error('no tinderbox for the run');
            if (s.tick() >= nextTry && to !== undefined) {
                sent = { tick: s.tick(), xp: xp(), logs: logCount(), attempt: attemptTick() };
                tries++;
                send(s, { type: 'useItemOnItem', sourceSlot: from, targetSlot: to });
            }
        } else if (o.keep) for (const slot of spareSlots(s.sdk.getInventory(), o.keep, 4)) send(s, { type: 'dropItem', slot });
        // The walk click comes last, because an item click ends the walk.
        const to = tiles[Math.min(tiles.length - 1, i + 18)]!;
        send(s, { type: 'walkTo', x: to.x, z: to.z, running: true });
        await waitTicks(s, 1);
    }
    return { ticks: s.tick() - start, tries };
}

/** Accept the teleport offer and close any other screen until the account stands at Camelot. */
export async function takeCamelotOffer(s: Session, stop: Stop, maxTicks = 60): Promise<number> {
    const offer = componentId('teleport_other'), accept = componentId('teleport_other:teleport_accept'), start = s.tick();
    while (far(at(s), CAMELOT_LANDING) >= 12 && !stop()) {
        if (s.tick() - start > maxTicks) throw Error('Teleother Camelot did not arrive');
        const st = s.sdk.getState();
        if (st?.modalOpen && st.modalInterface === offer) send(s, { type: 'clickComponent', componentId: accept });
        else if (st?.modalOpen || st?.dialog?.isOpen) send(s, { type: 'closeModal' });
        await waitTicks(s, 1);
    }
    return s.tick() - start;
}

/** Turn Accept Aid on (its default is off) and drop the starter items, but for one tinderbox. The server reads 5 packets in a tick. */
export async function clearStarterPack(s: Session, stop: Stop): Promise<void> {
    const tinderbox = slotOf(s, TINDERBOX);
    const slots = s.sdk.getInventory().map(i => i.slot).filter(slot => slot !== tinderbox);
    const drop = (from: number, to: number) => { for (const slot of slots.slice(from, to)) send(s, { type: 'dropItem', slot }); };
    drop(0, 3);
    await waitTicks(s, 1);
    // The options tab opens one tick after the tutorial. It is one of two interfaces, one for each detail mode.
    for (const c of ['options:accept_aid_on', 'options_ld:com_33'] as const) send(s, { type: 'clickComponent', componentId: componentId(c) });
    for (let i = 3; i < slots.length && !stop(); i += 5) {
        drop(i, i + 5);
        if (i + 5 < slots.length) await waitTicks(s, 1);
    }
}

export type CrewPhase = 'start' | 'traded' | 'caroline' | 'quest-done' | 'river' | 'over';
const ORDER: readonly CrewPhase[] = ['start', 'traded', 'caroline', 'quest-done', 'river', 'over'];
/** The stage of the run that the helpers of the same process wait for. */
export class CrewClock {
    private phase: CrewPhase = 'start';
    reached(p: CrewPhase): boolean { return ORDER.indexOf(this.phase) >= ORDER.indexOf(p); }
    set(p: CrewPhase): void { if (!this.reached(p)) this.phase = p; }
}

/** What is wrong with the helpers. Ask before the login of the new account, which starts its clock. */
export function crewFaults(supplier: readonly { id: number; count: number }[], caster: { magic: number; items: readonly { id: number; count: number }[] }): string[] {
    const short = (who: string, items: readonly { id: number; count: number }[], want: Readonly<Record<number, number>>) =>
        Object.entries(want).filter(([id, n]) => countById(items, Number(id)) < n).map(([id, n]) => `${who} holds ${countById(items, Number(id))} of ${n} of item ${id}`);
    return [
        ...short('supplier', supplier, FISHING_CREW_SUPPLIES),
        ...short('caster', caster.items, FISHING_CASTER_RUNES),
        ...(caster.magic < FISHING_CASTER_MAGIC ? [`caster has Magic ${caster.magic}, Teleother Camelot needs ${FISHING_CASTER_MAGIC}`] : []),
    ];
}

/** Caster side: Teleother at the trade, a run to Caroline during the quest, and Teleother again after it. */
export async function runFishingCaster(s: Session, account: string, clock: CrewClock, stop: Stop): Promise<void> {
    const ended = () => stop() || clock.reached('over');
    while (!clock.reached('traded') && !ended()) await waitTicks(s, 1);
    if (!await castTeleother(s, account, ended)) return;
    await runTiles(s, await tilesBetween(at(s), CAROLINE_TILE), { stop: ended });
    while (!clock.reached('quest-done') && !ended()) await waitTicks(s, 1);
    const spell = componentId('magic:teleother_camelot');
    let souls = held(s, SOUL), castAt = -20;
    while (!clock.reached('river') && !ended()) {
        if (held(s, SOUL) < souls) { souls = held(s, SOUL); castAt = s.tick(); }
        const target = s.sdk.getNearbyPlayers().find(p => lower(p.name) === lower(account));
        // The spell has a pause of 10 ticks. A refused cast (the account has a screen open) takes no rune and has no pause.
        if (target && s.tick() - castAt >= 11) send(s, { type: 'spellOnPlayer', playerIndex: target.index, spellComponent: spell });
        await waitTicks(s, 1);
    }
}

/** Kill `name` near `post` each time it appears. */
async function holdPost(s: Session, name: RegExp, post: Tile, reach: number, stop: Stop): Promise<void> {
    let hitAt = -99, still = 0, was = at(s), index = -1;
    while (!stop()) {
        const me = at(s);
        still = far(me, was) === 0 ? still + 1 : 0;
        was = me;
        const npc = (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => name.test(n.name) && far(n, post) <= reach).sort((a, b) => a.distance - b.distance)[0];
        const attack = npc?.optionsWithIndex.find(o => /^attack$/i.test(o.text));
        if ((npc?.index ?? -1) !== index) { index = npc?.index ?? -1; hitAt = -99; }
        // The server walks to an NPC in a straight line and stops at a wall. Take the real way then, if it is short.
        const goal = npc ? (npc.distance > 1 && still >= 3 ? { x: npc.x, z: npc.z } : undefined) : far(me, post) > 1 ? post : undefined;
        const way = goal ? await tilesBetween(me, goal).catch(() => []) : [];
        if (way.length > 1 && way.length <= 30) {
            const to = way[Math.min(way.length - 1, 6)]!;
            send(s, { type: 'walkTo', x: to.x, z: to.z, running: true });
            hitAt = -99;
            still = 0;
        } else if (npc && attack && s.tick() - hitAt >= 8) {
            hitAt = s.tick();
            send(s, { type: 'interactNpc', npcIndex: npc.index, optionIndex: attack.opIndex });
        }
        await waitTicks(s, 1);
    }
}

/** Put the guard beside the bear. Call it before the login of the new account. */
export async function placeGuard(s: Session, stop: Stop): Promise<void> {
    send(s, { type: 'clickComponent', componentId: RETALIATE_ON });
    if (!runIsOn(s)) send(s, { type: 'clickComponent', componentId: RUN_ON });
    if (far(at(s), BEAR_POST) > 2) await runTiles(s, await tilesBetween(at(s), BEAR_POST), { stop, tol: 2 });
}

/** Guard side: the bear until the account is past it, then the highwayman until the end. */
export async function runFishingGuard(s: Session, clock: CrewClock, stop: Stop): Promise<void> {
    const ended = () => stop() || clock.reached('over');
    await holdPost(s, BEAR, BEAR_POST, BEAR_REACH, () => ended() || clock.reached('caroline'));
    if (ended()) return;
    await runTiles(s, await tilesBetween(at(s), RIVER_POST), { stop: ended, tol: 2 });
    await holdPost(s, HIGHWAYMAN, RIVER_POST, RIVER_REACH, ended);
}

/** Account side: Teleother to Camelot, then the run to Caroline with Firemaking 1 to 30 on the way. */
export async function travelToCaroline(s: Session, clock: CrewClock, stop: Stop): Promise<void> {
    if (!runIsOn(s)) send(s, { type: 'clickComponent', componentId: RUN_ON });
    await takeCamelotOffer(s, stop);
    const { tries } = await runTiles(s, await tilesBetween(at(s), CAROLINE_TILE), { stop, light: true, keep: QUEST_ITEMS });
    clock.set('caroline');
    if (stop()) return;
    if (firemaking(s) < 30) throw Error(`Firemaking ${firemaking(s)} of 30 after ${tries} logs: start a new account`);
}

/** Account side: Teleother to Camelot after the quest, then the run to the first fishing spot of the Seers' river. */
export async function travelToSeersRiver(s: Session, clock: CrewClock, stop: Stop): Promise<void> {
    clock.set('quest-done');
    await takeCamelotOffer(s, stop);
    const spotNear = () => (s.sdk.getState()?.nearbyNpcs ?? []).some(n => /fishing spot/i.test(n.name) && far(at(s), n) <= 3);
    await runTiles(s, await tilesBetween(at(s), SEERS_RIVER_TILE), { stop, tol: 2, keep: FISHING_ITEMS, until: spotNear });
    clock.set('river');
}
