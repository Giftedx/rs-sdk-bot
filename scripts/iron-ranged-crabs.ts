// Ranged to GOAL at the rock crabs east of Rellekka (packages/workers/src/combat/rock-crabs.ts), with the bow and the arrows that the account
// wears or holds, and with its food. It walks there first and picks its arrows up again.
// Usage: bun scripts/iron-ranged-crabs.ts <account> [GOAL=99] [TICKS=<most ticks at the crabs>] [DEFENCE=<level>] [DEFENCE_FROM=30] [KITE=1] [CAP=12000] [COWS=<level>] [CRABS=0]
// DEFENCE trains Defence to this level first, from Ranged DEFENCE_FROM on (CrabDefence). KITE steps back from the crabs between two shots. COWS shoots the cows of Ardougne to this Hitpoints
// level first, and CRABS=0 ends there: the wolf on the road to the crabs needs Hitpoints 43. Bench: extra:iron-ranged-crabs-<level>.
import { finish, openBot } from '../packages/core/src/bot';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import { equipBatchFastOrBot } from '../packages/workers/src/combat/tick-combat';
import { ensureRangedRapidStyle } from '../packages/workers/src/combat/ranged-dragons';
import { countById } from '../packages/core/src/inventory-count';
import { mealIds } from '../packages/core/src/meals';
import { eatToFull } from './eat-to-full';
import { BEFORE_WOLF, COW_FIELD, CRAB_BEACH, IdleZones, shootCrabs, WOLF_ROAD_HITPOINTS } from '../packages/workers/src/combat/rock-crabs';

