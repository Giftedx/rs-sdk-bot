// Cakes for a strict account's quest fight (planner row dragon-slayer setup). No shop counts for a strict account and
// Elvarg's breath gets past the anti-dragon shield (elvarg.rs2 elvarg_max_hit: 10 with the shield): hosted run
// 47518800157 lost seeds 7 and 8 at Elvarg with no food ("WARN retreat: hp 24 of 99, no food"). The account steals at
// the Ardougne baker's stalls (Thieving 5; cake 13 in 20, bread 5, chocolate slice 2; scripts/trooper-food.ts
// stealStallFood) until the pack holds N cakes. The stalls refuse a steal while a guard or the Baker watches, so a round can
// wait: seed 8 of hosted run 47520888549 stole 7 in 600 ticks (6 refused). A cake heals 4 a bite, three bites (MEAL_HEAL 12 in sweep-plan.ts).
// The quest sweep then packs them as the fight's meals (QUEST_FIGHT_DAMAGE).
// Usage: bun scripts/route/stall-cakes.ts <account> [cakes=6]   Env: CAP (default 1200 ticks).
import { openBot, settle } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks } from '../../packages/core/src/ticks';
import { TROOPER_FOODS } from '../../packages/workers/src/combat/melee-gather';
import { STALL_SPOT, stealStallFood } from '../trooper-food';
import { walk } from './smith-unlock';

export const CAKE = 1891;
const CAKES = [1891, 1893, 1895];
const STALL_EXTRAS = new Set([2309, 1901]);
const cakes = (s: Session) => s.sdk.getInventory().filter(i => CAKES.includes(i.id)).reduce((n, i) => n + i.count, 0);
const foods = (s: Session, ids: readonly number[]) => s.sdk.getInventory().filter(i => ids.includes(i.id)).reduce((n, i) => n + i.count, 0);

async function dropStallExtras(s: Session, deadline: number): Promise<void> {
    for (const item of [...s.sdk.getInventory()]) {
        if (!STALL_EXTRAS.has(item.id) || s.tick() >= deadline) continue;
        await s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' });
        await waitTicks(s, 1);
    }
}

export async function stallCakes(s: Session, want = 6, cap = 1200) {
    const start = s.tick();
    const deadline = start + cap;
    if (cakes(s) >= want) return { cakes: cakes(s), stolen: 0, refused: 0, ticks: 0 };
    const stall = { ...STALL_SPOT, level: 0 };
    const go = async (x: number, z: number) => { await walk(s, { x, z, level: 0 }, "baker's stalls"); return true; };
    await go(stall.x, stall.z);
    let stolen = 0, refused = 0;
    // stealStallFood counts every trooper food; each round asks for the cakes still short on top of what the pack holds.
    for (let round = 0; round < 8 && cakes(s) < want && s.tick() < deadline; round++) {
        await dropStallExtras(s, deadline);
        if (s.sdk.getInventory().length >= 28) break;
        const r = await stealStallFood(s, { walk: go, fill: foods(s, TROOPER_FOODS) + want - cakes(s), cap: deadline - s.tick() });
        stolen += r.stolen;
        refused += r.refused;
        await dropStallExtras(s, deadline);
        if (r.stolen === 0) break;
    }
    if (cakes(s) < want) throw Error(`${cakes(s)} cakes of ${want} (stolen ${stolen}, refused ${refused})`);
    return { cakes: cakes(s), stolen, refused, ticks: s.tick() - start };
}

if (import.meta.main) {
    const [name, count = '6'] = process.argv.slice(2);
    if (!name) {
        console.error('RESULT fail stall-cakes usage: stall-cakes <account> [cakes]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const receipt = await stallCakes(s, Number(count), Number(process.env.CAP ?? 1200));
        const ok = await settle([s], true, `stall-cakes ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} stall-cakes ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail stall-cakes ${String(err)}`);
        process.exitCode = 1;
    }
}
