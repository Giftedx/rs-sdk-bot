// Exact tick-level model of the Falador farm oaks stage (WC 45, Fletching 25 -> Fletching 99).
// Compares the old pack loop against the bow-interleaved rat-oaks planner.
// Usage: bun scripts/measure/oak-bow-model.ts [seed ...] [--late=0.008]
import { initPathfinding } from '../../vendor/rs-sdk/sdk/pathfinding';
import { levelForXp, xpForLevel } from '../../packages/core/src/xp-curve';
import {
    bowPlanFor, FARM_TREES, firstGuess, follow, idOf, LURE_GOAL, nearTree, oneStep, planRatBeat, planWalk, RAT_SWING,
    ratStep, steelChance, steelWorth, type Guess, type RatBeat, type RatInput, type Seen,
} from '../../packages/workers/src/gather/rat-oaks';

const PRE_OAKS = 523;
const OAK_XP = 937.5, NORMAL_XP = 625, OAK_LONGBOW_XP = 625;
const OAK_RESPAWN = 29; // scale_by_playercount(30) at 1 player: floor(3999 * 30 / 4000)
const WC_START = xpForLevel(45), FL_START = xpForLevel(25), FL_GOAL = xpForLevel(99);

function rng(seed: number): () => number {
    let s = seed | 0;
    return () => {
        s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
        return s / 0x80000000;
    };
}

export interface SimResult {
    readonly ticks: number;
    readonly chopTicks: number;
    readonly cutTicks: number;
    readonly packs: number;
    readonly rolls: number;
    readonly oakRolls: number;
    readonly bows: number;
    readonly oakLogs: number;
    readonly normalLogs: number;
    readonly wcLevel: number;
    readonly noTree: number;
    readonly lostCuts: number;
    readonly runOutTicks: number;
    readonly wrongGuesses: number;
}

type Pkt = 'clear' | 'drop' | 'closeModal' | 'knifeNormal' | 'cutOak10' | 'click' | 'move';

function updateEnergy(energy: number, ran: boolean, weightKg: number): number {
    if (!ran) return Math.min(10000, energy + 8);
    const w = Math.min(Math.max(weightKg, 0), 64);
    const loss = (67 + (67 * w) / 64) | 0;
    return Math.max(0, energy - loss);
}

