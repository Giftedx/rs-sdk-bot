// Walk benchmark: Lumbridge (3222,3218) to the Port Sarim seamen (3029,3217) on the danger-checked route.
// Usage: bun scripts/measure/walk-bench.ts <bot> <sdk|glide|flat|alch> [legs]
//   sdk:   bot.walkTo per waypoint (what thieving60.ts does): it waits to arrive at every path corner.
//   glide: one path for the whole route; each click goes to the path tile LOOKAHEAD steps ahead, and the next
//          click is sent before the bot gets there, so it never stands still between clicks.
//   flat:  the glide path with one click each 5 ticks, 20 tiles ahead.
//   alch:  the same clicks, and a High Level Alchemy on a noted stack in the tick of each click. The cast holds the
//          player for 5 ticks (alchemy.rs2 p_delay(3)), and the server refuses each click in that time. No cast starts
//          in the last 5 ticks of the walk, so the player arrives free.
// [legs] walks the route that many times, out and back (default 1). flat and alch also print WALK_ALCH: the casts that
// landed (runes used), the clicks sent while the server held the player, the ticks below running speed and the most
// user events of one tick (engine ClientGameProtCategory.USER_EVENT allows 5).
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
const CAST_TICKS = 5, FAR_LOOK = 20, NATURE = 561, PLATE_NOTE = 1116;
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
        if (mode === 'flat' || mode === 'alch') {
            const inv = () => s.sdk.getState()?.inventory ?? [];
            const count = (id: number) => inv().reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
            const natures = count(NATURE), tap = opcodeTap(s.client as never);
            let at = 0, clicks = 0, casts = 0, heldClicks = 0, slow = 0, splits = 0, maxUser = 0, prev = pos()!, next = s.tick();
            for (let guard = 0; guard < full.length + 100; guard++) {
                const p = pos()!;
                // The path crosses itself on a walk out and back, so the search goes only a short way on.
                let bd = 1e9;
                for (let i = at, last = Math.min(full.length, at + 30); i < last; i++) {
                    const d = Math.max(Math.abs(full[i]!.x - p.worldX), Math.abs(full[i]!.z - p.worldZ));
                    if (d < bd) { bd = d; at = i; }
                }
                const left = full.length - 1 - at;
                if (left <= 2) break;
                if (guard && Math.max(Math.abs(p.worldX - prev.worldX), Math.abs(p.worldZ - prev.worldZ)) < 2) slow++;
                prev = p;
                if (s.tick() >= next) {
                    const t = s.tick(), tgt = full[Math.min(full.length - 1, at + FAR_LOOK)]!;
                    if (p.delayed) heldClicks++;
                    await s.sdk.sendWalk(tgt.x, tgt.z, true);
                    clicks++;
                    const plate = inv().find(i => i.id === PLATE_NOTE);
                    if (mode === 'alch' && plate && left > 2 * CAST_TICKS + 2) {
                        await s.sdk.sendSpellOnItem(plate.slot, Spells.HIGH_ALCHEMY);
                        casts++;
                    }
                    if (s.tick() !== t) splits++;
                    next = t + CAST_TICKS;
                }
                const user = (tap?.take() ?? []).filter(op => op !== ClientProt.NO_TIMEOUT).length;
                maxUser = Math.max(maxUser, user);
                await waitTicks(s, 1);
            }
            const arrived = s.tick() - t0, free = !pos()?.delayed;
            tap?.restore();
            await waitTicks(s, 1);
            console.log(`WALK_ALCH ${mode} arrived=${arrived} path=${full.length} clicks=${clicks} heldClicks=${heldClicks} casts=${casts} landed=${natures - count(NATURE)} slow=${slow} splits=${splits} maxUser=${tap ? maxUser : 'unknown'} free=${free}`);
            if (heldClicks || splits || !tap || maxUser > 5 || !free || natures - count(NATURE) !== casts || (mode === 'alch' && !casts)) {
                throw Error('a click or a cast was lost, or a tick went over the packet cap');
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
