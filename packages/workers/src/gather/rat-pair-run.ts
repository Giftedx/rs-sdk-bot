// Plays the oaks south of Falador with two rats (rat-pair.ts): wakes both in the pen, brings them to the oaks, and chops to the target.
import { initPathfinding } from '../../../../vendor/rs-sdk/sdk/pathfinding';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { RETALIATE_OFF, RETALIATE_ON } from '../../../core/src/retaliate';
import { waitTicks } from '../../../core/src/ticks';
import { KNIFE, NORMAL_LOGS, OAK_LOGS } from './knife-reset';
import { FARM_TREES, FIELD_GATE, idOf, inMap, oneStep, OPEN_LEAVES, RAT_SWING, type RatInput, steelChance, steelWorth, stepToTree, theFarm, tileOf } from './rat-oaks';
import { closedDoor, doorClick, enterFarm, far, here, rats, send, walk, wornArrows } from './rat-oaks-run';
import { apart, NO_SWING, type Pair, type PairBeat, pairPhases, pairStep, pairTick, planPairBeat, planPairLure } from './rat-pair';

type Stop = () => boolean;
type Log = (l: string) => void;
const mine = (r: ReturnType<typeof rats>[number]) => r.npc.targetIndex >= 32768;
const inPen = (x: number, z: number) => x >= 3014 && x <= 3020 && z >= 3285 && z <= 3296;
/** The fewest tiles between the player and each rat at the first shot. The first rat then hits after the second shot. */
const SHOT_ROOM = 4;

/** The pen tile that has the most room to both rats, for a walk of few ticks. */
function shotStand(me: number, pair: Pair): number {
    const { run } = theFarm('open'), steps = new Map<number, number>([[me, 0]]), queue = [me];
    let best = me, most = -1e9;
    for (const at of queue) {
        const d = steps.get(at)!, room = pair.map(r => apart(r, at)), worth = Math.min(...room, SHOT_ROOM + 1) * 3 - Math.max(0, Math.max(...room) - 7) * 4 - d;
        if (worth > most) { most = worth; best = at; }
        if (d < 5) for (const n of run[at]!) if (!steps.has(n) && inPen(...tileOf(n))) { steps.set(n, d + 1); queue.push(n); }
    }
    return best;
}

/**
 * One shot at each rat of the pen, the farther one first. Auto-retaliate is off, because its arrow kills a rat. The second shot is refused
 * after a hit of the first rat (single combat), so both need room. The result names the first rat as the one that may hit on the way.
 */
async function wakePair(s: Session, stop: Stop, log: Log): Promise<{ index: Pair; hitter: 0 | 1 }> {
    const begin = s.tick(), arrows = () => wornArrows(s)?.count ?? 0;
    await send(s, { type: 'clickComponent', componentId: RETALIATE_OFF });
    let first: number | undefined, second: number | undefined, count = arrows();
    while (!stop() && s.tick() - begin < 80) {
        const at = here(s)!, pen = rats(s).filter(r => inPen(...r.at)), t = s.tick() - begin;
        log(`WAKE t=${t} at=${at.join(',')} ${pen.map(r => `${r.npc.index}@${r.at.join(',')}${mine(r) ? '*' : ''}/hp${r.npc.hp}`).join(' ')} arrows=${arrows()} first=${first} second=${second} ${(s.sdk.getState()?.gameMessages ?? []).filter(m => m.tick === s.tick()).map(m => m.text).join('|')}`);
        const shoot = (r: ReturnType<typeof rats>[number]) => send(s, { type: 'interactNpc', npcIndex: r.npc.index, optionIndex: r.npc.optionsWithIndex.find(o => /^attack$/i.test(o.text))?.opIndex ?? 2 });
        if (first === undefined || second === undefined) {
            const pair = pen.slice().sort((a, b) => far(b.at, at) - far(a.at, at));
            if (pair.length >= 2) {
                const room = pair.map(r => far(r.at, at)), stand = shotStand(idOf(...at), [idOf(...pair[0]!.at), idOf(...pair[1]!.at)]);
                if ((Math.min(...room) >= SHOT_ROOM && Math.max(...room) <= 7) || (t > 40 && Math.min(...room) >= 3)) {
                    first = pair[0]!.npc.index;
                    second = pair[1]!.npc.index;
                    count = arrows();
                    await shoot(pair[0]!);
                } else if (stand !== idOf(...at)) await walk(s, tileOf(stand));
            }
        } else if (arrows() < count - 1) {
            const worn = wornArrows(s);
            if (worn) void send(s, { type: 'useEquipmentItem', slot: worn.slot, optionIndex: 1 });
            void walk(s, at);
            const index = [first, second].sort((a, b) => a - b) as unknown as Pair;
            return { index, hitter: index[0] === first ? 0 : 1 };
        } else if (arrows() < count) {
            const rat = pen.find(r => r.npc.index === second);
            if (rat) await shoot(rat);
        }
        await waitTicks(s, 1);
    }
    throw Error('the two rats did not come');
}

