// Plays the oaks south of Falador with one rat (rat-oaks.ts): take the rat from the pen, bring it to the oaks, and chop to the target.
import { initPathfinding } from '../../../../vendor/rs-sdk/sdk/pathfinding';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { RETALIATE_ON } from '../../../core/src/retaliate';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { xpForLevel } from '../../../core/src/xp-curve';
import { KNIFE, NORMAL_LOGS, OAK_LOGS } from './knife-reset';
import {
    bowPlanFor, FARM_TREES, FIELD_DOOR, FIELD_GATE, firstGuess, follow, idOf, inMap, LURE_GOAL, nearTree, NO_RAT, oneStep, OPEN_LEAVES, PEN_DOORS, planLure, planRatBeat, planWalk, RAT_DOOR, ownRat, ratHeld, RAT_SPAWN, RAT_SWING,
    SHOT_STAND, steelChance, steelWorth, tileOf, type Gate, type Guess, type RatBeat, type RatInput, type Seen, type Tile,
} from './rat-oaks';

const SHORTBOW = 841, ARROWS = 882;
type Stop = () => boolean;
const here = (s: Session): Tile | undefined => { const p = s.sdk.getState()?.player; return p ? [p.worldX, p.worldZ] : undefined; };
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const send = (s: Session, a: Record<string, unknown>) => s.direct({ ...a, reason: 'SDK' } as never);
const walk = (s: Session, to: Tile, running = true) => send(s, { type: 'walkTo', x: to[0], z: to[1], running });
const wornArrows = (s: Session) => s.sdk.getState()?.equipment.find(i => i?.id === ARROWS);

/** The tiles of the other monsters, which the rat cannot enter. */
function busyTiles(s: Session, ratIndex: number): Set<number> {
    const out = new Set<number>();
    for (const n of s.sdk.getState()?.nearbyNpcs ?? []) for (let i = 0, size = n.size ?? 1; n.index !== ratIndex && i < size * size; i++) {
        const x = (n.tileX ?? n.x) + (i % size), z = (n.tileZ ?? n.z) + Math.floor(i / size);
        if (inMap(x, z)) out.add(idOf(x, z));
    }
    return out;
}

/** The click that opens the closed door on `at`, or shuts the open one. Undefined when the door has no such option or is out of view. */
function doorClick(s: Session, at: Tile, verb: RegExp) {
    for (const l of s.sdk.getState()?.nearbyLocs ?? []) {
        if (l.x !== at[0] || l.z !== at[1] || !/door|gate/i.test(l.name)) continue;
        const op = l.optionsWithIndex.find(o => verb.test(o.text));
        if (op) return { type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op.opIndex };
    }
    return undefined;
}
const closedDoor = (s: Session, at: Tile) => doorClick(s, at, /^open$/i);
async function openDoor(s: Session, at: Tile, stop: Stop): Promise<void> {
    for (let i = 0; i < 6 && !stop(); i++) {
        const door = closedDoor(s, at);
        if (!door) return;
        await send(s, door);
        await waitUntil(s, () => stop() || !closedDoor(s, at), { timeoutTicks: 12 });
    }
    if (!stop()) throw Error(`the door at ${at.join(',')} did not open`);
}
async function goTo(s: Session, to: Tile, stop: Stop, within = 0): Promise<void> {
    for (let i = 0; i < 5 && !stop(); i++) {
        const at = here(s);
        if (at && far(at, to) <= within) return;
        await walk(s, to);
        await waitUntil(s, () => stop() || (here(s) !== undefined && far(here(s)!, to) <= within), { timeoutTicks: 30 });
    }
    if (!stop()) throw Error(`no way to ${to.join(',')} from ${here(s)?.join(',')}`);
}

async function wield(s: Session, ...ids: number[]): Promise<void> {
    await Promise.all(ids.map(id => {
        const item = s.sdk.getInventory().find(i => i.id === id), op = item?.optionsWithIndex?.find(o => /^wield$/i.test(o.text))?.opIndex;
        return item && op !== undefined ? send(s, { type: 'useInventoryItem', slot: item.slot, optionIndex: op }) : undefined;
    }));
    await waitTicks(s, 1);
}

