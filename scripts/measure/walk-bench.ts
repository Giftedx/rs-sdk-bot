// Walk benchmark: Lumbridge (3222,3218) to the Port Sarim seamen (3029,3217) on the danger-checked route.
// Usage: bun scripts/measure/walk-bench.ts <bot> <sdk|glide|flat|alch|alch2> [legs]
//   sdk:   bot.walkTo per waypoint (what thieving60.ts does): it waits to arrive at every path corner.
//   glide: one path for the whole route; each click goes to the path tile LOOKAHEAD steps ahead, and the next
//          click is sent before the bot gets there, so it never stands still between clicks.
//   flat:  the glide path with one click each 5 ticks, 20 tiles ahead.
//   alch:  a click, then one High Level Alchemy on a noted stack in the next tick: one cast each 6 ticks.
//   alch2: a click 22 to 30 tiles ahead, then two casts: two casts each 11 ticks.
//          A cast holds the player for 5 ticks (alchemy.rs2 p_delay(3)), and the server refuses each click in that
//          time. A cast in the tick of the click clears the path (engine World.ts processClientsIn: unsetMapFlag for a
//          batch with a walk that leaves the player delayed). No cast starts so late that the player arrives held.
// [legs] walks the route that many times, out and back (default 1). flat and alch also print WALK_ALCH: the casts that
// landed (runes used), the clicks and casts sent while the server held the player, the ticks with no step (lost), the
// ticks below running speed, the most user events of one tick (engine ClientGameProtCategory.USER_EVENT allows 5) and,
// for each other opcode, its total and its most in one tick.
// Prints WALK <mode> <ticks> <tiles> <stops> energy=<start>-><end>. "stops" counts ticks the bot did not move.
import { openBot, finish } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { loadPathfinding } from '../../packages/core/src/pathcache';
import { opcodeTap } from '../../packages/core/src/inprocess/packet-counts';
import { ClientProt } from '../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { Spells } from '../../vendor/rs-sdk/sdk/spells';

