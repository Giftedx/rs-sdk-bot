// Bench worker: the strict Ironman's one lockpick for the Yanille chaos druids' door (locked_door.dbrow
// locked_door_loc_2559 needs a lockpick, not used up). A lockpick is 5 of 128 loot rolls of a rogue pickpocket
// (pickpocket.dbrow pickpocket_rogue); the nearest rogues stand in the Wilderness at 3076,3916 and 3079,3909 (npc 187).
// From the Edgeville bank: walk north, pickpocket rogues until the pack holds a lockpick, walk back to the bank.
// Usage: bun scripts/measure/lockpick-trip.ts <bot> [CAP=<pickpocket ticks>]
import { finish, openBot } from '../../packages/core/src/bot';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { pickpocketProfiles, runPickpockets } from '../../packages/workers/src/gather/thieving';

const LOCKPICK = 1523;
const BANK = { x: 3094, z: 3491 };
const ROGUES = { x: 3078, z: 3912 };
// Waypoints a walk click can reach in one plan: north from the Edgeville ditch through the Wilderness.
const NORTH = [{ x: 3090, z: 3525 }, { x: 3085, z: 3620 }, { x: 3080, z: 3720 }, { x: 3078, z: 3820 }, ROGUES];

const [bot] = process.argv.slice(2);
const CAP = Number(process.env.CAP ?? 1500);
const s = await openBot(bot!).catch(e => finish([], false, `login: ${String(e)}`));
try {
    const pos = () => s.sdk.getState()?.player;
    const has = () => s.sdk.getInventory().some(i => i.id === LOCKPICK);
    const walker = await sessionWalker(s as any);
    const walk = async (label: string, pts: { x: number; z: number }[]) => {
        for (const p of pts) {
            const r = await walkPath(walker, [{ x: p.x, z: p.z, tol: 3 }], { maxTicks: 160 });
            const at = pos();
            if (!r.ok && !(at && Math.max(Math.abs(at.worldX - p.x), Math.abs(at.worldZ - p.z)) <= 4)) {
                throw Error(`${label}: walk to ${p.x},${p.z} failed at ${at?.worldX},${at?.worldZ}: ${r.detail ?? ''}`);
            }
        }
    };
    const start = s.tick();
    await walk('out', NORTH);
    const outTicks = s.tick() - start;
    console.log(`PHASE out ticks=${outTicks} at=${pos()?.worldX},${pos()?.worldZ}`);

    const t1 = s.tick();
    const rogue = pickpocketProfiles().find(p => p.name === 'rogue');
    if (!rogue) throw Error('no rogue pickpocket profile');
    const r = await runPickpockets(s, rogue, {
        successes: 200, attempts: 600, cap: CAP, maxNoProgress: 20, hpFloor: 20, eatAt: 40, food: 0, foodReserve: 0,
        xpRate: 25, members: true, stop: has,
    });
    const pickTicks = s.tick() - t1;
    console.log(`PHASE pick ticks=${pickTicks} successes=${r.successes} failures=${r.failures} attempts=${r.attempts} lockpick=${has()} hp=${r.hp}`);
    if (!has()) throw Error(`no lockpick after ${r.attempts} attempts: ${r.failure ?? r.stop ?? ''}`);

    const t2 = s.tick();
    await walk('back', [...NORTH].reverse().slice(1).concat([BANK]));
    const backTicks = s.tick() - t2;
    const total = s.tick() - start;
    console.log(`PHASE back ticks=${backTicks}`);
    await finish([s], true, `lockpick=1 ticks=${total} outTicks=${outTicks} pickTicks=${pickTicks} backTicks=${backTicks} successes=${r.successes} failures=${r.failures} attempts=${r.attempts}`);
} catch (e) {
    await finish([s], false, `error ${(e as Error).message}`);
}