/** Shared exact server tick harness for Falador farm oaks + rat + fletching weakQueue. */
function makeWorld(seed: number) {
    const rand = rng(seed);
    let me = idOf(...LURE_GOAL), rat = idOf(3004, 3312), due = 0;
    let actionDelay = -1;
    let chop = -1;
    let weakDelay = -1;
    let weakMore = false;
    let retalTarget = false;
    let dialogOpen = false;
    let wcLevelPending = false;
    let fresh = false;
    let wcXp = WC_START, flXp = FL_START;
    let oakLogs = 0, normalLogs = 1, oakBows = 0;
    let energy = 10000;
    const respawnAt = FARM_TREES.map(() => 0);
    let t = 0, rolls = 0, oakRolls = 0, bows = 0, totalOakLogs = 0, totalNormalLogs = 0;
    let noTree = 0, lostCuts = 0, runOutTicks = 0;

    function step(
        retaliateOn: boolean,
        packets: readonly Pkt[],
        targetTree: number,
        moveTo: number,
        running: boolean,
    ) {
        const upBefore = FARM_TREES.map((_, i) => respawnAt[i]! <= t);
        let requestModalClose = false;
        let moved = false;
        let moveDest = me;
        let ranSteps = false;

        // 1. processClientsIn(): USER_EVENT cap = 5 (knifeNormal and cutOak10 are 2 packets: OpHeldU + IfButton).
        let used = 0;
        for (const p of packets) {
            const cost = p === 'knifeNormal' || p === 'cutOak10' ? 2 : 1;
            if (used + cost > 5) break;
            used += cost;
            if (p === 'closeModal') {
                requestModalClose = true;
            } else if (p === 'drop' || p === 'clear') {
                chop = -1;
                retalTarget = false;
                weakDelay = -1;
                dialogOpen = false;
            } else if (p === 'knifeNormal') {
                chop = -1;
                retalTarget = false;
                weakDelay = -1;
                dialogOpen = false;
                if (actionDelay < t) actionDelay = t + 2;
                weakDelay = actionDelay - t;
                weakMore = false;
            } else if (p === 'cutOak10') {
                // OpHeldUHandler calls clearPendingAction() which clears chop/modal/weakQueue but keeps waypoints.
                chop = -1;
                retalTarget = false;
                weakDelay = -1;
                dialogOpen = false;
                if (actionDelay < t) actionDelay = t + 2;
                weakDelay = actionDelay - t;
                weakMore = true;
            } else if (p === 'click') {
                if (targetTree >= 0 && upBefore[targetTree]) {
                    chop = targetTree;
                    retalTarget = false;
                    weakDelay = -1;
                    dialogOpen = false;
                    fresh = true;
                }
            } else if (p === 'move') {
                chop = -1;
                retalTarget = false;
                weakDelay = -1;
                dialogOpen = false;
                moved = true;
                moveDest = moveTo;
                ranSteps = running && !oneStep(me, moveTo) && energy >= 100;
            }
        }

        // 2. processNpcs(): rat steps, then hits if adjacent & due <= 0.
        const ratNext = ratStep(rat, me);
        const [rx, rz] = [ratNext % 56 + 2990, Math.floor(ratNext / 56) + 3262];
        const [mx, mz] = [me % 56 + 2990, Math.floor(me / 56) + 3262];
        const hit = due <= 0 && Math.abs(rx - mx) + Math.abs(rz - mz) === 1;
        rat = ratNext;
        due = hit ? RAT_SWING - 1 : Math.max(0, due - 1);
        if (hit) {
            if (weakDelay === 0 && weakMore) lostCuts++;
            weakDelay = -1;
            dialogOpen = false;
        }

        // 3. processPlayers() -> processQueues()
        if (requestModalClose) {
            if (weakDelay === 0 && weakMore) lostCuts++;
            weakDelay = -1;
            dialogOpen = false;
        }
        if (hit && retaliateOn && chop < 0 && !moved) {
            if (actionDelay < t) actionDelay = t + 1;
            retalTarget = true;
        }
        let bowCut = false;
        let flLevelled = false;
        if (weakDelay >= 0) {
            // Player.ts:1098-1099: request.delay-- always decrements, even when canAccess() is false.
            const d = weakDelay;
            weakDelay = d - 1;
            if (d <= 0 && !dialogOpen) {
                if (weakMore && oakLogs > 0) {
                    const before = levelForXp(flXp);
                    oakLogs--;
                    oakBows++;
                    flXp += OAK_LONGBOW_XP;
                    bows++;
                    bowCut = true;
                    if (levelForXp(flXp) > before) flLevelled = true;
                    actionDelay = t + 2;
                    weakDelay = 2;
                } else {
                    weakDelay = -1;
                }
            } else if (d <= 0) {
                // Blocked by dialogOpen: request stays unlinked? No, delay stays <= 0 until canAccess() is true.
                weakDelay = 0;
            }
        }

        // 4. processEngineQueue() (runs Fletching levelup from this tick, or Woodcutting levelup from prior tick)
        if (flLevelled || wcLevelPending) {
            dialogOpen = true;
            wcLevelPending = false;
        }

        // 5. processInteraction() & updateMovement()
        let swing = false;
        let gotLog = false;
        if (moved) {
            me = moveDest;
        } else if (retalTarget && !dialogOpen) {
            if (actionDelay <= t) {
                actionDelay = t + 3;
                retalTarget = false;
            }
        } else if (chop >= 0 && !dialogOpen) {
            if (!upBefore[chop]) {
                chop = -1;
                fresh = false;
            } else {
                const invLen = 2 + normalLogs + oakLogs + oakBows;
                if (invLen >= 28) {
                    chop = -1;
                    fresh = false;
                } else if (fresh && actionDelay < t) {
                    actionDelay = t + 3;
                } else {
                    if (fresh) {
                        swing = true;
                        fresh = false;
                    }
                    if (actionDelay < t) {
                        actionDelay = t + 3;
                    } else if (actionDelay === t) {
                        rolls++;
                        const tree = FARM_TREES[chop]!;
                        if (tree.oak) oakRolls++;
                        const wcLvl = levelForXp(wcXp);
                        if (rand() < steelChance(tree.oak, wcLvl)) {
                            gotLog = true;
                            const before = wcLvl;
                            if (tree.oak) {
                                oakLogs++;
                                totalOakLogs++;
                                wcXp += OAK_XP;
                                if (Math.floor(rand() * 8) === 0) {
                                    respawnAt[chop] = t + OAK_RESPAWN;
                                    chop = -1;
                                }
                            } else {
                                normalLogs++;
                                totalNormalLogs++;
                                wcXp += NORMAL_XP;
                                respawnAt[chop] = t + 120 + Math.floor(rand() * 80);
                                chop = -1;
                            }
                            if (levelForXp(wcXp) > before) wcLevelPending = true;
                        }
                    }
                }
            }
        }

        const weightKg = 2.4 + (normalLogs + oakLogs) * 2 + oakBows * 1.332;
        energy = updateEnergy(energy, ranSteps, weightKg);
        if (energy < 400) runOutTicks++;

        t++;
        const upAfter = FARM_TREES.map((_, i) => respawnAt[i]! <= t);
        return { hit, swing, gotLog, bowCut, upAfter };
    }

    return {
        rand,
        step,
        get t() { return t; },
        get me() { return me; },
        get rat() { return rat; },
        get due() { return due; },
        get delay() { return Math.max(-1, actionDelay - t); },
        get chop() { return chop; },
        get cut() { return weakMore ? weakDelay : -1; },
        get dialogOpen() { return dialogOpen; },
        get wcXp() { return wcXp; },
        get flXp() { return flXp; },
        get oakLogs() { return oakLogs; },
        get normalLogs() { return normalLogs; },
        get oakBows() { return oakBows; },
        get energy() { return energy; },
        get respawnAt() { return respawnAt; },
        dropBow() { if (oakBows > 0) { oakBows--; return true; } return false; },
        dropNormal(keep: number) { if (normalLogs > keep) { normalLogs--; return true; } return false; },
        stopAction() { chop = -1; weakDelay = -1; retalTarget = false; dialogOpen = false; },
        incNoTree() { noTree++; },
        result(chopTicks: number, cutTicks: number, packs: number, wrongGuesses: number): SimResult {
            return {
                ticks: t, chopTicks, cutTicks, packs, rolls, oakRolls, bows,
                oakLogs: totalOakLogs, normalLogs: totalNormalLogs,
                wcLevel: levelForXp(wcXp), noTree, lostCuts, runOutTicks, wrongGuesses,
            };
        },
    };
}

