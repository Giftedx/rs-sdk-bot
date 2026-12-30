// Bench worker: the magic shortbow at the Taverley blue dragon safespot, camp kills in a row
// (packages/workers/src/combat/ranged.ts runRangedCamp, one kill a call). It reports the Ranged XP, the arrows shot
// and the ticks, so a planner row can price its arrows per Ranged XP. The camp does not pick its arrows up again.
// Staged (default): start on the safespot (BLUE_DRAGON.safe) with the bow, the anti-dragon shield and 100 or more
// arrows worn; `kills` camp kills.
// TRIP=1: start beside the home bank (HOME_BANK, trip-kit.ts TRIP_HOMES: falador, the default, or varrock) that holds
// the kit (blueBowKit: bow, shield, arrows, dusty key, sharks, and with RETURN_BY=teleport the home teleport's runes).
// The default RETURN_BY=walk walks back out through the gate and up the ladder: the strict account has no law runes of
// its own before the law talisman (qp-troll-chain) and Runecraft, and other farms empty the rune shops. One combatTrip:
// the kit from the bank, the walk in through the dusty key gate, camp kills until the pack has no room for a hide and
// bones, the way home and the home bank. The ticks run from bank to bank, so the rate holds the bank trip.
// Usage: bun scripts/measure/blue-dragon-bow.ts <bot> [kills=6] [CAP=<total ticks>] [TRIP=1 HOME_BANK=falador|varrock RETURN_BY=walk|teleport ARROW=bronze_arrow ARROWS=500]
import { finish, openBot } from '../../packages/core/src/bot';
import { waitUntil } from '../../packages/core/src/ticks';
import { BLUE_DRAGON, campShootable, runRangedCamp, selectCampTarget } from '../../packages/workers/src/combat/ranged';
import { TRIP_HOMES, blueBowKit, combatTrip, type TripHome } from '../../packages/workers/src/combat/trip-kit';

const [bot, ...args] = process.argv.slice(2);
for (const a of args) {
    const eq = a.indexOf('=');
    if (eq > 0 && /^[A-Z0-9_]+$/.test(a.slice(0, eq))) process.env[a.slice(0, eq)] = a.slice(eq + 1);
}
const killsArg = args.find(a => /^\d+$/.test(a));
const TRIP = process.env.TRIP === '1';
const KILLS = Number(killsArg ?? process.env.KILLS ?? (TRIP ? 13 : 6));
const CAP = Number(process.env.CAP ?? (TRIP ? 6000 : 3000));
const MAX_MISSES = 8;
if (!bot || !Number.isSafeInteger(KILLS) || KILLS < 1 || !Number.isSafeInteger(CAP) || CAP < 1 || CAP > 10000) {
    console.log('RESULT fail usage: bun scripts/measure/blue-dragon-bow.ts <bot> [kills] [CAP=<total ticks, 10000 at most>] [TRIP=1]');
    process.exit(2);
}

/** SAFE=x,z: another tile to shoot from. */
const SAFE = process.env.SAFE?.split(',').map(Number);
const CAMP = SAFE ? { ...BLUE_DRAGON, safe: { x: SAFE[0]!, z: SAFE[1]! } } : BLUE_DRAGON;