async function lurePair(s: Session, index: Pair, hitter: 0 | 1, stop: Stop, trace: Log): Promise<number> {
    const begin = s.tick(), leaf = OPEN_LEAVES[0]!;
    let past = false, plan: { path: (readonly [number, number])[]; rats: Pair; gate: 'open' | 'shut' } | undefined;
    for (let blind = 0; !stop();) {
        const at = here(s), both = index.map(i => rats(s).find(r => r.npc.index === i)), t = s.tick() - begin;
        if (!at || !both[0] || !both[1] || t > 220) {
            if (++blind > 6 || t > 220) throw Error(`lost a rat on the way at ${at?.join(',')} after ${t} ticks`);
            await waitTicks(s, 1);
            continue;
        }
        blind = 0;
        const shut = FIELD_GATE.map(g => closedDoor(s, g)).find(Boolean), pair: Pair = [idOf(...both[0].at), idOf(...both[1].at)];
        past ||= !!shut && at[1] >= leaf[1] && both.every(r => r!.at[1] >= leaf[1]);
        const gate = past ? 'shut' as const : 'open' as const;
        const holds = plan && plan.gate === gate && far(plan.path[0]!, at) === 0 && plan.rats[0] === pair[0] && plan.rats[1] === pair[1];
        const from = performance.now();
        if (!holds) {
            const path = planPairLure(at, pair, gate, hitter);
            if (!path) throw Error(`no way for the rats from ${both.map(r => r!.at.join(',')).join(' ')} with the player at ${at.join(',')}`);
            plan = { path, rats: pair, gate };
        }
        const { path } = plan!;
        trace(`LURE t=${t} me=${at.join(',')} rats=${both.map(r => `${r!.at.join(',')}${mine(r!) ? '*' : ''}`).join(' ')} gate=${shut ? 'shut' : 'open'} left=${path.length} to=${path[1]?.join(',') ?? '-'}${holds ? '' : ` plan ${(performance.now() - from).toFixed(0)}ms`}`);
        if (path.length <= 1) {
            if (gate === 'shut') return t;
            const close = doorClick(s, leaf, /^close$/i);
            if (close) await send(s, close);
            plan = undefined;
        } else if (shut && !past && FIELD_GATE.some(g => far(at, g) <= 1)) { await send(s, shut); plan = undefined; } else {
            const to = path[1]!;
            if (far(to, at) > 0) await walk(s, to, far(to, at) > 1);
            plan = { path: path.slice(1), rats: pairStep(pair, idOf(...at), gate), gate };
        }
        await waitTicks(s, 1);
    }
    return s.tick() - begin;
}

