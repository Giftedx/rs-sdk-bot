// Sheep Herder from preset quest_sheepherder (East Ardougne beside Councillor Halgrive; Haggis at the qp-filler row:
// every skill 99, the combat rune set, 200 coins). Reward: 4 QP, 3,100 coins (quest_sheepherder.rs2:5-9).
// Varp %sheepherderquest (60): 0 -> 1 Halgrive, 2 Orbon's suit bought, 3 Halgrive (queued completion). Varp 61 holds
// 3 bits per sheep (in pen, poisoned, burned); Halgrive pays at bits 0-12 = 7020 (councillor_halgrive.rs2:68-75).
// Server truth: quests/quest_sheepherder/scripts/npcs/*.rs2, locs/sheepherder_gate.rs2, locs/sheepherder_furnace.rs2,
// configs/sheepherder_area.dbrow (pen 2595-2609,3351-3364; gate zone 2592-2594,3360-3363).
import { readFileSync } from 'node:fs';
import { openQuest } from './quest-lib';
import { loadPathfinding } from '../../packages/core/src/pathcache';
import { questFlags } from '../../packages/core/src/quest-status';
import { declarePlannedWait } from '../../packages/core/src/status';
import { firedProd, herdStep, ownMove, PlayerWalls, pushCollision, pushPath, tileKey, type Dir, type Pending, type Tile } from '../../packages/workers/src/quest/sheepherder-plan';

const HALGRIVE = { x: 2617, z: 3299 };
const ORBON = { x: 2614, z: 3306 };
const GATE = { id: 167, x: 2594, z: 3361 };                // plaguesheep_gater, east wall of 2594,3361
const FURNACE = { id: 165, x: 2605, z: 3360 };
const ITEM = { feed: 279, prod: 278, jacket: 284, trousers: 285 };
const BONES: Record<number, number> = { 1: 280, 2: 281, 3: 282, 4: 283 };
const SPAWN: Record<number, { x: number; z: number }> = { 1: { x: 2609, z: 3344 }, 2: { x: 2621, z: 3367 }, 3: { x: 2560, z: 3389 }, 4: { x: 2610, z: 3391 } };
const inPen = (x: number, z: number) => x >= 2595 && x <= 2609 && z >= 3351 && z <= 3364;
const inGateZone = (x: number, z: number) => x >= 2592 && x <= 2594 && z >= 3360 && z <= 3363;

await loadPathfinding();
const rsmod: any = await import('../../vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js');
const can = (x: number, z: number, dx: number, dz: number): boolean => rsmod.canTravel(0, x, z, dx, dz, 1, 0, rsmod.CollisionType.NORMAL);
// canTravel checks the step, not the start tile: a 2x2 tree (2607,3343) covers 2608,3344, which it passed as a bot tile.
const open = (x: number, z: number): boolean => !rsmod.isFlagged(x, z, 0, rsmod.CollisionFlag.WALK_BLOCKED);
// The route map opens every door; a closed door stops the bot and the sheep (the Fishing Guild door at 2611,3394 sits on
// sheep 4's field), so the push planner bans door tiles. The pen gate stays: it ends the push path.
const DOORS = new Set((JSON.parse(readFileSync(new URL('../../knowledge/doors.json', import.meta.url), 'utf8')) as Array<{ x: number; z: number; level: number; loc: string }>)
    .filter(d => d.level === 0 && d.x >= 2540 && d.x <= 2640 && d.z >= 3320 && d.z <= 3410 && !/^plaguesheep_gate/.test(d.loc)).map(d => tileKey(d.x, d.z)));
const canPush = pushCollision(can, DOORS);

