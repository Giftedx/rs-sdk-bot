// Bench worker: one full goutweed trip for strict Herblore after Eadgar's Ruse. The storeroom crate gives one
// goutweed a take (quest_eadgar.rs2 oploc1,eadgar_crate_goutweed); the sleeping guard then knocks the player out and
// puts him at 2865,10088 (queue troll_guard_knockout, troll_guard_teleport), so each take is a walk back to the crate.
// Sanfew swaps every goutweed in the pack for one ~randomherb each (sanfew.rs2 sanfew_goutweed_exchange).
// Phases: crate (fill the pack), Falador teleport and Sanfew, Falador west bank (bank herbs, eat, refill sharks),
// Trollheim teleport and the walk back to the crate through the stronghold door, level 2, level 1 and the kitchen stairs.
// Start staged in the storeroom (preset goutweed_store: %eadgar_quest 110, runes for one Falador and one Trollheim
// teleport, sharks). Usage: bun scripts/measure/goutweed-trip.ts <bot> [goutweed=fill] [CAP=<ticks>] [FOOD=3]
import { openQuest } from '../generated/quest-lib';
import { expandPath, sessionWalker, walkPath } from '../../packages/core/src/walk';
import { depositPack } from '../../packages/core/src/deposit';

const GOUTWEED = 3261;
const SHARK = 385;
const UNID_HERBS = new Set([199, 201, 203, 205, 207, 209, 211, 213, 215, 2485, 217, 219]);
const CRATE = { id: 3822, x: 2856, z: 10074 };              // level 0; the guard stands on 2857,10075
const CRATE_TILE = { x: CRATE.x, z: CRATE.z + 1 };
const KNOCKOUT = { x: 2865, z: 10088 };                     // troll_guard_teleport 0_44_157_49_40
const SGUARDS = new Set([1142, 1143, 1144, 1145, 1146, 1147, 1148, 1149]); // troll_sguard1-8 (npc.pack)
const STORE_DOOR = { id: 3810, x: 2869, z: 10085 };         // level 0, south wall
const SANFEW = { x: 2897, z: 3426 };                         // level 1
const SANFEW_STAIRS = { id: 1738, x: 2898, z: 3428 };        // level 0
const BANK = { x: 2946, z: 3368 };                           // Falador west bank
const SH_DOOR = { id: 3771, x: 2839, z: 3689 };             // -> 2837,10090 level 2
const L2_STAIRS_N = { id: 3789, x: 2843, z: 10108 };        // level 2 -> 2841,10108 level 1
const L1_KITCHEN_DOWN = { id: 3789, x: 2852, z: 10061 };    // level 1 -> 2852,10064 level 0 (storeroom side)

