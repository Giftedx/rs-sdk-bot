// Sheep Herder from preset quest_sheepherder (East Ardougne beside Councillor Halgrive; Haggis at the qp-filler row:
// every skill 99, the combat rune set, 200 coins). Reward: 4 QP, 3,100 coins (quest_sheepherder.rs2:5-9).
// Varp %sheepherderquest (60): 0 -> 1 Halgrive, 2 Orbon's suit bought, 3 Halgrive (queued completion). Varp 61 holds
// 3 bits per sheep (in pen, poisoned, burned); Halgrive pays at bits 0-12 = 7020 (councillor_halgrive.rs2:68-75).
// Server truth: quests/quest_sheepherder/scripts/npcs/*.rs2, locs/sheepherder_gate.rs2, locs/sheepherder_furnace.rs2,
// configs/sheepherder_area.dbrow (pen 2595-2609,3351-3364; gate zone 2592-2594,3360-3363).
import { openQuest } from './quest-lib';
import { loadPathfinding } from '../../packages/core/src/pathcache';
import { questFlags } from '../../packages/core/src/quest-status';
import {
    CARDINAL_DIRS,
    computePushPath,
    inGateZone,
    inPen,
    pickNextSheepNumber,
    planHerdingStep,
    selectBestSheepCopy,
    shouldFlushPen,
    tileKey,
} from '../../packages/workers/src/quest/sheepherder-helpers';

const HALGRIVE = { x: 2617, z: 3299 };
const ORBON = { x: 2614, z: 3306 };
const GATE = { id: 167, x: 2594, z: 3361 };                // plaguesheep_gater, east wall of 2594,3361
const FURNACE = { id: 165, x: 2605, z: 3360 };
const ITEM = { feed: 279, prod: 278, jacket: 284, trousers: 285 };
const BONES: Record<number, number> = { 1: 280, 2: 281, 3: 282, 4: 283 };
const SPAWN: Record<number, { x: number; z: number }> = {
    1: { x: 2609, z: 3344 },
    2: { x: 2621, z: 3367 },
    3: { x: 2560, z: 3389 },
    4: { x: 2610, z: 3391 },
};

await loadPathfinding();
const rsmod: any = await import('../../vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js');
const can = (x: number, z: number, dx: number, dz: number): boolean => rsmod.canTravel(0, x, z, dx, dz, 1, 0, rsmod.CollisionType.NORMAL);
// Exclude WALK_BLOCKED and ROOF so masked doors never route bots into adjacent buildings.
const open = (x: number, z: number): boolean => !rsmod.isFlagged(x, z, 0, rsmod.CollisionFlag.WALK_BLOCKED | rsmod.CollisionFlag.ROOF);