/** Wields the bow and the arrows, and sets the rapid style and auto-retaliate. */
export async function readyBow(s: Session): Promise<void> {
    await wield(s, SHORTBOW, ARROWS);
    for (let i = 0; i < 5; i++) {
        await send(s, { type: 'setCombatStyle', style: 1 });
        if (await waitUntil(s, () => s.sdk.getState()?.combatStyle?.currentStyle === 1, { timeoutTicks: 2 })) break;
    }
    await send(s, { type: 'clickComponent', componentId: RETALIATE_ON });
}

const rats = (s: Session) => (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => /^rat$/i.test(n.name) && n.hp !== 0)
    .map(n => ({ npc: n, at: [n.tileX ?? n.x, n.tileZ ?? n.z] as Tile })).filter(r => inMap(...r.at));
const selfFace = (s: Session): number | undefined => {
    const slot = (s.client as { selfSlot?: unknown } | undefined)?.selfSlot;
    return typeof slot === 'number' && slot >= 0 ? 32768 + slot : undefined;
};

/** From the road at 3030,3288 to the pen. Opens each door that the way out needs, too. */
async function enterFarm(s: Session, stop: Stop): Promise<void> {
    await openDoor(s, PEN_DOORS[0]!, stop);
    await openDoor(s, PEN_DOORS[1]!, stop);
    await openDoor(s, FIELD_DOOR, stop);
    await openDoor(s, RAT_DOOR, stop);
    await goTo(s, SHOT_STAND, stop);
}

/** One shot at the rat of RAT_SPAWN, or one blow without arrows. The two rats of the pen have the server's spawn order, so the higher index is the right one. */
async function wakeRat(s: Session, stop: Stop, log: (l: string) => void): Promise<number> {
    for (let i = 0; i < 6 && !stop(); i++) {
        const pen = rats(s).filter(r => far(r.at, RAT_SPAWN) <= 16).sort((a, b) => b.npc.index - a.npc.index);
        const rat = pen[0];
        log(`rats ${pen.map(r => `${r.npc.index}@${r.at.join(',')}`).join(' ')}`);
        // A rat that another player killed is back after 4 ticks.
        if (!rat) { await waitTicks(s, 2); continue; }
        if (!wornArrows(s)) await wield(s, ARROWS);
        const bow = s.sdk.getState()?.equipment.find(q => q?.id === SHORTBOW);
        // A second start can have no arrows. A bow without them cannot attack, so the player strikes by hand.
        const byHand = !wornArrows(s);
        if (byHand && bow) { await send(s, { type: 'useEquipmentItem', slot: bow.slot, optionIndex: 1 }); await waitTicks(s, 1); }
        const me = selfFace(s), mine = (face: number) => (me !== undefined ? face === me : face >= 32768);
        const before = wornArrows(s)?.count ?? 0, index = rat.npc.index;
        const op = rat.npc.optionsWithIndex.find(o => /^attack$/i.test(o.text))?.opIndex ?? 2;
        await send(s, { type: 'interactNpc', npcIndex: index, optionIndex: op });
        const shot = await waitUntil(s, () => stop() || (byHand ? rats(s).some(r => r.npc.index === index && mine(r.npc.targetIndex)) : (wornArrows(s)?.count ?? 0) < before), { timeoutTicks: byHand ? 24 : 12 });
        // More shots kill the rat, so the player steps at once and puts the arrows away.
        const at = here(s);
        if (at) void walk(s, at);
        if (byHand) await wield(s, SHORTBOW);
        const worn = wornArrows(s);
        if (worn) void send(s, { type: 'useEquipmentItem', slot: worn.slot, optionIndex: 1 });
        if (shot && await waitUntil(s, () => stop() || rats(s).some(r => r.npc.index === index && mine(r.npc.targetIndex)), { timeoutTicks: 4 })) return index;
        log(`no answer from rat ${index}, arrows ${before} -> ${wornArrows(s)?.count ?? 0}`);
    }
    throw Error('the rat did not come');
}