const [bot, mode, legsArg] = process.argv.slice(2);
const OUT: [number, number][] = [[3225, 3240], [3180, 3258], [3100, 3285], [3060, 3265], [3047, 3237], [3029, 3217]];
const BACK: [number, number][] = [...OUT.slice(0, -1).reverse(), [3222, 3218]];
const ROUTE = Array.from({ length: Math.max(1, Number(legsArg ?? 1) || 1) }, (_, i) => (i % 2 ? BACK : OUT)).flat();
const END = ROUTE[ROUTE.length - 1]!;
const CAST_TICKS = 5, FAR_LOOK = 20, PAIR_LOOK = 30, PAIR_REACH = 22, NATURE = 561, PLATE_NOTE = 1116;
const LOOKAHEAD = 14;
const s = await openBot(bot!);
try {
    await waitTicks(s, 5);
    const pos = () => s.sdk.getState()?.player;
    const e0 = pos()?.runEnergy;
    let stops = 0, tiles = 0;
    let last = pos();
    const off = s.onTick(() => {
        const p = pos();
        if (p && last) { const d = Math.max(Math.abs(p.worldX - last.worldX), Math.abs(p.worldZ - last.worldZ)); if (d === 0) stops++; tiles += d; }
        last = p;
    });
    const t0 = s.tick();
    if (mode === 'sdk') {
        for (const [x, z] of ROUTE) await s.bot.walkTo(x, z, 3);
    } else {
        await loadPathfinding();
        const pf: any = await import('../../vendor/rs-sdk/sdk/pathfinding');
        // Expand the route into single tiles along findLongPath's corners.
        const full: { x: number; z: number }[] = [];
        let from = pos()!;
        let cur = { x: from.worldX, z: from.worldZ };
        for (const [x, z] of ROUTE) {
            for (const w of pf.findLongPath(0, cur.x, cur.z, x, z)) {
                const steps = Math.max(Math.abs(w.x - cur.x), Math.abs(w.z - cur.z));
                for (let k = 1; k <= steps; k++) full.push({ x: Math.round(cur.x + ((w.x - cur.x) * k) / steps), z: Math.round(cur.z + ((w.z - cur.z) * k) / steps) });
                cur = { x: w.x, z: w.z };
            }
        }
        const goal = full[full.length - 1]!;
        if (mode === 'flat' || mode === 'alch' || mode === 'alch2') {
            const inv = () => s.sdk.getState()?.inventory ?? [];
            const count = (id: number) => inv().reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
            const area = s.client as unknown as { mapBuildBaseX: number; mapBuildBaseZ: number };
            const inScene = (q: { x: number; z: number }) => [q.x - area.mapBuildBaseX, q.z - area.mapBuildBaseZ].every(v => v >= 1 && v <= 102);
            const USER = new Set<number>([ClientProt.MOVE_GAMECLICK, ClientProt.MOVE_MINIMAPCLICK, ClientProt.MOVE_OPCLICK, ClientProt.OPHELDT]);
            const natures = count(NATURE), tap = opcodeTap(s.client as never), other = new Map<number, { total: number; max: number }>();
            let at = 0, clicks = 0, casts = 0, held = 0, lost = 0, slow = 0, splits = 0, pairs = 0, maxUser = 0, maxOther = 0;
            let prev = pos()!, next = s.tick(), castAt: number[] = [];
            const note = () => {
                const seen = new Map<number, number>();
                let user = 0;
                for (const op of tap?.take() ?? []) { if (USER.has(op)) user++; else seen.set(op, (seen.get(op) ?? 0) + 1); }
                maxUser = Math.max(maxUser, user);
                maxOther = Math.max(maxOther, [...seen.values()].reduce((a, b) => a + b, 0));
                for (const [op, n] of seen) { const o = other.get(op) ?? { total: 0, max: 0 }; other.set(op, { total: o.total + n, max: Math.max(o.max, n) }); }
            };
            note();
            for (let guard = 0; guard < full.length + 100; guard++) {
                const p = pos()!;
                // The path crosses itself on a walk out and back, so the search goes only a short way on.
                let bd = 1e9;
                for (let i = at, last = Math.min(full.length, at + 30); i < last; i++) {
                    const d = Math.max(Math.abs(full[i]!.x - p.worldX), Math.abs(full[i]!.z - p.worldZ));
                    if (d < bd) { bd = d; at = i; }
                }
                const left = full.length - 1 - at, t = s.tick();
                if (left <= 2) break;
                const step = Math.max(Math.abs(p.worldX - prev.worldX), Math.abs(p.worldZ - prev.worldZ));
                if (guard && step === 0) lost++;
                if (guard && step < 2) slow++;
                prev = p;
                if (t >= next) {
                    let to = at + 1;
                    const far = Math.min(full.length - 1, at + (mode === 'alch2' ? PAIR_LOOK : FAR_LOOK));
                    while (to < far && inScene(full[to + 1]!)) to++;
                    if (p.delayed) held++;
                    await s.sdk.sendWalk(full[to]!.x, full[to]!.z, true);
                    clicks++;
                    // Two tiles a tick: the path of this click must outlast its casts, and the walk must outlast the last hold.
                    const pair = mode === 'alch2' && to - at >= PAIR_REACH && left > 2 * (2 * CAST_TICKS + 1) + 2;
                    const one = mode !== 'flat' && left > 2 * (CAST_TICKS + 1) + 2;
                    castAt = pair ? [t + 1, t + 1 + CAST_TICKS] : one ? [t + 1] : [];
                    if (pair) pairs++;
                    next = t + (castAt.length ? 1 + castAt.length * CAST_TICKS : CAST_TICKS);
                } else if (castAt[0] !== undefined && t >= castAt[0]) {
                    castAt.shift();
                    const plate = inv().find(i => i.id === PLATE_NOTE);
                    if (!plate) throw Error('no noted plate left to cast on');
                    if (p.delayed) held++;
                    await s.sdk.sendSpellOnItem(plate.slot, Spells.HIGH_ALCHEMY);
                    casts++;
                }
                if (s.tick() !== t) splits++;
                await waitTicks(s, 1);
                note();
            }
            const arrived = s.tick() - t0, free = !pos()?.delayed;
            tap?.restore();
            await waitTicks(s, 1);
            const landed = natures - count(NATURE);
            console.log(`WALK_ALCH ${mode} arrived=${arrived} path=${full.length} clicks=${clicks} casts=${casts} landed=${landed} pairs=${pairs} held=${held} lost=${lost} slow=${slow} splits=${splits} maxUser=${tap ? maxUser : 'unknown'} maxOther=${maxOther} other=${JSON.stringify(Object.fromEntries(other))} free=${free}`);
            if (held || splits || !tap || maxUser > 5 || maxOther > 20 || !free || landed !== casts || (mode !== 'flat' && !casts)) {
                throw Error('a click or a cast was refused, or a tick went over a packet cap');
            }
        } else for (let guard = 0; guard < 2000; guard++) {
            const p = pos()!;
            if (Math.max(Math.abs(p.worldX - goal.x), Math.abs(p.worldZ - goal.z)) <= 2) break;
            // Index of the path tile nearest the bot, then click LOOKAHEAD tiles past it.
            let best = 0, bd = 1e9;
            for (let i = 0; i < full.length; i++) { const d = Math.max(Math.abs(full[i]!.x - p.worldX), Math.abs(full[i]!.z - p.worldZ)); if (d < bd) { bd = d; best = i; } }
            const tgt = full[Math.min(full.length - 1, best + LOOKAHEAD)]!;
            await s.sdk.sendWalk(tgt.x, tgt.z, true);
            // Re-click when about half the lookahead is used (running moves 2 tiles per tick).
            await waitTicks(s, Math.max(1, Math.floor(LOOKAHEAD / 4)));
        }
    }
    off();
    const p = pos();
    const ticks = s.tick() - t0;
    console.log(`WALK ${mode} ${ticks} ${tiles} ${stops} energy=${e0}->${p?.runEnergy}`);
    await finish([s], !!p && Math.max(Math.abs(p.worldX - END[0]), Math.abs(p.worldZ - END[1])) <= 4, `${mode} ticks=${ticks} tiles=${tiles} stops=${stops} at=${p?.worldX},${p?.worldZ}`);
} catch (e) { await finish([s], false, String(e)); }