/** The best first: a shortbow takes iron arrows at Ranged 1. */
const ARROWS = [884, 882], BOWS = [853, 849, 843, 841], COW_BITE = 5;
const [account = '', ...args] = process.argv.slice(2);
const arg = (key: string, fallback: number) => Number(args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? process.env[key] ?? fallback);
const GOAL = arg('GOAL', 99), TICKS = arg('TICKS', Infinity), CAP = arg('CAP', 12_000);
if (!account || account.includes('=')) { console.log('RESULT fail usage: bun scripts/iron-ranged-crabs.ts <account> [GOAL=99] [TICKS=n] [CAP=12000]'); process.exit(2); }
let stopped = false;
const s = await openBot(account, { onStop: async () => { stopped = true; } });
try {
    const start = s.tick(), level = () => s.sdk.getSkill('Ranged')?.baseLevel ?? 1, xp = () => s.sdk.getSkillXp('Ranged') ?? 0, hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const owned = (id: number) => countById([...s.sdk.getInventory(), ...s.sdk.getEquipment()], id);
    const arrows = () => ARROWS.reduce((n, id) => n + owned(id), 0);
    const over = () => stopped || s.tick() - start >= CAP;
    const zones = new IdleZones();
    let hpMin = hp(), was = hp(), hurt = 0;
    s.onTick(() => { const p = s.sdk.getState()?.player; if (p) zones.see({ x: p.worldX, z: p.worldZ }); });
    s.onTick(() => { const now = hp(); hurt += Math.max(0, was - now); was = now; hpMin = Math.min(hpMin, now); });
    const bow = BOWS.find(owned), arrow = ARROWS.find(owned);
    if (!bow || !arrow) throw Error('no bow or no arrows');
    const wear = [bow, arrow].filter(id => !s.sdk.getEquipment().some(e => e.id === id));
    if (wear.length) await equipBatchFastOrBot(s as any, wear, { timeoutTicks: 6, stackIds: new Set([arrow]) });
    const hpLevel = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 1, south = () => (s.sdk.getState()?.player?.worldZ ?? 0) < 3600;
    const COWS = arg('COWS', 0);
    if (south() && hpLevel() < COWS) {
        const t = s.tick(), field = await walkPath(await sessionWalker(s), [{ ...COW_FIELD.at, tol: 4 }], { stop: over });
        if (!field.ok) throw Error(`the way to the cows failed: ${field.detail ?? ''}`);
        if (!await ensureRangedRapidStyle(s)) throw Error('Rapid is not set');
        // The session's guard eats at 2 Hitpoints here. A bite at 5 costs a few ticks and keeps a margin.
        const hungry = () => hp() <= COW_BITE && s.sdk.getInventory().some(i => mealIds().includes(i.id));
        let bites = 0, camp = await shootCrabs(s, { arrows: ARROWS, goal: () => hpLevel() >= COWS, stop: () => over() || hungry(), field: COW_FIELD });
        while (camp.why === 'stop' && !over() && hungry()) {
            bites += (await eatToFull(s, COW_BITE + 1)).eaten;
            camp = await shootCrabs(s, { arrows: ARROWS, goal: () => hpLevel() >= COWS, stop: () => over() || hungry(), field: COW_FIELD });
        }
        console.log(`CRABS_COWS ${JSON.stringify({ walk: field.ticks, hp: hp(), hpMin, max: hpLevel(), ranged: level(), hurt, bites, left: arrows(), ...camp, ticks: s.tick() - t })}`);
        if (camp.why !== 'goal') throw Error(`the cows end with Hitpoints ${hpLevel()} of ${COWS}: ${camp.why}`);
    }
    if (arg('CRABS', 1) === 0) { await finish([s], hpLevel() >= COWS, `iron-ranged-crabs cows hitpoints=${hpLevel()} level=${level()} ticks=${s.tick() - start} hpMin=${hpMin} hurt=${hurt} arrows=${arrows()}`); process.exit(process.exitCode ?? 0); }
    if (south() && hpLevel() < WOLF_ROAD_HITPOINTS) throw Error(`the wolf on the road to the crabs needs Hitpoints ${WOLF_ROAD_HITPOINTS}, the account has ${hpLevel()}`);
    if (south()) {
        const before = await walkPath(await sessionWalker(s), [{ ...BEFORE_WOLF, tol: 3 }], { stop: over });
        if (!before.ok) throw Error(`the way to the wolf failed: ${before.detail ?? ''}`);
        await eatToFull(s);
    }
    const way = await walkPath(await sessionWalker(s), [{ x: CRAB_BEACH.x, z: CRAB_BEACH.z, tol: 4 }], { stop: over });
    if (!way.ok) throw Error(`the way to the crabs failed: ${way.detail ?? ''}`);
    if (!await ensureRangedRapidStyle(s)) throw Error('Rapid is not set');
    console.log(`CRABS_WAY ${JSON.stringify({ ticks: s.tick() - start, hp: hp(), arrows: arrows() })}`);
    const t0 = s.tick(), xp0 = xp(), arrows0 = arrows();
    let mark = level();
    s.onTick(() => {
        if (level() < mark + 10 && level() !== GOAL || level() === mark) return;
        mark = level();
        console.log(`CRABS_LEVEL ${JSON.stringify({ level: mark, ticks: s.tick() - t0, arrows: arrows(), hp: hp(), food: s.sdk.getInventory().filter(i => !ARROWS.includes(i.id)).length })}`);
    });
    const camp = await shootCrabs(s, { arrows: ARROWS, goal: () => level() >= GOAL, stop: () => over() || s.tick() - t0 >= TICKS, zones, kite: args.includes('KITE=1'), defence: { from: arg('DEFENCE_FROM', 30), to: arg('DEFENCE', 1) } });
    const ticks = s.tick() - t0;
    await finish([s], camp.why === 'goal' || (camp.why === 'stop' && ticks >= TICKS), `iron-ranged-crabs level=${level()} xpPerTick=${((xp() - xp0) / Math.max(1, ticks)).toFixed(1)} ticks=${ticks} arrowsLost=${arrows0 - arrows()} hpMin=${hpMin} hurt=${hurt} ${JSON.stringify(camp)}`);
} catch (e) {
    await finish([s], false, String(e));
}