const q = await openQuest({ cap: 4000, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = (): number => q.pos()?.worldX ?? 0;
    const z = (): number => q.pos()?.worldZ ?? 0;
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
    const wear = async (id: number): Promise<void> => {
        await q.step(`wear ${id}`, () => {
            const sl = q.slot(id);
            return sl !== undefined ? q.s.direct({ type: 'useInventoryItem', slot: sl, optionIndex: 2, reason: 'SDK' }) : q.waitTicks(1);
        }, () => worn(id), 3, 3);
    };
    const wearSuit = async (): Promise<void> => {
        await q.step('wear suit', () => {
            const s1 = q.slot(ITEM.jacket), s2 = q.slot(ITEM.trousers);
            if (!worn(ITEM.jacket) && s1 !== undefined) void q.s.direct({ type: 'useInventoryItem', slot: s1, optionIndex: 2, reason: 'SDK' });
            if (!worn(ITEM.trousers) && s2 !== undefined) void q.s.direct({ type: 'useInventoryItem', slot: s2, optionIndex: 2, reason: 'SDK' });
            return q.waitTicks(1);
        }, () => worn(ITEM.jacket) && worn(ITEM.trousers), 3, 3);
    };
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
    const pickup = (label: string, id: number) => q.step(label, () => { const g = ground(id); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(id), 15, 4);
    // The gate teleports the bot across (sheepherder_gate.rs2:1-21); in from the west needs the suit worn.
    const gateIn = () => q.step('gate in', () => q.opLoc(GATE, 1), () => x() >= 2595, 12, 4);
    const gateOut = () => q.step('gate out', () => q.opLoc(GATE, 1), () => x() <= 2594, 12, 4);
    const banned = new Set<number>();
    const sheepCopies = (n: number): any[] => (q.st()?.nearbyNpcs ?? []).filter((m: any) => m.name === `Diseased sheep ${n}` && !inPen(m.x, m.z));
    const sheepByIdx = (n: number, idx: number): any => (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === idx && m.name === `Diseased sheep ${n}` && !inPen(m.x, m.z));
    const prod = (m: any) => q.s.direct({ type: 'interactNpc', npcIndex: m.index, optionIndex: m.optionsWithIndex?.find((o: any) => /prod/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });

    const held = (id: number) => q.has(id) || worn(id);
    const suited = () => held(ITEM.jacket) && held(ITEM.trousers);
    if (process.env.SH_FROM !== 'herd') {
        // The quest varps are not sent, so a started quest (the journal flag) is resumed from Halgrive's own branch
        // (councillor_halgrive.rs2): "more protective clothing" names stage 1, "managed to find and dispose" stage 2, and
        // either hands over feed when the pack holds none; with every sheep burned he queues the completion instead.
        if (questFlags((q.s as any).client)?.find(f => /^sheep herder$/i.test(f.name))?.state === 'started') {
            await q.walk('to halgrive', [{ x: HALGRIVE.x, z: HALGRIVE.z + 1, tol: 2 }]);
            await q.talk('halgrive resume', /^councillor halgrive$/i, [], () => questDone || q.sawText(/protective clothing|find and dispose/i), HALGRIVE, 60, true);
            await q.converse([], () => !q.dialogOpen(), 10);
            if (!questDone) {
                const stage = q.sawText(/more protective clothing/i) ? 1 : 2;
                console.log(`NOTE sheep herder resumed at stage ${stage}: feed ${q.has(ITEM.feed)}, suit ${suited()}, prod ${held(ITEM.prod)}`);
                if (!q.has(ITEM.feed)) await q.fail('resume: Halgrive handed over no poisoned feed');
                // Orbon sells his one suit at stage 1 only (doctor_orbon.rs2); past that the suit comes from the bank pass.
                if (!suited() && stage === 2) await q.fail('resume: plague suit not held at stage 2 and Orbon sells none; bank it');
            }
            q.milestone(1);
        } else {
            // 1. Halgrive: inv_add(poisoned_feed) + varp=1 fire before the last two dialogue pages (councillor_halgrive.rs2:43-47).
            await q.talk('halgrive 1', /^councillor halgrive$/i, [/what's wrong/i, /i can do that for you/i], () => q.has(ITEM.feed), HALGRIVE, 80, true);
            q.milestone(1);
        }
        if (!questDone) {
            // 2. Orbon: inv_add(jacket, trousers) + varp=2 fire before the last two pages (doctor_orbon.rs2:53-59); batch-wear both pieces.
            if (!suited()) {
                await q.walk('to orbon', [{ x: ORBON.x, z: ORBON.z - 1, tol: 2 }]);
                await q.talk('orbon', /^doctor orbon$/i, [/i'll take it/i], () => q.has(ITEM.jacket) && q.has(ITEM.trousers), ORBON, 40, true);
            }
            if (!worn(ITEM.jacket) || !worn(ITEM.trousers)) await wearSuit();
            q.milestone(2);

            // 3. The cattle prod lies inside the pen: in, pick it up, out, wield it.
            if (!held(ITEM.prod)) {
                await q.walk('to pen gate', [{ x: 2593, z: 3361, tol: 0 }]);
                await gateIn();
                await pickup('cattle prod', ITEM.prod);
                if (!worn(ITEM.prod)) await wear(ITEM.prod);
                await gateOut();
            }
            if (!worn(ITEM.prod)) await wear(ITEM.prod);
            q.milestone('prod');
        }
    }

    // 4. Herd the 4 sheep into the gate zone at 2.00 ticks/tile (0-tick p_arrivedelay when stationary + immediate lookahead
    // pre-step on the tick npc_walk executes), batching pen feeding/incineration before the 150t pen respawn expires.
    const jumps = () => q.msgCount(/obligingly jumps over the gate/i);
    const left = new Set<number>(questDone ? [] : [1, 2, 3, 4]);
    const penDeadlines = new Map<number, number>();

    const processPen = async (): Promise<void> => {
        if (!penDeadlines.size) return;
        await gateIn();
        const batch = [...penDeadlines.entries()].sort((a, b) => a[1] - b[1]).map(([n]) => n);
        const toBurn: number[] = [];
        for (const n of batch) {
            const kInPen = () => (q.st()?.nearbyNpcs ?? []).find((o: any) => o.name === `Diseased sheep ${n}` && inPen(o.x, o.z));
            if (!kInPen()) {
                console.log(`WARN pen sheep ${n} absent; re-queueing`);
                penDeadlines.delete(n);
                left.add(n);
                continue;
            }
            const bones = BONES[n]!;
            await q.step(`feed ${n}`, () => { const k = kInPen(); return k ? q.useOnNpc(ITEM.feed, k) : q.waitTicks(1); }, () => q.dialogOpen() || !!ground(bones), 10, 4);
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen() || !!ground(bones), 4, true, ['R']);
            await q.waitUntil(() => !!ground(bones), 6);
            await pickup(`bones ${n}`, bones);
            penDeadlines.delete(n);
            toBurn.push(n);
        }
        for (const n of toBurn) {
            const bones = BONES[n]!;
            if (!q.has(bones)) continue;
            const b0 = q.msgCount(/remains burn to dust/i);
            await q.step(`furnace ${n}`, () => q.useOnLoc(bones, FURNACE), () => !q.has(bones), 10, 4);
            await q.waitUntil(() => q.msgCount(/remains burn to dust/i) > b0, 6);
            q.milestone(`burned${n}`);
        }
        if (left.size || penDeadlines.size) await gateOut();
    };

    const pickCopy = (n: number) => {
        const copies = sheepCopies(n);
        const occ = new Set<number>((q.st()?.nearbyNpcs ?? []).map((o: any) => tileKey(o.x, o.z)));
        return selectBestSheepCopy(copies, { x: x(), z: z() }, can, open, occ, banned);
    };

    while (left.size || penDeadlines.size) {
        if (shouldFlushPen(penDeadlines, left.size, q.T(), 2, 30)) {
            await processPen();
            continue;
        }
        const n = pickNextSheepNumber(left);
        if (n === undefined) break;

        if (!pickCopy(n) || (n === 1 && z() > 3356)) {
            const via = n === 1 && z() > 3356 ? [[2611, 3366], [2613, 3353]] : [];
            for (const [wx, wz] of [...via, [SPAWN[n]!.x, SPAWN[n]!.z]]) await q.dash(`to sheep ${n}`, wx!, wz!, 4, 40);
        }

        const j0 = jumps();
        let pushes = 0, stuck = 0, lastAt = '', noPath = 0, noSheep = 0, walkFail = 0;
        let targetIdx: number | null = pickCopy(n)?.copy.index ?? null;
        let safetyFlush = false;

        while (jumps() === j0) {
            await q.guard(`sheep ${n}`);
            if (penDeadlines.size > 0 && shouldFlushPen(penDeadlines, left.size, q.T(), 2, 32)) {
                safetyFlush = true;
                break;
            }
            let m = targetIdx !== null && !banned.has(targetIdx) ? sheepByIdx(n, targetIdx) : undefined;
            if (!m) {
                const chosen = pickCopy(n);
                if (chosen) {
                    targetIdx = chosen.copy.index;
                    m = chosen.copy;
                }
            }
            if (!m) {
                if (++noSheep >= 5) await q.fail(`sheep ${n}: no copy in reach after ${noSheep} searches (${banned.size} banned)`);
                await q.dash(`find sheep ${n}`, SPAWN[n]!.x, SPAWN[n]!.z, 3, 40);
                targetIdx = pickCopy(n)?.copy.index ?? null;
                continue;
            }
            noSheep = 0;
            const at = `${m.x},${m.z}`;
            stuck = at === lastAt ? stuck + 1 : 0;
            lastAt = at;
            if (stuck > 60) {
                console.log(`WARN sheep ${n} copy ${m.index} stuck at ${at}; switching copy`);
                banned.add(m.index);
                targetIdx = null;
                stuck = 0;
                continue;
            }

            if (inGateZone(m.x, m.z)) {
                const adjOk = Math.abs(x() - m.x) + Math.abs(z() - m.z) === 1 && !inPen(x(), z()) && can(x(), z(), m.x - x(), m.z - z());
                if (!adjOk) {
                    const nb = CARDINAL_DIRS
                        .map(([dx, dz]) => ({ tx: m.x + dx, tz: m.z + dz, dx, dz }))
                        .filter(({ tx, tz, dx, dz }) => !inPen(tx, tz) && can(tx, tz, -dx, -dz) && open(tx, tz))
                        .sort((a, b) => q.cheb(a.tx, a.tz) - q.cheb(b.tx, b.tz))[0];
                    if (nb) {
                        await q.s.direct({ type: 'walkTo', x: nb.tx, z: nb.tz, running: true, reason: 'SDK' });
                        await q.waitUntil(() => (x() === nb.tx && z() === nb.tz) || (() => { const cur = sheepByIdx(n, m.index); return !cur || cur.x !== m.x || cur.z !== m.z; })(), 6);
                        const cur = sheepByIdx(n, m.index);
                        if (!cur || cur.x !== m.x || cur.z !== m.z || x() !== nb.tx || z() !== nb.tz) continue;
                    }
                }
                await prod(m);
                await q.waitUntil(() => jumps() !== j0, 6);
                continue;
            }

            const occ = new Set<number>((q.st()?.nearbyNpcs ?? []).filter((o: any) => o.index !== m.index).map((o: any) => tileKey(o.x, o.z)));
            const path =
                computePushPath(m.x, m.z, can, open, occ, true) ??
                computePushPath(m.x, m.z, can, open, new Set(), true) ??
                computePushPath(m.x, m.z, can, open, new Set(), false);
            if (!path || path.length < 2) {
                if (++noPath >= 8) {
                    console.log(`NOTE sheep ${n} copy ${m.index} boxed in at ${at}; next copy`);
                    banned.add(m.index);
                    targetIdx = null;
                    noPath = 0;
                }
                await q.waitTicks(2);
                continue;
            }
            noPath = 0;

            const step = planHerdingStep(path);
            const { pushTile, nextPushTile, s0 } = step;

            if (!(x() === pushTile.x && z() === pushTile.z)) {
                const wr: any = await q.s.direct({ type: 'walkTo', x: pushTile.x, z: pushTile.z, running: true, reason: 'SDK' });
                if (wr && wr.success === false) {
                    if (++walkFail >= 3) {
                        console.log(`WARN sheep ${n} copy ${m.index} walkTo ${pushTile.x},${pushTile.z} rejected; next copy`);
                        banned.add(m.index);
                        targetIdx = null;
                        walkFail = 0;
                    }
                    await q.waitTicks(1);
                    continue;
                }
                walkFail = 0;
                const maxWait = Math.min(8, Math.max(2, Math.ceil(q.cheb(pushTile.x, pushTile.z) / 2) + 2));
                await q.waitUntil(() => {
                    const cur = sheepByIdx(n, m.index);
                    return (x() === pushTile.x && z() === pushTile.z) || !cur || cur.x !== s0.x || cur.z !== s0.z;
                }, maxWait);
                const mCheck = sheepByIdx(n, m.index);
                if (!mCheck || mCheck.x !== s0.x || mCheck.z !== s0.z || x() !== pushTile.x || z() !== pushTile.z) continue;
            }

            const mBefore = sheepByIdx(n, m.index);
            if (!mBefore || mBefore.x !== s0.x || mBefore.z !== s0.z) continue;

            // Player is already stationary on pushTile -> p_arrivedelay takes 0 ticks; prod queues npc_walk(s1) for tick T+1.
            await prod(mBefore);
            pushes++;
            await q.waitTicks(1);
            if (jumps() !== j0) break;

            const mAfter = sheepByIdx(n, m.index);
            if (mAfter && mAfter.x === s0.x && mAfter.z === s0.z && x() === pushTile.x && z() === pushTile.z) {
                // Pre-step in parallel with processNpcs(T+1) moving sheep s0 -> s1 so player lands on nextPushTile for tick T+2.
                await q.s.direct({ type: 'walkTo', x: nextPushTile.x, z: nextPushTile.z, running: true, reason: 'SDK' });
                await q.waitTicks(1);
            } else if (x() !== pushTile.x || z() !== pushTile.z) {
                await q.waitTicks(1);
            }
        }

        if (safetyFlush) {
            console.log(`NOTE pausing sheep ${n} after ${pushes} prods to flush pen batch before timeout at ${q.T()}`);
            await processPen();
            continue;
        }
        console.log(`NOTE sheep ${n} in the pen after ${pushes} prods at ${q.T()}`);
        left.delete(n);
        penDeadlines.set(n, q.T() + 145);
        q.milestone(`sheep${n}`);
    }

    // 6. Out, back to Halgrive, who queues the completion.
    if (!questDone) {
        if (x() >= 2595) await gateOut();
        await q.walk('to halgrive', [{ x: HALGRIVE.x, z: HALGRIVE.z + 1, tol: 2 }]);
        await q.talk('halgrive 2', /^councillor halgrive$/i, [], () => questDone, HALGRIVE, 60, true);
        await q.converse([], () => !q.dialogOpen(), 10);
    }
    q.milestone(3);
    off();
    await q.end(questDone, 'qp=4');
} catch (e) { await q.fail(String(e)); }
