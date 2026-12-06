// Imp Catcher's four beads for a strict solo account: wield the starter bronze sword and wooden shield, then kill imps
// until the pack holds one red, yellow, black and white bead (1470, 1472, 1474, 1476). Each kill rolls one of 128 with
// five faces for each colour (drop tables imp.rs2), so the four take about 53 kills on average. Nothing is bought or
// traded; the kills train Attack, Strength, Defence and Hitpoints. The quest hand-in is the next chain step
// (aio-quester sweep imp).
// Imps (_unpack/225/all.npc [imp]): 8 hitpoints, attack bonus -42, wander range 25, respawn 100 ticks. The dense imp
// clusters are on Karamja (the boat fare) and west of Ardougne (the walk crosses White Wolf Mountain, which the route
// danger check refuses at combat 3), so the account stays on the mainland, outside the Wilderness and Al Kharid's toll
// gate, and kills every free imp it sees (STRICT_IMP_MODE below picks where).
// Usage: bun scripts/route/strict-imp-beads.ts <account>   Env: CAP (default 24000 ticks: hosted run 47182186000 took 9,368 and 13,156 ticks at seeds 9 and 8, and seed 7 held 2 beads at 16,042).
import { accountOf, finish, getWorld, openBot } from '../../packages/core/src/bot';
import { killSpawns, outsideWilderness } from '../../packages/core/src/gather';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';

