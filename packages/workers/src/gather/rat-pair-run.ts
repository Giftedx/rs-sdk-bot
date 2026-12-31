// Plays the oaks south of Falador with two rats (rat-pair.ts): wakes both in the pen, brings them to the oaks, and chops to the target.
import { initPathfinding } from '../../../../vendor/rs-sdk/sdk/pathfinding';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { KNIFE, NORMAL_LOGS, OAK_LOGS } from './knife-reset';
import { FARM_TREES, FIELD_GATE, idOf, inMap, oneStep, OPEN_LEAVES, RAT_SWING, type RatInput, steelChance, steelWorth, stepToTree, tileOf } from './rat-oaks';
import { closedDoor, doorClick, enterFarm, far, goTo, here, rats, send, walk, wornArrows } from './rat-oaks-run';
import { NO_SWING, type Pair, type PairBeat, pairPhases, pairStep, pairTick, planPairBeat, planPairLure } from './rat-pair';

type Stop = () => boolean;
type Log = (l: string) => void;
/** A tile in the middle of the pen. Every way out was found from here for both rats in 12 of 12 starts of the model. */
const PEN_STAND = [3019, 3292] as const;
const mine = (r: ReturnType<typeof rats>[number]) => r.npc.targetIndex >= 32768;

/** One shot at each rat of the pen, the farther one first: the second shot is refused when the first rat has hit. */
async function wakePair(s: Session, stop: Stop, log: Log): Promise<Pair> {
    const inPen = () => rats(s).filter(r => r.at[0] >= 3014 && r.at[0] <= 3021 && r.at[1] >= 3285 && r.at[1] <= 3296);
    const begin = s.tick();
    let shotAt = -99;
    while (!stop() && s.tick() - begin < 60) {
        const at = here(s)!, pen = inPen(), awake = pen.filter(mine), asleep = pen.filter(r => !mine(r)).sort((a, b) => far(b.at, at) - far(a.at, at));
        log(`WAKE t=${s.tick() - begin} at=${at.join(',')} ${pen.map(r => `${r.npc.index}@${r.at.join(',')}${mine(r) ? '*' : ''}/hp${r.npc.hp}`).join(' ')} arrows=${wornArrows(s)?.count} ${(s.sdk.getState()?.gameMessages ?? []).filter(m => m.tick === s.tick()).map(m => m.text).join('|')}`);
        if (awake.length >= 2) return awake.map(r => r.npc.index).sort((a, b) => a - b).slice(0, 2) as unknown as Pair;
        const rat = asleep[0], before = wornArrows(s)?.count ?? 0;
        if (rat && s.tick() - shotAt >= 2 && (awake.length || pen.length >= 2)) {
            const op = rat.npc.optionsWithIndex.find(o => /^attack$/i.test(o.text))?.opIndex ?? 2;
            await send(s, { type: 'interactNpc', npcIndex: rat.npc.index, optionIndex: op });
            const shot = await waitUntil(s, () => stop() || (wornArrows(s)?.count ?? 0) < before, { timeoutTicks: 8 });
            if (shot) shotAt = s.tick();
            const me = here(s), worn = wornArrows(s);
            // A second arrow kills a rat, so the player steps off, and the arrows go when both rats have one.
            if (me) void walk(s, me);
            if (shot && awake.length && worn) void send(s, { type: 'useEquipmentItem', slot: worn.slot, optionIndex: 1 });
        }
        await waitTicks(s, 1);
    }
    throw Error('the two rats did not come');
}

async function lurePair(s: Session, index: Pair, stop: Stop, trace: Log): Promise<number> {
    const begin = s.tick(), leaf = OPEN_LEAVES[0]!;
    let past = false, hitter: 0 | 1 = 0, plan: { path: (readonly [number, number])[]; rats: Pair; gate: 'open' | 'shut' } | undefined;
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
            let path = planPairLure(at, pair, gate, hitter);
            if (!path) { hitter = hitter ? 0 : 1; path = planPairLure(at, pair, gate, hitter); }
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
    await goTo(s, PEN_STAND, stop);
    const index = await wakePair(s, stop, trace);
    return { index, lure: await lurePair(s, index, stop, trace) };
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