let stopped = '';
const s = await openBot(bot, { onStop: async (_session, detail) => { stopped = String(detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
try {
    const level = () => s.sdk.getSkill('Ranged')?.baseLevel ?? 0;
    const xp = () => s.sdk.getSkillXp('Ranged') ?? 0;
    const own = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const level0 = level();
    const xp0 = xp();
    // The other skills the trip feeds, for the planner row's side XP (Hitpoints from the shots; Prayer and Crafting only
    // if the trip buried bones or worked hides).
    const SIDE = ['Hitpoints', 'Prayer', 'Crafting'] as const;
    const side0 = SIDE.map(k => s.sdk.getSkillXp(k) ?? 0);
    const start = s.tick();
    const seen = new Set<string>();
    if (process.env.BOW_TRACE === '1') {
        s.onTick(() => {
            const st = s.sdk.getState();
            const d = (st?.nearbyNpcs ?? []).filter(n => n.id === CAMP.npc).map(n => `${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}${n.inCombat ? 'c' + n.targetIndex : ''}${n.hp ?? '?'}a${n.animId}`);
            const foes = (st?.nearbyNpcs ?? []).filter(n => n.id !== CAMP.npc && (n.inCombat || n.targetIndex === 32768 + own!)).map(n => `${n.name}#${n.id}:${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}t${n.targetIndex}`);
            console.log(`TRACE t=${s.tick() - start} me=${st?.player?.worldX},${st?.player?.worldZ} ${d.join(' ')}${foes.length ? ' FOES ' + foes.join(' ') : ''}`);
            for (const m of st?.gameMessages ?? []) {
                const key = `${m.observationId ?? m.tick}:${m.text}`;
                if (!seen.has(key)) { seen.add(key); console.log(`MSG t=${s.tick() - start} ${m.text}`); }
            }
        });
    }

    const carried = (skip: number) => {
        const out = new Map<number, number>();
        for (const i of [...s.sdk.getInventory(), ...s.sdk.getEquipment()]) if (i.id !== skip) out.set(i.id, (out.get(i.id) ?? 0) + i.count);
        return out;
    };
    // Camp kills from the safespot: `kills` of them, or (untilFull) until the pack has no room for a hide and bones.
    const campKills = async (o: { kills: number; cap: number; stop: () => boolean; untilFull: boolean }) => {
        const shootable = campShootable(CAMP, s.sdk.getEquipment().find(i => i.slot === 3)?.id);
        const arrow = s.sdk.getEquipment().find(i => i.slot === 13)?.id ?? -1;
        const t0 = s.tick();
        const out = { kills: 0, misses: 0, ammoUsed: 0, arrow, failure: '', drops: {} as Record<number, number> };
        while (out.kills < o.kills && !o.stop()) {
            // A blue dragon can drop a third item beside the hide and bones: keep three slots free.
            if (o.untilFull && s.sdk.getInventory().length > 25) break;
            const left = o.cap - (s.tick() - t0);
            if (left < 1) { out.failure = `cap ${o.cap} ticks`; break; }
            // A dragon respawns 60 ticks after its death (respawnrate=60); wait for one the bow reaches from the safespot.
            const ready = () => !!selectCampTarget(s.sdk.getState()?.nearbyNpcs ?? [], CAMP, own, shootable);
            if (!(await waitUntil(s, () => o.stop() || ready(), { timeoutTicks: Math.min(left, 200) })) || !ready()) {
                out.failure = o.stop() ? 'stopped' : 'no dragon in bow range for 200 ticks';
                break;
            }
            const me = s.sdk.getState()?.player;
            const t = selectCampTarget(s.sdk.getState()?.nearbyNpcs ?? [], CAMP, own, shootable)!;
            console.log(`AIM tick=${s.tick() - start} at=${me?.worldX},${me?.worldZ} target=${t.tileX ?? t.x},${t.tileZ ?? t.z} distance=${t.distance} index=${t.index} hp=${t.hp}/${t.maxHp} anim=${t.animId}`);
            // Drops are counted from the pack and worn items, not the camp's report: a camp call that fails after its
            // pickup reports none, and combatTrip checks every item against the bank.
            const before = carried(arrow);
            const r = await runRangedCamp(s, CAMP, { cap: Math.min(left, 10000), stop: o.stop });
            out.ammoUsed += r.ammoUsed;
            for (const [id, n] of carried(arrow)) {
                const gain = n - (before.get(id) ?? 0);
                if (gain > 0) out.drops[id] = (out.drops[id] ?? 0) + gain;
            }
            if (!r.ok) {
                const why = (r.failure || 'camp kill not credited') + ` foreign=${r.foreign} injured=${r.injured} witness=${r.witness} leftover=${r.leftover}`;
                // The camp takes only a fresh dragon in reach that the single-combat lock lets it attack; when none is
                // there, try the next kill. A hit taken, a death or a stop ends the run.
                const p = s.sdk.getState()?.player;
                if (r.injured || !p || p.isDead || o.stop() || ++out.misses > MAX_MISSES) { out.failure = why; break; }
                console.log(`MISS ${out.misses} tick=${s.tick() - start} rangedXp=${r.rangedXp} ammoUsed=${r.ammoUsed} ${why}`);
                if (p.worldX !== CAMP.safe.x || p.worldZ !== CAMP.safe.z) {
                    await s.sdk.sendWalk(CAMP.safe.x, CAMP.safe.z);
                    await waitUntil(s, () => s.sdk.getState()?.player?.worldX === CAMP.safe.x && s.sdk.getState()?.player?.worldZ === CAMP.safe.z, { timeoutTicks: 10 });
                }
                continue;
            }
            out.kills++;
            console.log(`KILL ${out.kills} tick=${s.tick() - start} rangedXp=${r.rangedXp} ammoUsed=${r.ammoUsed} ticks=${r.ticks} pack=${s.sdk.getInventory().length}`);
        }
        return out;
    };

    let camp: Awaited<ReturnType<typeof campKills>> | undefined;
    let ok: boolean;
    let failure: string;
    if (TRIP) {
        const home = (process.env.HOME_BANK ?? 'falador') as TripHome;
        if (!(home in TRIP_HOMES)) throw Error('HOME_BANK must be one of ' + Object.keys(TRIP_HOMES).join(', '));
        const returnBy = process.env.RETURN_BY === 'teleport' ? 'teleport' : 'walk';
        const kit = blueBowKit(process.env.ARROW ?? 'bronze_arrow', Number(process.env.ARROWS ?? 500), Number(process.env.SHARKS ?? 2), home, returnBy === 'teleport');
        const trip = await combatTrip(
            s,
            'blue',
            async tripStop => {
                camp = await campKills({ kills: KILLS, cap: CAP, stop: () => tripStop() || !!stopped, untilFull: true });
                return { ok: camp.kills > 0 && !camp.failure, failure: camp.failure, ammo: camp.arrow, ammoUsed: camp.ammoUsed, drops: camp.drops, foods: 0 };
            },
            { cap: CAP, stop: () => !!stopped, kit, home, returnBy },
        );
        ok = trip.ok;
        failure = trip.failure;
        console.log(`TRIP ok=${trip.ok} banked=${trip.banked} escaped=${trip.escaped} ticks=${trip.ticks} phases=${JSON.stringify(trip.trace)}`);
    } else {
        camp = await campKills({ kills: KILLS, cap: CAP, stop: () => !!stopped, untilFull: false });
        ok = camp.kills === KILLS && !camp.failure;
        failure = camp.failure;
    }
    const ticks = s.tick() - start;
    const rangedXp = xp() - xp0;
    const ammoUsed = camp?.ammoUsed ?? 0;
    const per1k = rangedXp > 0 ? ((ammoUsed * 1000) / rangedXp).toFixed(2) : 'NaN';
    const detail = `blue-dragon-bow${TRIP ? '-trip' : ''} kills=${camp?.kills ?? 0} arrow=${camp?.arrow ?? -1} ranged=${level0}->${level()} rangedXp=${rangedXp} ammoUsed=${ammoUsed} ` +
        `arrowsPer1kRanged=${per1k} xpPerTick=${(rangedXp / Math.max(1, ticks)).toFixed(1)} ticks=${ticks} misses=${camp?.misses ?? 0} ` +
        SIDE.map((k, i) => `${k.toLowerCase()}Xp=${(s.sdk.getSkillXp(k) ?? 0) - side0[i]!}`).join(' ') +
        (failure || stopped ? ` failure=${JSON.stringify(failure || stopped)}` : '');
    await finish([s], ok && !stopped, detail);
} catch (e) {
    await finish([s], false, String(e));
}
