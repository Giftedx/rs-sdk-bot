// Ranged to GOAL at the rock crabs east of Rellekka (packages/workers/src/combat/rock-crabs.ts), with the bow and the arrows that the account
// wears or holds, and with its food. It walks there first and picks its arrows up again.
// Usage: bun scripts/iron-crabs.ts <account> [GOAL=99] [TICKS=<most ticks at the crabs>] [DEFENCE=<level>] [DEFENCE_FROM=30] [KITE=1] [CAP=12000]
// DEFENCE trains Defence to this level first, from Ranged DEFENCE_FROM on (CrabDefence). KITE steps back from the crabs between two shots. Bench: extra:iron-crabs-<level>.
import { finish, openBot } from '../packages/core/src/bot';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import { equipBatchFastOrBot } from '../packages/workers/src/combat/tick-combat';
import { ensureRangedRapidStyle } from '../packages/workers/src/combat/ranged-dragons';
import { eatToFull } from './eat-to-full';
import { roadAhead, CATHERBY_PEOPLE, CRAB_BEACH, IdleZones, shootCrabs, WOLF_ROAD_HITPOINTS } from '../packages/workers/src/combat/rock-crabs';

/** The best first: a shortbow takes iron arrows at Ranged 1. */
const ARROWS = [884, 882], BOWS = [853, 849, 843, 841];
const [account = '', ...args] = process.argv.slice(2);
const arg = (key: string, fallback: number) => Number(args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? process.env[key] ?? fallback);
const GOAL = arg('GOAL', 99), TICKS = arg('TICKS', Infinity), CAP = arg('CAP', 12_000);
if (!account || account.includes('=')) { console.log('RESULT fail usage: bun scripts/iron-crabs.ts <account> [GOAL=99] [TICKS=n] [CAP=12000]'); process.exit(2); }
let stopped = false;
const s = await openBot(account, { onStop: async () => { stopped = true; } });
try {
    const start = s.tick(), level = () => s.sdk.getSkill('Ranged')?.baseLevel ?? 1, xp = () => s.sdk.getSkillXp('Ranged') ?? 0, hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const owned = (id: number) => [...s.sdk.getInventory(), ...s.sdk.getEquipment()].filter(i => i.id === id).reduce((n, i) => n + (i.count ?? 1), 0);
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
    const at = s.sdk.getState()?.player, hpLevel = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 1;
    if (at && at.worldZ < 3560 && hpLevel() < WOLF_ROAD_HITPOINTS) {
        const road = await walkPath(await sessionWalker(s), [{ ...CATHERBY_PEOPLE.at, tol: 3 }], { stop: over });
        if (!road.ok) throw Error(`the way to the people of Catherby failed: ${road.detail ?? ''}`);
        if (!await ensureRangedRapidStyle(s)) throw Error('Rapid is not set');
        const t = s.tick(), camp = await shootCrabs(s, { arrows: ARROWS, goal: () => hpLevel() >= WOLF_ROAD_HITPOINTS, stop: over, field: CATHERBY_PEOPLE });
        console.log(`CRABS_ROAD ${JSON.stringify({ ticks: s.tick() - t, walk: road.ticks, hp: hp(), max: hpLevel(), ranged: level(), arrows: arrows(), why: camp.why })}`);
    }
    const toCrabs = async () => {
        const p = s.sdk.getState()?.player;
        let last: Awaited<ReturnType<typeof walkPath>> | undefined;
        for (const part of roadAhead({ x: p?.worldX ?? 0, z: p?.worldZ ?? 0 })) {
            if ((s.sdk.getState()?.player?.worldZ ?? 0) < 3600) await eatToFull(s);
            last = await walkPath(await sessionWalker(s), [part], { stop: over });
            if (!last.ok) break;
        }
        return last!;
    };
    let way = await toCrabs();
    if (!way.ok && !over()) { console.log(`CRABS_WAY_AGAIN ${way.detail ?? ''}`); way = await toCrabs(); }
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
    await finish([s], camp.why === 'goal' || (camp.why === 'stop' && ticks >= TICKS), `iron-crabs level=${level()} xpPerTick=${((xp() - xp0) / Math.max(1, ticks)).toFixed(1)} ticks=${ticks} arrowsLost=${arrows0 - arrows()} hpMin=${hpMin} hurt=${hurt} ${JSON.stringify(camp)}`);
} catch (e) {
    await finish([s], false, String(e));
}