/** Simulates the old pack loop (runRatOaks -> RETALIATE_OFF -> cutBows -> RETALIATE_ON). */
export function simOldPlan(seed: number, lateShare = 0): SimResult {
    const w = makeWorld(seed);
    let chopTicks = 0, cutTicks = 0, packs = 0, wrongGuesses = 0;

    while (w.flXp < FL_GOAL && w.t < 30_000) {
        const fell: (number | undefined)[] = [];
        let oakBack = 20;
        let guesses: readonly (Guess & { roll?: number })[] = firstGuess();
        let held: RatInput | undefined;
        let swingTick: number | undefined;

        while (w.flXp < FL_GOAL && w.t < 30_000) {
            const invLen = 2 + w.normalLogs + w.oakLogs + w.oakBows;
            const junkCount = w.oakBows + Math.max(0, w.normalLogs - 2);
            if ((invLen >= 28 && junkCount === 0) || w.flXp + w.oakLogs * OAK_LONGBOW_XP >= FL_GOAL) break;

            const up = FARM_TREES.map((_, i) => w.respawnAt[i]! <= w.t);
            if (!up.some(Boolean)) w.incNoTree();
            up.forEach((u, i) => {
                if (!u && fell[i] === undefined) fell[i] = w.t;
                else if (u && fell[i] !== undefined) {
                    if (FARM_TREES[i]!.oak && w.t - fell[i]! >= 10) oakBack = w.t - fell[i]!;
                    fell[i] = undefined;
                }
            });
            const lvl = levelForXp(w.wcXp);
            const eta = FARM_TREES.map((tr, i) => (up[i] ? 0 : tr.oak ? Math.max(1, fell[i]! + oakBack - w.t) : Infinity));
            const worth = FARM_TREES.map((tr, i) => (eta[i] === Infinity ? 0 : steelWorth(tr.oak, lvl)));
            const runs = w.energy >= 400;
            const chopGuess = guesses[0]!.chop >= 0 && !up[guesses[0]!.chop] ? -1 : guesses[0]!.chop;
            const dueGuess = swingTick === undefined ? 0 : Math.max(0, swingTick + RAT_SWING - (w.t + 1));
            const beat: RatBeat = { me: w.me, rat: w.rat, due: dueGuess, delay: guesses[0]!.delay, chop: chopGuess };

            let input = nearTree(beat.me, worth, runs, eta)
                ? planRatBeat(beat, worth, runs, 8, eta)
                : planWalk(beat, worth, runs, eta) ?? {};
            if (input.knife && w.normalLogs <= 0) input = input.move === undefined ? { click: input.click } : { move: input.move };

            const sentInput = input;
            let delivered: RatInput = sentInput;
            if (held) {
                const last = sentInput.click !== undefined || sentInput.move !== undefined || sentInput.clear ? sentInput : held;
                delivered = { ...last, ...(held.knife || sentInput.knife ? { knife: true } : {}) };
                held = undefined;
            } else if (lateShare > 0 && Object.keys(sentInput).length && w.rand() < lateShare) {
                held = sentInput;
                delivered = {};
            }

            const pkts: Pkt[] = [];
            let dropped = 0;
            const wantDrop = (delivered.clear || invLen >= 20) ? (delivered.knife ? 1 : 2) : 0;
            for (let k = 0; k < wantDrop; k++) {
                if (w.dropBow() || w.dropNormal(2)) { pkts.push('drop'); dropped++; }
            }
            if (delivered.clear && dropped === 0) pkts.push('clear');
            if (delivered.knife) pkts.push('knifeNormal');
            if (delivered.click !== undefined) {
                pkts.push('click');
                if (delivered.knife) pkts.push('closeModal');
            }
            if (delivered.move !== undefined) pkts.push('move');
            if (!pkts.length && w.dialogOpen) pkts.push('closeModal');

            const from = w.me;
            const obs = w.step(true, pkts, delivered.click ?? -1, delivered.move ?? w.me, runs);
            chopTicks++;
            if (obs.hit) swingTick = w.t;
            const seen: Seen = { me: w.me, hit: obs.hit, swing: obs.swing, log: obs.gotLog, up: obs.upAfter };
            guesses = follow(guesses, from, sentInput, seen, FARM_TREES.map(tr => steelChance(tr.oak, levelForXp(w.wcXp))));
            if (guesses[0]!.delay !== w.delay || guesses[0]!.chop !== w.chop) wrongGuesses++;
        }

        if (w.flXp >= FL_GOAL) break;

        packs++;
        while (w.flXp < FL_GOAL && w.oakLogs > 0 && w.t < 30_000) {
            const pkts: Pkt[] = [];
            if (w.dialogOpen) pkts.push('closeModal');
            pkts.push('cutOak10');
            w.step(false, pkts, -1, w.me, false);
            cutTicks++;
        }
        w.stopAction();
    }

    return w.result(chopTicks, cutTicks, packs, wrongGuesses);
}