async function lure(s: Session, index: number, stop: Stop, trace: (l: string) => void, limit: number): Promise<number> {
    const begin = s.tick(), leaf = OPEN_LEAVES[0]!;
    // The way to the oaks goes south of the leaf again, so the pass through the gate is kept.
    let past = false, west = false;
    for (let blind = 0; !stop();) {
        const at = here(s), rat = rats(s).find(r => r.npc.index === index), t = s.tick() - begin;
        if (!at || !rat || t > limit) {
            if (++blind > 6 || t > limit) throw Error(`lost the rat on the way at ${at?.join(',')} after ${t} ticks`);
            await waitTicks(s, 1);
            continue;
        }
        blind = 0;
        const shut = FIELD_GATE.map(g => closedDoor(s, g)).find(Boolean);
        past ||= !!shut && at[1] >= leaf[1] && rat.at[1] >= leaf[1];
        const busy = busyTiles(s, index), plan = (g: Gate) => planLure(at, rat.at, g, false, busy) ?? planLure(at, rat.at, g);
        let gate: Gate = past || west ? 'shut' : 'open', path = plan(gate);
        // A rat that walked to the west field by itself needs no gate: only the way with the gate shut starts there.
        if (!path && !past) {
            west = !west;
            path = plan(gate = west ? 'shut' : 'open');
        }
        trace(`LURE t=${t} me=${at.join(',')} rat=${rat.at.join(',')} gate=${shut ? 'shut' : 'open'} left=${path?.length ?? '-'} busy=${[...busy].map(i => tileOf(i)).filter(q => far(q, rat.at) <= 2).join(';')} to=${path?.[1]?.join(',') ?? '-'}`);
        if (!path) throw Error(`no way for the rat from ${rat.at.join(',')} with the player at ${at.join(',')}`);
        if (path.length <= 1) {
            if (gate === 'shut') return t;
            const close = doorClick(s, leaf, /^close$/i);
            if (close) await send(s, close);
        } else if (shut && !past && FIELD_GATE.some(g => far(at, g) <= 1)) await send(s, shut);
        else if (far(path[1]!, at) > 0) await walk(s, path[1]!, false);
        await waitTicks(s, 1);
    }
    return s.tick() - begin;
}

export interface RatOaksResult {
    lure: number; rolls: number; hits: number; damage: number; logs: number; expected: number; oaks: number; moves: number; ticks: number; noTree: number; lost: boolean; gaps: Record<number, number>; bows?: number;
}

export interface RatOaksFletch {
    readonly goalXp: number;
    readonly longbowXp?: number;
    readonly shortbowXp?: number;
}

/**
 * Brings the rat of the pen to the oaks. `limits` holds the ticks of each try: another player can kill the rat on the way.
 * After the last try the player goes to the oaks alone (index -1), where the knife alone sets the rolls.
 */
export async function takeRat(s: Session, stop: Stop, trace: (l: string) => void = () => {}, limits: readonly number[] = [200, 200]): Promise<{ index: number; lure: number }> {
    initPathfinding();
    const begin = s.tick();
    for (const [i, limit] of limits.entries()) {
        if (stop()) break;
        try {
            if (i) await s.bot.walkTo(SHOT_STAND[0], SHOT_STAND[1], 2);
            await enterFarm(s, stop);
            const index = await wakeRat(s, stop, trace);
            await lure(s, index, stop, trace, limit);
            return { index, lure: s.tick() - begin };
        } catch (e) { console.log(`NO_RAT try=${i + 1} t=${s.tick() - begin} ${e instanceof Error ? e.message : String(e)}`); }
    }
    if (!stop()) await s.bot.walkTo(LURE_GOAL[0], LURE_GOAL[1], 1);
    return { index: -1, lure: s.tick() - begin };
}

