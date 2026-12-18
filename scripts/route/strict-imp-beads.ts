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
import { countById } from '../../packages/core/src/inventory-count';
import type { Session } from '../../packages/core/src/inprocess';
import { canFitGroundItem, canSessionLootGroundItem } from '../../packages/core/src/loot';
import { lootItemKey, selectCombatLootCandidate } from '../../packages/workers/src/combat/melee-gather';
import { RESPAWN_MARGIN_TICKS, offlineRerunsLeft, offlineRespawnAsk } from '../../packages/core/src/wait-offline';
import { logoutQuiet } from '../../packages/core/src/logout';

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

// Imps respawn 100 ticks after they die (_unpack/225/all.npc [imp] respawnrate).
export const IMP_RESPAWN_TICKS = 100;
// A rerun logs in at the camp: the relog price (relog-cost.ts, 9 ticks) and the script start before the first attack.
export const IMP_RERUN_COST_TICKS = 15;
// Walks since the last kill that showed no free imp before the hunt counts the camp as empty.
export const IMP_EMPTY_WALKS = 2;
// Imps of the camp that can still live out of sight when the hunt counts the camp as empty. An imp teleports up to 20
// tiles from where it stands (imp.rs2 npc_imp_teleport), so the last few drift away from the spawns, and each one costs
// a long walk; a respawn puts it back on its spawn. Probes of knight-coins from run 50062386793 (seeds 7-9): 4 gave
// 21.2-22.8 charged ticks a kill against 24.1-25.0 with no logged-out wait; 0-3 gave 21.3-25.4.
export const IMP_OFFLINE_ALIVE = Number(process.env.STRICT_IMP_OFFLINE_ALIVE ?? 4);

/**
 * The logged-out wait for the camp's imps, or null to hunt on logged in. Called with no free imp in sight. The camp is
 * empty when at most `alive` spawns (default IMP_OFFLINE_ALIVE) have no kill that is not back yet, or when
 * IMP_EMPTY_WALKS walks since the last kill found no free imp. The hunt leaves only when the first imp is due back
 * later than a rerun costs, and then waits for the last one: logged-out ticks are free, and each rerun of the runner's
 * few then finds a full camp. While the combat logout lock holds (`locked`, logout.ts LOGOUT_QUIET_TICKS after an imp's
 * hit), a logout would stand idle, so the hunt goes on.
 */
export function impOfflineAsk(o: { tick: number; deaths: readonly number[]; spawns: number; emptyWalks: number; rerunsLeft: number; alive?: number; locked?: boolean }): string | null {
    if (o.rerunsLeft <= 0 || o.locked) return null;
    const pending = o.deaths.filter(d => o.tick - d < IMP_RESPAWN_TICKS);
    if (!pending.length || (pending.length < o.spawns - (o.alive ?? IMP_OFFLINE_ALIVE) && o.emptyWalks < IMP_EMPTY_WALKS)) return null;
    const back = (d: number) => d + IMP_RESPAWN_TICKS + RESPAWN_MARGIN_TICKS - o.tick;
    if (!offlineRespawnAsk({ waitTicks: back(Math.min(...pending)), rerunCostTicks: IMP_RERUN_COST_TICKS })) return null;
    return offlineRespawnAsk({ waitTicks: back(Math.max(...pending)), rerunCostTicks: IMP_RERUN_COST_TICKS });
}

// Use the combat logout window to reach the next step's bank or the boats to Wizards' Tower.
export function impExit(camp: { x: number; z: number }, target: number, coins: number, destination?: string) {
    if (target !== 99 || camp.x !== 2625 || camp.z !== 3217) return;
    return destination !== 'bank' && coins >= 60 ? { x: 2679, z: 3275, level: 0 } : { x: 2655, z: 3283, level: 0 };
}

export function nextBead(s: Session, needed: readonly number[], skipped: ReadonlyMap<string, number>) {
    if (!needed.length) return;
    const st = s.sdk.getState();
    return selectCombatLootCandidate(st?.groundItems, /bead/i, skipped, s.tick(), false, {
        includeGlobalLoot: false,
        canLoot: item => needed.includes(item.id) && item.distance <= 12
            && canFitGroundItem(st, item, false) && canSessionLootGroundItem(s, item),
    });
}