const want = Number(process.argv[3] ?? process.env.GOUTWEED ?? 28);
const FOOD = Number(process.env.FOOD ?? 3);
const q = await openQuest({ cap: Number(process.env.CAP ?? 3000), eatAt: 30, food: [SHARK], burst: true });
try {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const free = () => 28 - (q.inv()?.length ?? 0);
    const herbs = () => (q.inv() ?? []).filter((i: any) => UNID_HERBS.has(i.id)).length;
    const at = (p: { x: number; z: number }) => x() === p.x && z() === p.z;
    // Within 3 tiles of the crates, north of their wall (the sleeping guard on 2857,10075 blocks his tile).
    const nearCrate = () => lv() === 0 && z() >= CRATE_TILE.z && Math.max(Math.abs(x() - CRATE_TILE.x), z() - CRATE_TILE.z) <= 3;
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? l;
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
    const op = async (label: string, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 15, tries = 5) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.opLoc(loc(l), 1); }, done, ticks, tries);
    };
    const hp0 = q.hp();
    const t0 = q.T();

    // 1. Crate: one take, a knock-out to 2865,10088, the walk back (about 13 tiles).
    // A patrolling guard (troll_sguard1-8, ai_timer _troll_sguard every tick) knocks out a player on its tile or 1-2
    // tiles ahead in its heading (coord_direction gives one of 4 directions). The walk back re-plans every tick with
    // each guard's tile and the 2 tiles ahead of it closed. With no open path it stands; after 4 such ticks it walks
    // the plain path once.
    const heading = new Map<number, { x: number; z: number; dx: number; dz: number }>();
    const offGuards = q.s.onTick(() => {
        for (const n of (q.st()?.nearbyNpcs ?? []) as any[]) {
            if (!SGUARDS.has(n.id)) continue;
            const nx = n.tileX ?? n.x, nz = n.tileZ ?? n.z;
            const h = heading.get(n.index);
            const mx = h ? nx - h.x : 0, mz = h ? nz - h.z : 0;
            const ew = Math.abs(mx) >= Math.abs(mz);
            heading.set(n.index, mx || mz ? { x: nx, z: nz, dx: ew ? Math.sign(mx) : 0, dz: ew ? 0 : Math.sign(mz) } : { x: nx, z: nz, dx: h?.dx ?? 0, dz: h?.dz ?? 0 });
        }
    });
    const danger = () => {
        const out: { x: number; z: number }[] = [];
        for (const h of heading.values()) {
            out.push({ x: h.x, z: h.z });
            for (let k = 1; k <= 2; k++) out.push({ x: h.x + h.dx * k, z: h.z + h.dz * k });
        }
        return out;
    };
    const walker = await sessionWalker(q.s as any);
    try {
        const plain = expandPath(KNOCKOUT, walker.plan(0, KNOCKOUT, CRATE_TILE, []));
        console.log(`CRATE_PATH tiles=${plain.length} ${plain.map(t => `${t.x},${t.z}`).join(' ')}`);
    } catch (e) { console.log(`CRATE_PATH none ${String(e)}`); }
    let waits = 0;
    const toCrate = async (maxTicks = 60) => {
        const end = q.T() + maxTicks;
        let clicked = '';
        let blocked = 0;
        while (!nearCrate() && q.T() < end) {
            await q.guard('crate walk');
            if (q.dialogOpen()) await closeDlg();
            const p = { x: x(), z: z() };
            const avoid = blocked >= 4 ? [] : danger().filter(t => !(t.x === p.x && t.z === p.z) && !(t.x === CRATE_TILE.x && t.z === CRATE_TILE.z));
            let corners: { x: number; z: number }[] = [];
            try { corners = walker.plan(0, p, CRATE_TILE, avoid); } catch { corners = []; }
            if (!corners.length) {
                if (clicked !== `${p.x},${p.z}`) { await walker.walk(p.x, p.z); clicked = `${p.x},${p.z}`; }
                waits++;
                blocked++;
                await q.waitTicks(1);
                continue;
            }
            blocked = 0;
            // walkPath opens the shut doors on the way (troll_stronghold_interior_door at 2861,10092, maps/m44_157.jm2).
            const tiles = expandPath(p, corners);
            const target = tiles[Math.min(tiles.length - 1, 3)]!;
            clicked = '';
            await walkPath(walker, [{ x: target.x, z: target.z, tol: 0 }], { maxTicks: 5 }).catch(() => undefined);
        }
        return nearCrate();
    };
    // The nearer of the two crates (2856,10074 and 2857,10074); the engine walks the last tiles of the op itself.
    const crateLoc = () => q.findLoc((l: any) => l.id === CRATE.id && l.z === CRATE.z && Math.abs(l.x - CRATE.x) <= 1) ?? CRATE;
    let knockouts = 0, misses = 0;
    while (q.cnt(GOUTWEED) < want && free() > 0 && misses < 12) {
        await q.guard('crate');
        await closeDlg();
        if (lv() !== 0 || z() < 10000) await q.fail(`left the storeroom at ${x()},${z()},${lv()}`);
        if (!nearCrate() && !(await toCrate())) {
            misses++;
            console.log(`WARN crate walk ${x()},${z()} t=${q.T() - t0}`);
            continue;
        }
        const before = q.cnt(GOUTWEED);
        await q.opLoc(crateLoc(), 1);
        if (!(await q.waitUntil(() => q.cnt(GOUTWEED) > before, 8))) { misses++; console.log(`WARN crate op ${x()},${z()} t=${q.T() - t0}`); continue; }
        // The take opens a dialog. take, knock-out and teleport are normal queues, which wait while it is open, so it is
        // shut at once: the guard's club lands 2 ticks after the take and the teleport 1 tick later.
        await closeDlg();
        if (await q.waitUntil(() => at(KNOCKOUT), 8)) knockouts++;
    }
    const goutweed = q.cnt(GOUTWEED);
    const crateTicks = q.T() - t0;
    console.log(`PHASE crate goutweed=${goutweed} knockouts=${knockouts} misses=${misses} waits=${waits} ticks=${crateTicks} hp=${q.hp()}`);
    if (goutweed < 1) await q.fail('no goutweed');

    // 2. Falador teleport, Sanfew upstairs: every goutweed becomes one unidentified herb.
    const t1 = q.T();
    await closeDlg();
    await q.waitTicks(1);
    await q.teleport('falador teleport', 'magic:falador_teleport', 2965, 3378);
    await q.walk('to sanfew stairs', [{ x: SANFEW_STAIRS.x + 1, z: SANFEW_STAIRS.z + 1, tol: 1 }]);
    await q.climb('sanfew up', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-up|^climb$/i, () => lv() === 1);
    await q.talk('sanfew swap', /^sanfew$/i, [/more goutweed for you/i], () => q.cnt(GOUTWEED) === 0, SANFEW, 60);
    await closeDlg();
    const got = herbs();
    const sanfewTicks = q.T() - t1;
    console.log(`PHASE sanfew herbs=${got} ticks=${sanfewTicks}`);

    // 3. Down, Falador west bank: herbs in, eat to 90, sharks back to FOOD.
    const t2 = q.T();
    await q.climb('sanfew down', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-down|^climb$/i, () => lv() === 0);
    await q.walk('to bank', [{ x: BANK.x, z: BANK.z, tol: 2 }]);
    await q.step('open bank', () => q.s.bot.openBank(), () => q.s.sdk.isBankOpen(), 15, 3);
    await depositPack(q.s, i => i.id !== GOUTWEED && !UNID_HERBS.has(i.id));
    let eats = 0;
    while ((q.hp() ?? 99) < 90 && eats < 8) {
        if (q.cnt(SHARK) < 1) {
            const row = q.s.sdk.getBankItems().find((b: any) => b.id === SHARK);
            if (!row) break;
            await q.s.bot.withdrawItem(row.slot, 1);
            await q.waitUntil(() => q.cnt(SHARK) > 0, 5);
        }
        await q.s.bot.closeBank();
        const h = q.hp();
        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(SHARK)!, optionIndex: 1, reason: 'SDK' });
        await q.waitUntil(() => q.hp() !== h, 4);
        await q.waitTicks(2);
        eats++;
        if ((q.hp() ?? 99) < 90) await q.step('reopen bank', () => q.s.bot.openBank(), () => q.s.sdk.isBankOpen(), 15, 3);
    }
    if (!q.s.sdk.isBankOpen()) await q.step('reopen bank', () => q.s.bot.openBank(), () => q.s.sdk.isBankOpen(), 15, 3);
    const short = FOOD - q.cnt(SHARK);
    const row = q.s.sdk.getBankItems().find((b: any) => b.id === SHARK);
    if (short > 0 && row) {
        await q.s.bot.withdrawItem(row.slot, short);
        await q.waitUntil(() => q.cnt(SHARK) >= FOOD, 5);
    }
    await q.s.bot.closeBank();
    const bankTicks = q.T() - t2;
    console.log(`PHASE bank eats=${eats} hp=${q.hp()} ticks=${bankTicks}`);

    // 4. Trollheim teleport, the stronghold door to level 2, level 1, the kitchen stairs, the storeroom door, the crate.
    const t3 = q.T();
    await q.teleport('trollheim teleport', 'magic:trollheim_teleport', 2890, 3679);
    await q.walk('to stronghold door', [{ x: SH_DOOR.x + 2, z: SH_DOOR.z, tol: 1 }]);
    await op('stronghold door', SH_DOOR, () => z() > 10000 && lv() === 2);
    await q.walk('to l2 stairs', [{ x: L2_STAIRS_N.x, z: L2_STAIRS_N.z - 1, tol: 1 }]);
    await op('l2 stairs', L2_STAIRS_N, () => lv() === 1);
    await q.walk('to kitchen stairs', [{ x: L1_KITCHEN_DOWN.x, z: L1_KITCHEN_DOWN.z - 1, tol: 1 }]);
    await op('kitchen stairs', L1_KITCHEN_DOWN, () => lv() === 0);
    await q.walk('to store door', [{ x: STORE_DOOR.x, z: STORE_DOOR.z - 1, tol: 0 }]);
    await op('store door', STORE_DOOR, () => z() >= STORE_DOOR.z);
    for (let i = 0; i < 4 && !nearCrate(); i++) {
        if (!(await toCrate())) await walkPath(walker, [{ x: CRATE_TILE.x, z: CRATE_TILE.z, tol: 0 }], { maxTicks: 30 }).catch(() => undefined);
    }
    offGuards();
    if (!nearCrate()) await q.fail(`return: not at the crate (${x()},${z()},${lv()})`);
    const returnTicks = q.T() - t3;
    const tripTicks = q.T() - t0;
    console.log(`PHASE return ticks=${returnTicks}`);
    await q.end(got > 0, `goutweed=${goutweed} herbs=${got} knockouts=${knockouts} crateTicks=${crateTicks} sanfewTicks=${sanfewTicks} bankTicks=${bankTicks} returnTicks=${returnTicks} tripTicks=${tripTicks} hp0=${hp0} eats=${eats}`);
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