export async function runRatOaks(s: Session, ratIndex: number, o: { readonly stop: Stop; readonly done: (rolls: number, xp: number) => boolean; readonly trace?: number; /** Dropped while he chops. Without it the oak logs. */ readonly junk?: (id: number) => boolean; /** When set, cuts oak bows between rolls, on walks, and while waiting for oaks. */ readonly fletch?: RatOaksFletch }): Promise<Omit<RatOaksResult, 'lure'>> {
    initPathfinding();
    const begin = s.tick(), makeOne = componentId('skill_multi3:make1_a'), xpNow = () => s.sdk.getSkillXp('Woodcutting') ?? 0;
    const fletch = o.fletch, makeOakShort = fletch ? componentId('skill_multi2:make10_a') : 0, makeOakLong = fletch ? componentId('skill_multi2:make10_b') : 0;
    const flXpNow = () => s.sdk.getSkillXp('Fletching') ?? 0, lvl25Xp = xpForLevel(25);
    const res = { rolls: 0, hits: 0, damage: 0, logs: 0, expected: 0, oaks: 0, moves: 0, noTree: 0, lost: false, gaps: {} as Record<number, number> };
    let bowsCut = 0, flXp = flXpNow(), retal = false;
    // An oak is back a fixed time after it fell, which the server scales by its player count (woodcut.rs2, scale_by_playercount).
    const fell: (number | undefined)[] = [];
    let oakBack = 20, blocked = false, lastBeat: { t: number; beat: RatBeat } | undefined;
    const seen = new Set<number>(), refused: string[] = [];
    for (const e of (s.sdk.getState()?.combatEvents ?? [])) if (e.observationId !== undefined) seen.add(e.observationId);
    let guesses: readonly (Guess & { roll?: number; bow?: boolean })[] = firstGuess(), sent: { t: number; from: number; input: RatInput } | undefined, held = -9, swing: number | undefined, ratSeen = begin, lastRoll = begin, xp = xpNow(), level = 0, levelAt = -99, off = 0;
    while (!o.stop()) {
        const now = s.tick(), st = s.sdk.getState(), at = here(s);
        if (!st || !at || !inMap(...at)) { await waitTicks(s, 1); continue; }
        let hit = false;
        for (const e of st.combatEvents ?? []) {
            if (e.type !== 'damage_taken' || e.targetType !== 'player' || e.observationId === undefined || seen.has(e.observationId)) continue;
            seen.add(e.observationId);
            res.hits++;
            res.damage += e.damage;
            swing = e.tick;
            if (e.tick === now) hit = true;
        }
        if (hit) retal = true;
        const rat = ownRat(rats(s), ratIndex, selfFace(s));
        if (rat) ratSeen = now;
        const lvl = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
        if (lvl !== level) { level = lvl; levelAt = now; }
        const up = FARM_TREES.map(t => st.nearbyLocs.find(l => l.x === t.x && l.z === t.z && l.optionsWithIndex.some(q => /chop/i.test(q.text))));
        // Play the last tick again with what the server showed: the tile, the hit, the swing at a tree, the log and (in fletching mode) the bow cut.
        const said = (st.gameMessages ?? []).filter(m => m.tick === now).map(m => m.text);
        const flGain = fletch ? flXpNow() - flXp : 0;
        if (flGain > 0) { flXp += flGain; bowsCut++; }
        const sawBow = fletch ? (flGain > 0 || said.some(m => /^You carefully cut the wood into/i.test(m))) : undefined;
        if (sent && sent.t === now) {
            const seenTick: Seen = { me: idOf(...at), hit, swing: said.some(m => /^You swing your axe/i.test(m)), log: said.some(m => /^You get some/i.test(m)), up: up.map(Boolean), ...(sawBow !== undefined ? { bow: sawBow } : {}) };
            guesses = follow(guesses, sent.from, sent.input, seenTick, FARM_TREES.map(t => steelChance(t.oak, level)));
            if (guesses[0]!.held) { off++; held = now; }
            if ((guesses[0]!.roll ?? -1) >= 0) note(now, guesses[0]!.roll!);
        } else if (sent) guesses = guesses.map(g => ({ ...g, delay: Math.max(-1, g.delay - 1), ...(fletch ? { cut: (g.cut ?? -1) >= 0 ? (g.cut ?? -1) - 1 : -1 } : {}), roll: -1 }));
        const { delay } = guesses[0]!, chop = guesses[0]!.chop >= 0 && !up[guesses[0]!.chop] ? -1 : guesses[0]!.chop;
        const cut = fletch ? (guesses[0]!.cut ?? -1) : -1;
        const gain = xpNow() - xp;
        if (gain > 0) { xp += gain; res.logs++; if (gain > 900) res.oaks++; }
        if (o.done(res.rolls, xp)) break;
        if (now - ratSeen > 12) { res.lost = true; }
        // The rat counts again when it moves or hits.
        const ratAt = rat ? idOf(...rat.at) : -1;
        if (lastBeat?.t === now - 1) blocked = ratHeld(lastBeat.beat, { me: idOf(...at), rat: ratAt, hit }) || (blocked && !hit && ratAt === lastBeat.beat.rat);
        const due = !rat || (swing !== undefined && now - swing > 25) ? NO_RAT : swing === undefined ? 0 : Math.max(0, swing + RAT_SWING - (now + 1));
        const seenBeat: RatBeat = { me: idOf(...at), rat: rat ? idOf(...rat.at) : idOf(...at), due, delay, chop, ...(fletch ? { cut } : {}) }, beat: RatBeat = blocked ? { ...seenBeat, due: NO_RAT } : seenBeat;
        lastBeat = { t: now, beat: seenBeat };
        up.forEach((l, i) => {
            if (!l && fell[i] === undefined) fell[i] = now;
            else if (l && fell[i] !== undefined) {
                // Only the first oaks of the run were down before the player saw them, so a time that is too short is no measure.
                if (FARM_TREES[i]!.oak && now - fell[i]! >= 10) oakBack = now - fell[i]!;
                fell[i] = undefined;
            }
        });
        const eta = FARM_TREES.map((t, i) => (up[i] ? 0 : t.oak ? Math.max(1, fell[i]! + oakBack - now) : Infinity));
        const inv = s.sdk.getInventory(), acts: Record<string, unknown>[] = [], slot = (id: number) => inv.find(i => i.id === id)?.slot;
        const knife = slot(KNIFE), log = slot(NORMAL_LOGS), oakSlot = slot(OAK_LOGS), runs = st.player!.runEnergy >= 4;
        const keepNorm = fletch ? 1 : 2;
        const junk = inv.filter(i => (o.junk ? o.junk(i.id) : i.id === OAK_LOGS) || (i.id === NORMAL_LOGS && inv.filter(q => q.id === NORMAL_LOGS && q.slot < i.slot).length >= keepNorm)).map(i => i.slot);
        let input: RatInput;
        if (fletch) {
            const oakCount = inv.filter(i => i.id === OAK_LOGS).length;
            const lbXp = fletch.longbowXp ?? 625, sbXp = fletch.shortbowXp ?? 412.5;
            const shortNeed = flXp < lvl25Xp ? Math.ceil((lvl25Xp - flXp) / sbXp) : 0;
            const afterShort = flXp + shortNeed * sbXp;
            const longNeed = afterShort < fletch.goalXp ? Math.ceil((fletch.goalXp - afterShort) / lbXp) : 0;
            const needLogs = Math.max(0, shortNeed + longNeed - oakCount);
            const canChop = needLogs > 0 && inv.length - junk.length < 27;
            const oakW = steelWorth(true, lvl);
            const worth = FARM_TREES.map((t, i) => (canChop && t.oak && eta[i] !== Infinity ? oakW : 0));
            const bow = bowPlanFor(oakW, knife !== undefined ? oakCount : 0, canChop ? needLogs : 0, steelChance(true, lvl), st.player!.runEnergy);
            input = (canChop && nearTree(beat.me, worth, runs, eta)) ? planRatBeat(beat, worth, runs, 8, eta, bow) : planWalk(beat, worth, runs, eta, bow) ?? {};
            if (input.bow && (knife === undefined || oakSlot === undefined)) input = input.move === undefined ? {} : { move: input.move };
            if (input.knife && (knife === undefined || (log === undefined && oakSlot === undefined))) input = input.move === undefined ? { click: input.click } : { move: input.move };
            if (retal && delay === 0 && !input.bow && !input.knife && !input.clear && input.click === undefined && input.move === undefined) input = { clear: true };
            if (!up.some((u, i) => u && FARM_TREES[i]!.oak)) res.noTree++;
        } else {
            const worth = FARM_TREES.map((t, i) => (eta[i] === Infinity ? 0 : steelWorth(t.oak, lvl)));
            input = nearTree(beat.me, worth, runs, eta) ? planRatBeat(beat, worth, runs, 8, eta) : planWalk(beat, worth, runs, eta) ?? {};
            if (!up.some(Boolean)) res.noTree++;
            if (input.knife && (knife === undefined || log === undefined)) input = input.move === undefined ? { click: input.click } : { move: input.move };
        }
        const drop = (n: number) => { for (const j of junk.splice(0, n)) acts.push({ type: 'dropItem', slot: j }); };
        if (fletch) {
            const hasAct = !!(input.clear || input.bow || input.knife || input.click !== undefined || input.move !== undefined);
            const safeDrop = hasAct || (chop < 0 && cut < 0);
            const reserved = (input.bow ? 2 : 0) + (input.knife ? 2 : 0) + (input.click !== undefined ? (input.knife ? 2 : 1) : 0) + (input.move !== undefined ? 1 : 0);
            if (safeDrop && reserved < 5) drop(5 - reserved);
            if (input.clear && !acts.length && knife !== undefined) acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: inv.find(i => / axe$/i.test(i.name))?.slot ?? knife });
            const flLvl = s.sdk.getSkill('Fletching')?.baseLevel ?? 1, oakBtn = flLvl >= 25 ? makeOakLong : makeOakShort;
            if (input.bow) {
                // MoveClick before OpHeldU + IfButton keeps waypoints intact while queuing the cut (Player.clearPendingAction).
                if (input.move !== undefined) { const to = tileOf(input.move); res.moves++; acts.push({ type: 'walkTo', x: to[0], z: to[1], running: runs && !oneStep(idOf(...at), input.move) }); }
                acts.push({ type: 'useItemOnItem', sourceSlot: knife!, targetSlot: oakSlot! }, { type: 'clickComponent', componentId: oakBtn });
            } else {
                if (input.knife) {
                    if (log !== undefined) acts.push({ type: 'useItemOnItem', sourceSlot: knife!, targetSlot: log }, { type: 'clickComponent', componentId: makeOne });
                    else acts.push({ type: 'useItemOnItem', sourceSlot: knife!, targetSlot: oakSlot! }, { type: 'clickComponent', componentId: oakBtn });
                }
                if (input.click !== undefined) {
                    const l = up[input.click]!;
                    acts.push({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: l.optionsWithIndex.find(q => /chop/i.test(q.text))!.opIndex });
                    if (input.knife) acts.push({ type: 'closeModal' });
                }
                if (input.move !== undefined) { const to = tileOf(input.move); res.moves++; acts.push({ type: 'walkTo', x: to[0], z: to[1], running: runs && !oneStep(idOf(...at), input.move) }); }
            }
            if (!acts.length && cut < 0 && (st.dialog?.isOpen || st.modalOpen || now - levelAt <= 1)) acts.push({ type: 'closeModal' });
            if (acts.some(a => a.type !== 'closeModal')) retal = false;
        } else {
            if (input.clear || inv.length >= 20) drop(input.knife ? 1 : 2);
            if (input.clear && !acts.length && knife !== undefined) acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: inv.find(i => / axe$/i.test(i.name))?.slot ?? knife });
            if (input.knife) acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log }, { type: 'clickComponent', componentId: makeOne });
            if (input.click !== undefined) {
                const l = up[input.click]!;
                acts.push({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: l.optionsWithIndex.find(q => /chop/i.test(q.text))!.opIndex });
                // The server refuses the click on a tree that fell in this tick. The close then ends the queued cut, which takes the log.
                if (input.knife) acts.push({ type: 'closeModal' });
            }
            if (input.move !== undefined) { const to = tileOf(input.move); res.moves++; acts.push({ type: 'walkTo', x: to[0], z: to[1], running: runs && !oneStep(idOf(...at), input.move) }); }
            if (!acts.length && (st.dialog?.isOpen || st.modalOpen || now - levelAt <= 1)) acts.push({ type: 'closeModal' });
        }
        if (now - begin < (o.trace ?? 0)) console.log(`RAT t=${now - begin} at=${at.join(',')} rat=${rat ? `${rat.at.join(',')}/hp${rat.npc.hp}/${rat.npc.targetIndex}` : '-'} lvl=${lvl} due=${due} delay=${delay} chop=${chop}${fletch ? ` cut=${cut} bows=${bowsCut}` : ''}${hit ? ' HIT' : ''} rolls=${res.rolls} in=${JSON.stringify(input.move === undefined ? input : { ...input, move: tileOf(input.move).join(',') })} up=${up.map(u => (u ? 1 : 0)).join('')} e=${st.player!.runEnergy} inv=${inv.length} off=${off}${held === now ? ' LATE' : ''} p=${guesses[0]!.p.toFixed(2)} ${said.join('|')}`);
        sent = { t: now + 1, from: idOf(...at), input };
        for (const a of acts) void send(s, a).then(r => { const q = r as { success?: boolean; message?: string } | undefined; if (q?.success === false) refused.push(`${now - begin} ${String(a.type)}: ${q.message ?? ''}`); }, e => { refused.push(`${now - begin} ${String(a.type)}: ${String(e)}`); });
        await waitTicks(s, 1);
    }
    if (o.trace && refused.length) console.log(`REFUSED ${refused.length} ${refused.slice(0, 20).join(' | ')}`);
    return { ...res, ...(fletch ? { bows: bowsCut } : {}), ticks: s.tick() - begin };

    function note(tick: number, tree: number): void {
        res.rolls++;
        res.expected += steelChance(FARM_TREES[tree]!.oak, level);
        res.gaps[tick - lastRoll] = (res.gaps[tick - lastRoll] ?? 0) + 1;
        lastRoll = tick;
    }
}