const q = await openQuest({ cap: 4000, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = (): number => q.pos()?.worldX ?? 0;
    const z = (): number => q.pos()?.worldZ ?? 0;
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
    const wear = async (id: number): Promise<void> => {
        await q.step(`wear ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), () => worn(id), 3, 3);
    };
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
    const pickup = (label: string, id: number) => q.step(label, () => { const g = ground(id); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(id), 15, 4);
    // The gate teleports the bot across (sheepherder_gate.rs2:1-21); in from the west needs the suit worn.
    const gateIn = () => q.step('gate in', () => q.opLoc(GATE, 1), () => inPen(x(), z()), 12, 4);
    const gateOut = () => q.step('gate out', () => q.opLoc(GATE, 1), () => !inPen(x(), z()), 12, 4);
    const banned = new Set<number>();
    const copies = (n: number): any[] => (q.st()?.nearbyNpcs ?? []).filter((m: any) => m.name === `Sick-looking sheep (${n})` && !banned.has(m.index) && !inPen(m.x, m.z));
    const prod = (m: any) => q.s.direct({ type: 'interactNpc', npcIndex: m.index, optionIndex: m.optionsWithIndex?.find((o: any) => /prod/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });

    const held = (id: number) => q.has(id) || worn(id);
    const suited = () => held(ITEM.jacket) && held(ITEM.trousers);
    if (process.env.SH_FROM !== 'herd') {
        // The quest varps are not sent, so a started quest (the journal flag) is resumed from Halgrive's own branch
        // (councillor_halgrive.rs2): "more protective clothing" names stage 1, "managed to find and dispose" stage 2, and
        // either hands over feed when the pack holds none; with every sheep burned he queues the completion instead.
        // A sheep's bones come only from the poisoned feed of stage 2, so a pack with bones, feed, suit and prod goes on herding.
        if (Object.values(BONES).some(id => q.has(id)) && q.has(ITEM.feed) && suited() && held(ITEM.prod)) {
            console.log('NOTE sheep herder resumed at stage 2 from the bones in the pack');
            q.milestone(1);
        } else if (questFlags((q.s as any).client)?.find(f => /^sheep herder$/i.test(f.name))?.state === 'started') {
            await q.walk('to halgrive', [{ x: HALGRIVE.x, z: HALGRIVE.z + 1, tol: 2 }]);
            await q.talk('halgrive resume', /^councillor halgrive$/i, [], () => questDone || q.sawText(/protective clothing|find and dispose/i), HALGRIVE, 60, true);
            await q.converse([], () => !q.dialogOpen(), 10);
            if (!questDone) {
                const stage = q.sawText(/more protective clothing/i) ? 1 : 2;
                console.log(`NOTE sheep herder resumed at stage ${stage}: feed ${q.has(ITEM.feed)}, suit ${suited()}, prod ${held(ITEM.prod)}`);
                if (!q.has(ITEM.feed)) await q.fail('resume: Halgrive handed over no poisoned feed');
                // At stage 2 Orbon sells the suit again when a piece is missing (doctor_orbon.rs2 doctor_orbon_post_clothing_purchase).
                // Bench extra:sweep-sheepherder-lost-suit.
                if (!suited()) console.log(`SHEEPHERDER_SUIT_AGAIN ${JSON.stringify({ stage, coins: q.cnt(995) })}`);
            }
            q.milestone(1);
        } else {
            // 1. Halgrive: "What's wrong?", "I can do that for you." gives the poisoned feed and sets 1.
            await q.talk('halgrive 1', /^councillor halgrive$/i, [/what's wrong/i, /i can do that for you/i], () => q.has(ITEM.feed) && q.sawText(/discoloured wool/i), HALGRIVE, 80);
            q.milestone(1);
        }
        if (!questDone) {
            // 2. Orbon: "Ok, I'll take it." sells the suit for 100 coins and sets 2; both pieces worn.
            if (!suited()) {
                await q.walk('to orbon', [{ x: ORBON.x, z: ORBON.z - 1, tol: 2 }]);
                await q.talk('orbon', /^doctor orbon$/i, [/i'll take it/i], () => q.has(ITEM.jacket) && q.has(ITEM.trousers), ORBON, 40);
            }
            if (!worn(ITEM.jacket)) await wear(ITEM.jacket);
            if (!worn(ITEM.trousers)) await wear(ITEM.trousers);
            q.milestone(2);

            // 3. The cattle prod lies inside the pen: in, pick it up, out, wield it.
            if (!held(ITEM.prod)) {
                await q.walk('to pen gate', [{ x: 2593, z: 3361, tol: 0 }]);
                q.milestone('gate');
                await gateIn();
                // The worn suit leaves the armour in the pack: with no free slot the prod stays on the ground.
                await q.overflow.makeRoom('cattle prod');
                await pickup('cattle prod', ITEM.prod);
                q.milestone('picked');
                await gateOut();
            }
            if (!worn(ITEM.prod)) await wear(ITEM.prod);
            q.milestone('prod');
        }
    }

    // 4. Herd the 4 sheep into the gate zone, nearest first; one more prod there makes the sheep jump the gate. A
    // burned sheep's bits are set again by its furnace, so a resume herds all four.
    const jumps = () => q.msgCount(/obligingly jumps over the gate/i);
    // The tick of the bot's last step: p_arrivedelay holds a prod one tick after a step (sheepherder-plan.ts).
    let botMovedAt = -1, lastTile = '';
    const offMove = q.s.onTick(() => { const t = `${x()},${z()}`; if (t !== lastTile) { lastTile = t; botMovedAt = q.s.tick(); } });
    const walls = new PlayerWalls();
    const offWalls = q.s.onTick(() => walls.see(q.s.tick(), q.st()?.nearbyPlayers ?? [], q.st()?.player?.index));
    // The push path from a tile: other NPCs within 2 tiles and players in the way block it; when they box the sheep in,
    // the path without the NPCs, then without the players.
    const planFrom = (selfIndex: number) => (t: Tile, lastDir: Dir | null): Tile[] | null => {
        const occ = new Set<number>((q.st()?.nearbyNpcs ?? []).filter((o: any) => o.index !== selfIndex && Math.max(Math.abs(o.x - t.x), Math.abs(o.z - t.z)) <= 2).map((o: any) => tileKey(o.x, o.z)));
        const players = walls.tiles(t);
        return pushPath(t.x, t.z, canPush, open, occ, lastDir, players) ?? pushPath(t.x, t.z, canPush, open, new Set(), lastDir, players)
            ?? pushPath(t.x, t.z, canPush, open, new Set(), lastDir);
    };
    // The copy (each sheep has 3 spawns) with the fewest push ticks plus the bot's walk to it (2 tiles a tick).
    const pick = (n: number): any => copies(n).map((m: any) => ({ m, p: planFrom(m.index)({ x: m.x, z: m.z }, null) }))
        .filter(c => c.p).sort((a, b) => (a.p!.length * 2 + q.cheb(a.m.x, a.m.z) / 2) - (b.p!.length * 2 + q.cheb(b.m.x, b.m.z) / 2))[0]?.m;
    const left = new Set(questDone ? [] : [1, 2, 3, 4]);
    const inPenQueue: Array<{ n: number; jumpedAt: number }> = [];
    const feedPending = async () => {
        if (!inPenQueue.length) return;
        await gateIn();
        while (inPenQueue.length) {
            const item = inPenQueue.shift()!;
            const bones = BONES[item.n]!;
            await q.step(`feed ${item.n}`, () => { const k = (q.st()?.nearbyNpcs ?? []).filter((o: any) => o.name === `Sick-looking sheep (${item.n})` && inPen(o.x, o.z))[0]; return k ? q.useOnNpc(ITEM.feed, k) : q.waitTicks(1); }, () => q.dialogOpen() || !!ground(bones), 10, 4);
            await q.converse([], () => !q.dialogOpen(), 6);
            await q.waitUntil(() => !!ground(bones), 6);
            // The suit puts the worn armour into the pack, so a full pack has no slot for the bones: food leaves it first.
            await q.overflow.makeRoom(`bones ${item.n}`);
            await pickup(`bones ${item.n}`, bones);
            q.milestone(`fed${item.n}`);
        }
        if (left.size) await gateOut();
    };
    const ORDER = [1, 2, 3, 4];
    /** The longest herd of one sheep. The longest of 80 plays took 542 ticks. */
    const SHEEP_TICKS = 900;
    // A resumed run that holds the prod stands at Halgrive or further away, out of reach of the dashes below.
    if (left.size && q.cheb(GATE.x, GATE.z) > 40) await q.walk('to pen gate', [{ x: 2593, z: 3361, tol: 0 }]);
    while (left.size) {
        const n = ORDER.find(k => left.has(k))!;
        // Its bones in the pack (a resume): the server refuses the prod, and the furnace pass below burns them.
        if (q.has(BONES[n]!)) { left.delete(n); continue; }
        // Sheep 1 grazes south of the pen; the walk round the pen's east side is given as waypoints.
        // The walks are client-routed dashes: walkPath "opens" the pen gate as a door, and the gate teleports the
        // suited bot into the pen (one trial stood 224 ticks inside it).
        const via = n === 1 ? [[2611, 3366], [2613, 3353]] : [];
        if (!pick(n) || n === 1) for (const [wx, wz] of [...via, [SPAWN[n]!.x, SPAWN[n]!.z]]) await q.dash(`to sheep ${n}`, wx!, wz!, 3, 40);
        // 5. Push it into the gate zone, then one more prod: one decision each tick (herdStep), sent for the next tick.
        const j0 = jumps(), t0 = q.T();
        // A herd gives no XP and no item, and with copies left behind it can last longer than the 450 ticks after which the
        // runner ends a step that stands. The limits of this loop (28 ticks no nearer, SHEEP_TICKS in all) end a herd that hangs.
        const herds = declarePlannedWait(q.s, `herds sheep ${n}`, SHEEP_TICKS);
        let m: any = pick(n), pending: Pending | null = null, lastTick = -1, walkTo = '';
        let prods = 0, walks = 0, waits = 0, missed = 0, noSheep = 0, lastSeen: Tile | null = null, bestAt = Infinity, bestTick = q.T();
        let ownBefore = false, noPush = 0, stops = 0, wallKey = '';
        while (jumps() === j0) {
            await q.waitUntil(() => q.s.tick() > lastTick, 2);
            await q.guard(`sheep ${n}`);
            lastTick = q.s.tick();
            const cur = m && (q.st()?.nearbyNpcs ?? []).find((o: any) => o.index === m.index);
            // The prod in the gate zone teleports the sheep into the pen, then deletes it and sends the jump message two
            // ticks later (p_delay(2), diseased_sheep.rs2:90-100).
            const jumped = (t: Tile | null) => !!t && (inGateZone(t.x, t.z) || inPen(t.x, t.z));
            if (cur ? inPen(cur.x, cur.z) : jumped(lastSeen)) { await q.waitUntil(() => jumps() !== j0, 6); if (jumps() !== j0) break; }
            if (!cur) {
                m = pick(n); pending = null; lastSeen = null; ownBefore = false; noPush = 0;
                if (!m) {
                    // Every copy banned: a banned copy may have wandered out of its pocket since, so all are tried again.
                    banned.clear();
                    if (++noSheep >= 5) await q.fail(`sheep ${n}: no copy in reach after ${noSheep} searches (${banned.size} banned)`);
                    await q.dash(`find sheep ${n}`, SPAWN[n]!.x, SPAWN[n]!.z, 3, 40);
                }
                continue;
            }
            noSheep = 0;
            const sheepAt: Tile = { x: cur.x, z: cur.z };
            pending = firedProd(pending, lastTick, { x: x(), z: z() }, sheepAt);
            if (pending && pending.dir && pending.fireAt === lastTick - 1 && (sheepAt.x !== pending.from.x + pending.dir[0] || sheepAt.z !== pending.from.z + pending.dir[1])) missed++;
            const own = ownMove(lastTick, lastSeen, sheepAt, pending), wandering = own && ownBefore;
            ownBefore = own;
            lastSeen = sheepAt;
            // A copy that gets no closer to the gate zone in 28 ticks is boxed in (a pocket, or other NPCs): the next copy.
            const left2 = planFrom(cur.index)(sheepAt, null)?.length ?? Infinity;
            // A player who comes to stand in the way makes the path longer, so the count starts again.
            const wallNow = [...walls.tiles(sheepAt)].sort().join();
            if (left2 < bestAt || (wallNow !== wallKey && left2 > bestAt + 1)) { bestAt = left2; bestTick = q.T(); }
            wallKey = wallNow;
            // If a previously jumped sheep nears the 150-tick pen despawn timer, pause to feed it safely.
            if (inPenQueue.length > 0 && q.T() - inPenQueue[0]!.jumpedAt >= 115) {
                await feedPending();
                bestTick = q.T();
                walkTo = '';
                pending = null;
                continue;
            }
            if (q.T() - bestTick > 28) {
                console.log(`NOTE sheep ${n} copy ${cur.index} made no progress at ${sheepAt.x},${sheepAt.z} for 28 ticks; next copy`);
                banned.add(cur.index); m = null; bestAt = Infinity; bestTick = q.T();
                continue;
            }
            if (q.T() - t0 > SHEEP_TICKS) await q.fail(`sheep ${n}: not in the pen after ${SHEEP_TICKS} ticks at ${sheepAt.x},${sheepAt.z}`);
            const act = herdStep({ tick: lastTick, bot: { x: x(), z: z() }, botMovedAt, sheep: sheepAt, pending, wandering, delayed: Boolean(q.st()?.player?.delayed) }, canPush, planFrom(cur.index));
            // No push at all for 4 ticks: a dead end (the lane at 2610,3351-3352 takes a sheep that wanders home from
            // the pen's east side, and no tile behind it is open). Its wander cannot walk it out, so the next copy.
            noPush = act.kind === 'wait' && act.why === 'no push path' ? noPush + 1 : 0;
            if (noPush >= 4) {
                console.log(`NOTE sheep ${n} copy ${cur.index} has no push at ${sheepAt.x},${sheepAt.z}; next copy`);
                banned.add(cur.index); m = null; bestAt = Infinity; bestTick = q.T(); noPush = 0;
                continue;
            }
            if (act.why === 'stop wander') stops++;
            if (process.env.SH_TRACE) console.log(`TRACE ${n} t=${lastTick} bot=${x()},${z()} moved=${botMovedAt} sheep=${sheepAt.x},${sheepAt.z} ${act.kind} ${act.why}${act.kind === 'walk' ? ` ${act.to.x},${act.to.z}` : ''}`);
            if (act.kind === 'prod') { await prod(cur); walkTo = ''; if (act.pending) { pending = act.pending; prods++; } }
            else if (act.kind === 'walk') {
                // A walk already under way to the same tile is not sent again.
                const k = `${act.to.x},${act.to.z}`;
                if (k !== walkTo || botMovedAt < lastTick) { await q.s.direct({ type: 'walkTo', x: act.to.x, z: act.to.z, running: true, reason: 'SDK' }); walkTo = k; }
                walks++;
            } else waits++;
        }
        herds('in the pen');
        console.log(`NOTE sheep ${n} in the pen after ${prods} prods (${walks} walk ticks, ${waits} waits, ${missed} missed, ${stops} wander stops) in ${q.T() - t0} ticks at ${q.T()}`);
        left.delete(n);
        q.milestone(`sheep${n}`);
        // Pen sheep persist 150 ticks (diseased_sheep.rs2:95): batch sheep 1+2 in one gateIn/gateOut when sheep 2 follows immediately.
        inPenQueue.push({ n, jumpedAt: q.T() });
        if (!(n === 1 && left.has(2))) {
            await feedPending();
        }
    }
    await feedPending();

    // 6. The bones of all four into the furnace in one trip: Halgrive checks only that all four are burned
    // (councillor_halgrive.rs2:61), and one sheep's bones stop only the prod of that same sheep (diseased_sheep.rs2:69).
    for (const n of [1, 2, 3, 4]) {
        const bones = BONES[n]!;
        if (!q.has(bones)) continue;
        if (!inPen(x(), z())) await gateIn();
        await q.step(`furnace ${n}`, () => q.useOnLoc(bones, FURNACE), () => !q.has(bones), 10, 4);
        // p_delay(3) before the bits are set (sheepherder_furnace.rs2:16-23) holds the bot 4 ticks (PlayerOps.ts P_DELAY:
        // delayedUntil = tick + 1 + 3); an op sent in a held tick is dropped and the step resends 2 ticks later.
        await q.waitTicks(4);
        q.milestone(`burned${n}`);
    }

    // 7. Out, back to Halgrive, who queues the completion.
    if (!questDone) {
        if (inPen(x(), z())) await gateOut();
        await q.walk('to halgrive', [{ x: HALGRIVE.x, z: HALGRIVE.z + 1, tol: 2 }]);
        await q.talk('halgrive 2', /^councillor halgrive$/i, [], () => questDone, HALGRIVE, 60, true);
        await q.converse([], () => !q.dialogOpen(), 10);
    }
    q.milestone(3);
    off();
    offMove();
    offWalls();
    await q.end(questDone, 'qp=4');
} catch (e) { await q.fail(String(e)); }