// Let the normal session guard check the exact tile again on dispatch. A failed
// pickup must not monopolize the loop while other imps or colours are in reach.
export async function takeBead(s: Session, bead: NonNullable<ReturnType<typeof nextBead>>, skipped: Map<string, number>, deadline: number) {
    const key = lootItemKey(bead);
    const held = () => countById(s.sdk.getInventory(), bead.id) > 0;
    if (held() || s.tick() >= deadline) return;
    await s.direct({ type: 'pickupItem', itemId: bead.id, x: bead.x, z: bead.z, reason: 'SDK' });
    const budget = Math.min(deadline - s.tick(), Math.ceil(bead.distance) + 3);
    if (budget > 0) {
        await waitUntil(s, st => held() || !st.groundItems?.some((g: typeof bead) => lootItemKey(g) === key), { timeoutTicks: budget });
    }
    if (!held()) skipped.set(key, s.tick() + 12);
}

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
        const held = (id: number) => countById((s.sdk.getInventory() ?? []), id);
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
        // Order every camp spawn in nearest-neighbor tour order so loop mode sweeps the full cluster without skipping outer spawns.
        const orderSpawns = (pts: typeof campSpawns) => {
            const rem = [...pts].sort((a, b) => (campAt ? fromCampAt(a) - fromCampAt(b) : dist(a) - dist(b)));
            const out: typeof campSpawns = [];
            let cur = rem.shift();
            while (cur) {
                out.push(cur);
                if (!rem.length) break;
                rem.sort((a, b) => Math.max(Math.abs(a.x - cur!.x), Math.abs(a.z - cur!.z)) - Math.max(Math.abs(b.x - cur!.x), Math.abs(b.z - cur!.z)));
                cur = rem.shift();
            }
            return out;
        };
        const pool = campSpawns.length >= LOOP_SIZE ? orderSpawns(campSpawns) : [...mainland].sort((a, b) => (campAt ? fromCampAt(a) - fromCampAt(b) : dist(a) - dist(b))).slice(0, LOOP_SIZE);
        const loop = MODE === 'camp' ? [camp] : pool;
        console.log(`STRICT_IMP_LOOP ${JSON.stringify({ mode: MODE, stops: loop.map(t => [t.x, t.z]), campSpawns: campSpawns.map(t => [t.x, t.z]) })}`);
        const hp = () => s.sdk.getSkill('Hitpoints');
        let kills = 0, fights = 0, walks = 0, stop = 0, justKilled = false, emptyWalks = 0;
        // The kill ticks of this run and the runner's reruns left, for a logged-out respawn wait (impOfflineAsk).
        const deaths: number[] = [];
        const rerunsLeft = offlineRerunsLeft();
        let offline: string | null = null;
        const skipNpc = new Map<number, number>();
        const skipGround = new Map<string, number>();
        const lyingBead = () => nextBead(s, need(), skipGround);
        const freeImp = () => (st()?.nearbyNpcs ?? [])
            .filter((n: any) => n.id === IMP && !n.inCombat && n.reachable !== false && n.distance <= SEE && (skipNpc.get(n.index) ?? 0) <= s.tick())
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        const attackLeft = () => (s.sdk.getSkill('Attack')?.baseLevel ?? ATTACK_TARGET) < ATTACK_TARGET;
        let aggressive = false;
        const ensureStrengthStyle = async () => {
            if (aggressive || attackLeft() || !worn().includes(1277)) return;
            aggressive = true;
            await s.sdk.sendSetCombatStyle(1);
        };
        await ensureStrengthStyle();
        while ((need().length || attackLeft()) && s.tick() - t0 < cap) {
            await ensureStrengthStyle();
            const bead = lyingBead();
            if (bead) {
                justKilled = false;
                await takeBead(s, bead, skipGround, t0 + cap);
                continue;
            }
            const h = hp();
            if (h && h.level <= Math.max(3, Math.floor(h.baseLevel / 3))) {
                const food = (s.sdk.getInventory() ?? []).find((i: any) => FOOD.includes(i.id));
                if (food) { await s.bot.eatFood(food); await waitTicks(s, 2); continue; }
            }
            const imp = freeImp();
            if (!imp) {
                if (justKilled) {
                    justKilled = false;
                    await waitTicks(s, 1);
                    continue;
                }
                const me = st()?.player;
                const locked = !logoutQuiet(st()?.tick ?? s.tick(), me?.combat?.lastDamageTick ?? -1, !!me?.combat?.inCombat);
                offline = impOfflineAsk({ tick: s.tick(), deaths, spawns: pool.length, emptyWalks, rerunsLeft, locked });
                if (offline) {
                    console.log(`STRICT_IMP_OFFLINE ${JSON.stringify({ tick: s.tick() - t0, kills, pending: deaths.filter(d => s.tick() - d < IMP_RESPAWN_TICKS).length, spawns: pool.length, alive: IMP_OFFLINE_ALIVE, emptyWalks, rerunsLeft, ask: offline })}`);
                    break;
                }
                // No free imp in sight. At the camp, wait for a respawn near its centre; on a loop, go to the next spawn.
                if (MODE === 'camp' && Math.max(Math.abs(here().x - camp.x), Math.abs(here().z - camp.z)) <= CAMP_RADIUS / 2) {
                    await waitUntil(s, () => !!freeImp() || !!lyingBead(), { timeoutTicks: 15 });
                    continue;
                }
                let to = loop[stop++ % loop.length]!;
                for (let tries = 0; tries < loop.length && Math.max(Math.abs(here().x - to.x), Math.abs(here().z - to.z)) <= 4; tries++) {
                    to = loop[stop++ % loop.length]!;
                }
                const ac = new AbortController();
                const nearCamp = () => Math.max(Math.abs(here().x - camp.x), Math.abs(here().z - camp.z)) <= 35;
                const off = s.onTick(() => {
                    if (lyingBead() || (nearCamp() && freeImp())) ac.abort('target');
                });
                const startTick = s.tick();
                let r: { ok: boolean; detail?: string; reason?: string };
                try {
                    r = await goTo(s, world, to, accountOf(s), { legTimeoutTicks: 100, signal: ac.signal });
                } finally {
                    off();
                }
                walks++;
                emptyWalks++;
                if (!r.ok && !ac.signal.aborted) console.log(`STRICT_IMP_WALK ${JSON.stringify({ to: [to.x, to.z], detail: r.detail ?? r.reason })}`);
                if (s.tick() === startTick && !freeImp() && !lyingBead()) await waitTicks(s, 1);
                continue;
            }
            justKilled = false;
            const r: any = await s.bot.attack(imp);
            if (!r?.success) {
                skipNpc.set(imp.index, s.tick() + 12);
                if (r?.reason !== 'cant_reach') await waitTicks(s, 1);
                continue;
            }
            fights++;
            const gone = () => !(st()?.nearbyNpcs ?? []).some((n: any) => n.index === imp.index);
            let brokenIdle = 0;
            for (let ft = 0; ft < 45; ft++) {
                await waitTicks(s, 1);
                const cur = (st()?.nearbyNpcs ?? []).find((n: any) => n.index === imp.index);
                if (!cur) {
                    kills++;
                    deaths.push(s.tick());
                    emptyWalks = 0;
                    justKilled = true;
                    break;
                }
                if (ft >= 2 && (cur.reachable === false || (!cur.inCombat && st()?.player?.targetIndex !== imp.index && cur.distance > 2))) {
                    if (++brokenIdle >= 2) break;
                } else {
                    brokenIdle = 0;
                }
            }
        }
        const have = BEADS.map(held);
        const skills = COMBAT.map((k, i) => `${k}=${s.sdk.getSkill(k)?.baseLevel ?? '?'}(+${Math.round((s.sdk.getSkill(k)?.experience ?? 0) - xp0[i]!)}xp)`).join(',');
        // A cap that ends the kills short of STRICT_IMP_ATTACK fails the step, so the runner stops before the hand-in.
        const ok = have.every(n => n >= 1) && !attackLeft();
        const exit = campAt && impExit(campAt, ATTACK_TARGET, held(995), process.env.STRICT_IMP_EXIT);
        if (ok && exit && t0 + cap - s.tick() >= 100) {
            const leg = await goTo(s, world, exit, accountOf(s), { legTimeoutTicks: 100 });
            if (!leg.ok) console.log(`STRICT_IMP_EXIT ${leg.detail ?? leg.reason}`);
        }
        await finish([s], ok, `strict-imp-beads ticks=${s.tick() - t0} beads=${have.join('/')} kills=${kills} fights=${fights} walks=${walks} ${skills}${!ok && offline ? ` ${offline}` : ''}`);
    } catch (e) { await finish([s], false, `strict-imp-beads ${String(e)}`); }
}