/** Simulates the new bow-interleaved planner in one continuous runRatOaks pass. */
export function simNewPlan(seed: number, lateShare = 0, traceWrong = 0, maxTicks = 30_000): SimResult {
    const w = makeWorld(seed);
    const fell: (number | undefined)[] = [];
    let oakBack = 29;
    let guesses: readonly (Guess & { roll?: number; bow?: boolean })[] = firstGuess();
    let held: RatInput | undefined;
    let swingTick: number | undefined;
    let retal = false;
    let wrongGuesses = 0;

    while (w.flXp < FL_GOAL && w.t < maxTicks) {
        const up = FARM_TREES.map((_, i) => w.respawnAt[i]! <= w.t);
        if (!up.some(Boolean)) w.incNoTree();
        up.forEach((u, i) => {
            if (!u && fell[i] === undefined) fell[i] = w.t;
            else if (u && fell[i] !== undefined) {
                if (FARM_TREES[i]!.oak && w.t - fell[i]! >= 10) oakBack = w.t - fell[i]!;
                fell[i] = undefined;
            }
        });
        const lvl = levelForXp(w.wcXp);
        const needBows = Math.ceil(Math.max(0, FL_GOAL - w.flXp) / OAK_LONGBOW_XP);
        const needLogs = Math.max(0, needBows - w.oakLogs);
        const invFull = 2 + w.normalLogs + w.oakLogs >= 27;
        const canChop = needLogs > 0 && !invFull;
        const eta = FARM_TREES.map((tr, i) => (up[i] ? 0 : tr.oak ? Math.max(1, fell[i]! + oakBack - w.t) : Infinity));
        const oakW = steelWorth(true, lvl);
        // Fletching only wants oak logs (normal trees have 0 oak-bow value).
        const worth = FARM_TREES.map((tr, i) => (canChop && tr.oak && eta[i] !== Infinity ? oakW : 0));
        const bow = bowPlanFor(oakW, w.oakLogs, canChop ? needLogs : 0, steelChance(true, lvl), w.energy / 100);
        const runs = w.energy >= 400;
        const g0 = guesses[0]!;
        const chopGuess = g0.chop >= 0 && !up[g0.chop] ? -1 : g0.chop;
        const cutGuess = g0.cut ?? -1;
        const dueGuess = swingTick === undefined ? 0 : Math.max(0, swingTick + RAT_SWING - (w.t + 1));
        const beat: RatBeat = { me: w.me, rat: w.rat, due: dueGuess, delay: g0.delay, chop: chopGuess, cut: cutGuess };

        let input = (canChop && nearTree(beat.me, worth, runs, eta))
            ? planRatBeat(beat, worth, runs, 8, eta, bow)
            : planWalk(beat, worth, runs, eta, bow) ?? {};
        if (input.knife && w.normalLogs <= 0 && w.oakLogs <= 0) input = input.move === undefined ? { click: input.click } : { move: input.move };
        if (input.bow && w.oakLogs <= 0) input = input.move === undefined ? {} : { move: input.move };
        // Prevent auto-retaliate's p_opnpc(2) from firing no-ammo (+3 delay) when sending {} on delay === 0.
        if (retal && g0.delay === 0 && !input.bow && !input.knife && !input.clear && input.click === undefined && input.move === undefined) {
            input = { clear: true };
        }

        const sentInput = input;
        let delivered: RatInput = sentInput;
        if (held) {
            if (!sentInput.knife && !sentInput.bow && !sentInput.clear && sentInput.click === undefined && sentInput.move === undefined) {
                delivered = held;
            } else if (sentInput.bow) {
                delivered = { bow: true, ...(sentInput.move !== undefined ? { move: sentInput.move } : held.move !== undefined ? { move: held.move } : {}) };
            } else {
                const last = sentInput.click !== undefined || sentInput.move !== undefined || sentInput.clear ? sentInput : held;
                const knife = held.knife || held.bow || sentInput.knife;
                delivered = { ...(knife ? { knife: true } : {}), ...(last.click === undefined ? {} : { click: last.click }), ...(last.move === undefined ? {} : { move: last.move }), ...(last.clear ? { clear: true } : {}) };
            }
            held = undefined;
        } else if (lateShare > 0 && Object.keys(sentInput).length && w.rand() < lateShare) {
            held = sentInput;
            delivered = {};
        }

        // Exact packet builder (respects USER_EVENT cap = 5 and never drops while keeping chop or cut).
        const pkts: Pkt[] = [];
        const hasAction = !!(delivered.clear || delivered.bow || delivered.knife || delivered.click !== undefined || delivered.move !== undefined);
        const safeToDrop = hasAction || (chopGuess < 0 && cutGuess < 0);
        const reserved = (delivered.bow ? 2 : 0) + (delivered.knife ? 2 : 0) + (delivered.click !== undefined ? (delivered.knife ? 2 : 1) : 0) + (delivered.move !== undefined ? 1 : 0);
        const dropRoom = safeToDrop ? Math.max(0, 5 - reserved) : 0;
        let dropped = 0;
        for (let k = 0; k < dropRoom; k++) {
            if (w.dropBow() || w.dropNormal(1)) { pkts.push('drop'); dropped++; }
        }
        if (delivered.clear && dropped === 0) pkts.push('clear');
        if (delivered.bow) {
            // MoveClick BEFORE OpHeldU + IfButton so waypoints stay intact while cutting!
            if (delivered.move !== undefined) pkts.push('move');
            pkts.push('cutOak10');
        } else {
            if (delivered.knife) pkts.push(w.normalLogs > 0 ? 'knifeNormal' : 'cutOak10');
            if (delivered.click !== undefined) {
                pkts.push('click');
                if (delivered.knife) pkts.push('closeModal');
            }
            if (delivered.move !== undefined) pkts.push('move');
        }
        if (!pkts.length && w.dialogOpen && cutGuess < 0) pkts.push('closeModal');
        if (pkts.some(p => p !== 'closeModal')) retal = false;

        const from = w.me;
        const obs = w.step(true, pkts, delivered.click ?? -1, delivered.move ?? w.me, runs);
        if (obs.hit) { swingTick = w.t; retal = true; }
        const seen: Seen = { me: w.me, hit: obs.hit, swing: obs.swing, log: obs.gotLog, up: obs.upAfter, bow: obs.bowCut };
        guesses = follow(guesses, from, sentInput, seen, FARM_TREES.map(tr => steelChance(tr.oak, levelForXp(w.wcXp))));
        if (guesses[0]!.delay !== w.delay || guesses[0]!.chop !== w.chop || (guesses[0]!.cut ?? -1) !== w.cut) {
            wrongGuesses++;
            if (wrongGuesses <= traceWrong) {
                console.log(`WRONG t=${w.t} in=${JSON.stringify(sentInput)} pkts=${pkts.join('+')} obs=${JSON.stringify({ hit: obs.hit, sw: obs.swing, log: obs.gotLog, bow: obs.bowCut })} real=[d=${w.delay},ch=${w.chop},c=${w.cut},dlg=${w.dialogOpen}] guess=[d=${guesses[0]!.delay},ch=${guesses[0]!.chop},c=${guesses[0]!.cut ?? -1},p=${guesses[0]!.p.toFixed(2)}] logs=${w.oakLogs} bows=${w.oakBows} up=${obs.upAfter.slice(0, 3).map(u => u ? 1 : 0).join('')}`);
            }
        }
    }

    return w.result(w.t, 0, 1, wrongGuesses);
}