export async function takePair(s: Session, stop: Stop, trace: Log = () => {}): Promise<{ index: Pair; lure: number }> {
    initPathfinding();
    pairPhases();
    await enterFarm(s, stop);
    const { index, hitter } = await wakePair(s, stop, trace), ticks = await lurePair(s, index, hitter, stop, trace);
    await send(s, { type: 'clickComponent', componentId: RETALIATE_ON });
    return { index, lure: ticks };
}

export interface RatPairResult { rolls: number; hits: number; damage: number; logs: number; expected: number; oaks: number; moves: number; ticks: number; noTree: number; off: number; lost: number; gaps: Record<number, number> }

export async function runPairOaks(s: Session, index: Pair, o: { readonly stop: Stop; readonly done: (rolls: number, xp: number) => boolean; readonly trace?: number }): Promise<RatPairResult> {
    const begin = s.tick(), makeOne = componentId('skill_multi3:make1_a'), xpNow = () => s.sdk.getSkillXp('Woodcutting') ?? 0;
    const res = { rolls: 0, hits: 0, damage: 0, logs: 0, expected: 0, oaks: 0, moves: 0, noTree: 0, off: 0, lost: 0, gaps: {} as Record<number, number> };
    const seen = new Set<number>(), swing: [number, number] = [-99, -99], ratSeen = [begin, begin];
    for (const e of (s.sdk.getState()?.combatEvents ?? [])) if (e.observationId !== undefined) seen.add(e.observationId);
    let beat: PairBeat | undefined, sent: { t: number; input: RatInput } | undefined, lastRoll = begin, xp = xpNow(), level = 0;
    const note = (tick: number, tree: number) => {
        res.rolls++;
        res.expected += steelChance(FARM_TREES[tree]!.oak, level);
        res.gaps[tick - lastRoll] = (res.gaps[tick - lastRoll] ?? 0) + 1;
        lastRoll = tick;
    };
    while (!o.stop()) {
        const now = s.tick(), st = s.sdk.getState(), at = here(s);
        if (!st || !at || !inMap(...at)) { await waitTicks(s, 1); continue; }
        const both = index.map(i => rats(s).find(r => r.npc.index === i)), plan = beat && sent?.t === now ? pairTick(beat, sent.input) : undefined;
        let hits = 0;
        for (const e of st.combatEvents ?? []) {
            if (e.type !== 'damage_taken' || e.targetType !== 'player' || e.observationId === undefined || seen.has(e.observationId)) continue;
            seen.add(e.observationId);
            res.hits++;
            res.damage += e.damage;
            if (e.tick !== now) continue;
            hits++;
            // The event names no attacker. The rat that the plan holds, then the one whose last swing is older, gave it.
            const k = plan && plan.hits[0] !== plan.hits[1] && swing[plan.hits[0] ? 0 : 1] !== now ? (plan.hits[0] ? 0 : 1) : swing[0] === now ? 1 : swing[1] === now ? 0 : swing[0] <= swing[1] ? 0 : 1;
            swing[k] = now;
        }
        both.forEach((r, k) => { if (r) ratSeen[k] = now; });
        level = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
        let delay = beat?.delay ?? -1, chop = beat?.chop ?? -1;
        if (beat && sent && plan) {
            let real = plan;
            if ((plan.hits[0] || plan.hits[1]) !== hits > 0) {
                res.off++;
                real = pairTick({ ...beat, rats: hits ? [beat.me, beat.me] : beat.rats, due: [NO_SWING, NO_SWING] }, sent.input);
                if (hits && real.chop < 0 && sent.input.move === undefined && !sent.input.knife && beat.delay < 0) real = { ...real, delay: 0 };
            }
            delay = real.delay;
            chop = real.chop;
            if (real.roll) note(now, real.chop);
        } else if (beat) delay = Math.max(-1, delay - 1);
        const up = FARM_TREES.map(t => st.nearbyLocs.find(l => l.x === t.x && l.z === t.z && l.optionsWithIndex.some(q => /chop/i.test(q.text))));
        if (chop >= 0 && !up[chop]) chop = -1;
        const gain = xpNow() - xp;
        if (gain > 0) { xp += gain; res.logs++; if (gain > 900) res.oaks++; }
        if (o.done(res.rolls, xp)) break;
        for (const k of [0, 1] as const) if (now - ratSeen[k]! === 13) res.lost++;
        const tiles = both.map(r => idOf(...(r?.at ?? at))) as unknown as Pair;
        const due = both.map((r, k) => (!r || !mine(r) ? NO_SWING : Math.max(0, swing[k]! + RAT_SWING - (now + 1)))) as unknown as [number, number];
        beat = { me: idOf(...at), rats: tiles, due, delay, chop };
        const worth = FARM_TREES.map((t, i) => (up[i] ? steelWorth(t.oak, level) : 0)), runs = st.player!.runEnergy >= 4, from = performance.now();
        let input = planPairBeat(beat, worth, runs);
        const ms = performance.now() - from;
        if (chop < 0 && input.click === undefined && input.move === undefined) {
            const step = stepToTree(beat.me, worth, runs);
            if (step !== undefined && step !== beat.me) input = { move: step, ...(delay < 0 ? { knife: true } : {}) };
            else if (!worth.some(w => w > 0)) res.noTree++;
        }
        const inv = s.sdk.getInventory(), acts: Record<string, unknown>[] = [], slot = (id: number) => inv.find(i => i.id === id)?.slot;
        const knife = slot(KNIFE), log = slot(NORMAL_LOGS);
        if (input.knife && (knife === undefined || log === undefined)) input = input.move === undefined ? { click: input.click } : { move: input.move };
        const junk = inv.filter(i => i.id === OAK_LOGS || (i.id === NORMAL_LOGS && inv.filter(q => q.id === NORMAL_LOGS && q.slot < i.slot).length >= 2)).map(i => i.slot);
        const drop = (n: number) => { for (const j of junk.splice(0, n)) acts.push({ type: 'dropItem', slot: j }); };
        if (input.clear || inv.length >= 20) drop(input.knife ? 1 : 2);
        if (input.clear && !acts.length && knife !== undefined) acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: inv.find(i => / axe$/i.test(i.name))?.slot ?? knife });
        if (input.knife) acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log }, { type: 'clickComponent', componentId: makeOne });
        if (input.click !== undefined) {
            const l = up[input.click]!;
            acts.push({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: l.optionsWithIndex.find(q => /chop/i.test(q.text))!.opIndex });
            if (input.knife) acts.push({ type: 'closeModal' });
        }
        if (input.move !== undefined) { const to = tileOf(input.move); res.moves++; acts.push({ type: 'walkTo', x: to[0], z: to[1], running: runs && !oneStep(idOf(...at), input.move) }); }
        if (!acts.length && (st.dialog?.isOpen || st.modalOpen)) acts.push({ type: 'closeModal' });
        if (now - begin < (o.trace ?? 0)) console.log(`PAIR t=${now - begin} at=${at.join(',')} rats=${both.map(r => (r ? `${r.at.join(',')}${mine(r) ? '*' : ''}` : '-')).join(' ')} lvl=${level} due=${due.join('/')} delay=${delay} chop=${chop}${hits ? ` HIT${hits}` : ''} rolls=${res.rolls} in=${JSON.stringify(input.move === undefined ? input : { ...input, move: tileOf(input.move).join(',') })} up=${up.map(u => (u ? 1 : 0)).join('')} inv=${inv.length} off=${res.off} ms=${ms.toFixed(0)} ${(st.gameMessages ?? []).filter(m => m.tick === now && !/You swing/i.test(m.text)).map(m => m.text).join('|')}`);
        sent = { t: now + 1, input };
        for (const a of acts) void send(s, a).catch(() => undefined);
        await waitTicks(s, 1);
    }
    return { ...res, ticks: s.tick() - begin };
}