const BEADS = [1470, 1472, 1474, 1476];
const IMP = 708;
// Bronze sword and wooden shield from the tutorial skip (strict-start.ts pack).
const WIELD = [1277, 1171];
const FOOD = [315, 2309];
const LOOP_SIZE = 4;
// STRICT_IMP_MODE=loop (default) walks the 4 spawns nearest the account (hosted run 47184380896: 9,522-21,658 ticks at
// Strength 1). camp waits at the densest mainland spawns within CAMP_REACH: three within 6 tiles south-west of Falador
// (3009-3015,3307-3314), the spot of the live Master Guide run (scripts/ironman-live-run sweep3-live.ts IMP_SPOTS).
const MODE = process.env.STRICT_IMP_MODE === 'camp' ? 'camp' : 'loop';
const CAMP_RADIUS = 15;
// The camp lies within this many tiles of the start: the imps west of Ardougne are 623 tiles away, past White Wolf Mountain.
const CAMP_REACH = 320;
// STRICT_IMP_CAMP=x,z: the camp is the mainland spawn nearest this tile, whatever the start (a route that reaches Imp
// Catcher from Ardougne is about 357 tiles from the Falador camp); in loop mode the loop is the spawns nearest it.
const CAMP_AT = /^(\d+),(\d+)$/.exec(process.env.STRICT_IMP_CAMP ?? '');
// East of x 3268 is Al Kharid (the gate costs 10 coins; a strict account starts with none).
const AL_KHARID_X = 3268;
const SEE = 20;
// STRICT_IMP_ATTACK=<level>: the kills go on past the fourth bead until Attack reaches the level, so the Attack board
// stamps its level-up here and not at a later fight.
const ATTACK_TARGET = Number(process.env.STRICT_IMP_ATTACK ?? 0);

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/strict-imp-beads.ts <account>'); process.exit(2); }
    const cap = Number(process.env.CAP ?? 24000);
    const s = await openBot(account);
    try {
        const t0 = s.tick();
        const COMBAT = ['Attack', 'Strength', 'Defence', 'Hitpoints'];
        const xp0 = COMBAT.map(k => s.sdk.getSkill(k)?.experience ?? 0);
        const st = () => s.sdk.getState() as any;
        const here = () => { const p = st()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? 0 }; };
        const held = (id: number) => (s.sdk.getInventory() ?? []).filter((i: any) => i.id === id).reduce((n: number, i: any) => n + i.count, 0);
        const need = () => BEADS.filter(id => held(id) < 1);
        const worn = () => s.sdk.getEquipment().map((i: any) => i.id);
        for (const id of WIELD) {
            const item = (s.sdk.getInventory() ?? []).find((i: any) => i.id === id);
            if (!item || worn().includes(id)) continue;
            await s.bot.equipItem(item);
            await waitUntil(s, () => worn().includes(id), { timeoutTicks: 5 });
        }
        const world = await getWorld();
        const at = here(), dist = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z));
        const mainland = outsideWilderness(killSpawns(BEADS[0]!)).filter(t => t.x < AL_KHARID_X && t.level === at.level);
        // The camp: the spawn with the most other spawns within CAMP_RADIUS, nearest first on a tie.
        const near = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= CAMP_RADIUS;
        const campAt = CAMP_AT ? { x: Number(CAMP_AT[1]), z: Number(CAMP_AT[2]) } : undefined;
        const fromCampAt = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - campAt!.x), Math.abs(t.z - campAt!.z));
        const camp = campAt ? [...mainland].sort((a, b) => fromCampAt(a) - fromCampAt(b))[0]! : mainland.filter(t => dist(t) <= CAMP_REACH).sort((a, b) => mainland.filter(t => near(t, b)).length - mainland.filter(t => near(t, a)).length || dist(a) - dist(b))[0]!;
        const campSpawns = mainland.filter(t => near(t, camp));
        // Loop mode walks the LOOP_SIZE spawns nearest STRICT_IMP_CAMP when it is given, else those nearest the start.
        const loop = MODE === 'camp' ? [camp] : [...mainland].sort((a, b) => (campAt ? fromCampAt(a) - fromCampAt(b) : dist(a) - dist(b))).slice(0, LOOP_SIZE);
        console.log(`STRICT_IMP_LOOP ${JSON.stringify({ mode: MODE, stops: loop.map(t => [t.x, t.z]), campSpawns: campSpawns.map(t => [t.x, t.z]) })}`);
        const hp = () => s.sdk.getSkill('Hitpoints');
        let kills = 0, fights = 0, walks = 0, stop = 0;
        const lyingBead = () => (st()?.groundItems ?? []).filter((i: any) => need().includes(i.id) && i.distance <= 12).sort((a: any, b: any) => a.distance - b.distance)[0];
        const freeImp = () => (st()?.nearbyNpcs ?? []).filter((n: any) => n.id === IMP && !n.inCombat && n.distance <= SEE).sort((a: any, b: any) => a.distance - b.distance)[0];
        const attackLeft = () => (s.sdk.getSkill('Attack')?.baseLevel ?? ATTACK_TARGET) < ATTACK_TARGET;
        while ((need().length || attackLeft()) && s.tick() - t0 < cap) {
            const bead = lyingBead();
            if (bead) {
                const was = need().length;
                await s.bot.pickupItem(bead);
                await waitUntil(s, () => need().length < was, { timeoutTicks: 15 });
                continue;
            }
            const h = hp();
            if (h && h.level <= Math.max(3, Math.floor(h.baseLevel / 3))) {
                const food = (s.sdk.getInventory() ?? []).find((i: any) => FOOD.includes(i.id));
                if (food) { await s.bot.eatFood(food); await waitTicks(s, 2); continue; }
            }
            const imp = freeImp();
            if (!imp) {
                // No free imp in sight. At the camp, wait for a respawn near its centre; on a loop, go to the next spawn.
                if (MODE === 'camp' && Math.max(Math.abs(here().x - camp.x), Math.abs(here().z - camp.z)) <= CAMP_RADIUS / 2) {
                    await waitUntil(s, () => !!freeImp() || !!lyingBead(), { timeoutTicks: 15 });
                    continue;
                }
                const to = loop[stop++ % loop.length]!;
                const r = await goTo(s, world, to, accountOf(s), { legTimeoutTicks: 100 });
                walks++;
                if (!r.ok) console.log(`STRICT_IMP_WALK ${JSON.stringify({ to: [to.x, to.z], detail: r.detail ?? r.reason })}`);
                if (!freeImp()) await waitUntil(s, () => !!freeImp(), { timeoutTicks: 10 });
                continue;
            }
            const r: any = await s.bot.attack(imp);
            if (!r?.success) { await waitTicks(s, 2); continue; }
            fights++;
            const gone = () => !(st()?.nearbyNpcs ?? []).some((n: any) => n.index === imp.index);
            await waitUntil(s, () => gone(), { timeoutTicks: 120 });
            if (gone()) kills++;
            // The drop lands as the imp dies.
            await waitUntil(s, () => !!lyingBead(), { timeoutTicks: 2 });
        }
        const have = BEADS.map(held);
        const skills = COMBAT.map((k, i) => `${k}=${s.sdk.getSkill(k)?.baseLevel ?? '?'}(+${Math.round((s.sdk.getSkill(k)?.experience ?? 0) - xp0[i]!)}xp)`).join(',');
        // A cap that ends the kills short of STRICT_IMP_ATTACK fails the step, so the runner stops before the hand-in.
        const ok = have.every(n => n >= 1) && !attackLeft();
        await finish([s], ok, `strict-imp-beads ticks=${s.tick() - t0} beads=${have.join('/')} kills=${kills} fights=${fights} walks=${walks} ${skills}`);
    } catch (e) { await finish([s], false, `strict-imp-beads ${String(e)}`); }
}