if (import.meta.main) {
    initPathfinding();
    const args = process.argv.slice(2);
    const lateArg = args.find(a => a.startsWith('--late='));
    const late = lateArg ? Number(lateArg.slice(7)) : 0;
    const seeds = args.filter(a => !a.startsWith('--')).map(Number).filter(Number.isFinite);
    const list = seeds.length ? seeds : [7];
    let oldSum = 0, newSum = 0;
    for (const s of list) {
        const o = simOldPlan(s, late);
        const n = simNewPlan(s, late);
        oldSum += o.ticks + PRE_OAKS;
        newSum += n.ticks + PRE_OAKS;
        console.log(
            `seed=${s} late=${late}\n` +
            `  OLD: total=${o.ticks + PRE_OAKS} (stage=${o.ticks} chop=${o.chopTicks} cut=${o.cutTicks}) packs=${o.packs} rolls=${o.rolls} (${(o.chopTicks / o.rolls).toFixed(2)}/r oak=${o.oakRolls} norm=${o.normalLogs}) bows=${o.bows} (${(o.cutTicks / o.bows).toFixed(2)}/b) lostCuts=${o.lostCuts} lowE=${o.runOutTicks}\n` +
            `  NEW: total=${n.ticks + PRE_OAKS} (stage=${n.ticks}) rolls=${n.rolls} (oak=${n.oakRolls} norm=${n.normalLogs}) bows=${n.bows} saved=${o.ticks - n.ticks} lostCuts=${n.lostCuts} lowE=${n.runOutTicks} wrong=${n.wrongGuesses}`
        );
    }
    if (list.length > 1) {
        console.log(`MEAN (${list.length} seeds, late=${late}): OLD=${(oldSum / list.length).toFixed(1)} NEW=${(newSum / list.length).toFixed(1)} saved=${((oldSum - newSum) / list.length).toFixed(1)}`);
    }
}
