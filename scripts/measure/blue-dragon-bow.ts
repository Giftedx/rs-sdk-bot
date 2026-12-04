// Bench worker: the magic shortbow at the Taverley blue dragon safespot, several camp kills in a row
// (packages/workers/src/combat/ranged.ts runRangedCamp, one kill a call). It reports the Ranged XP, the arrows shot
// and the ticks, so a planner row can price its arrows per Ranged XP. The camp does not pick its arrows up again.
// Start staged on the safespot (BLUE_DRAGON.safe) with the bow, the anti-dragon shield and 100 or more arrows worn.
// Usage: bun scripts/measure/blue-dragon-bow.ts <bot> [kills=6] [CAP=<total ticks>]
import { finish, openBot } from '../../packages/core/src/bot';
import { waitUntil } from '../../packages/core/src/ticks';
import { BLUE_DRAGON, campShootable, runRangedCamp, selectCampTarget } from '../../packages/workers/src/combat/ranged';

const [bot, killsArg] = process.argv.slice(2);
const KILLS = Number(killsArg ?? process.env.KILLS ?? 6);
const CAP = Number(process.env.CAP ?? 3000);
const MAX_MISSES = 4;
if (!bot || !Number.isSafeInteger(KILLS) || KILLS < 1 || !Number.isSafeInteger(CAP) || CAP < 1) {
    console.log('RESULT fail usage: bun scripts/measure/blue-dragon-bow.ts <bot> [kills=6] [CAP=<total ticks>]');
    process.exit(2);
}

let stopped = '';
const s = await openBot(bot, { onStop: async (_session, detail) => { stopped = String(detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
try {
    const level = () => s.sdk.getSkill('Ranged')?.baseLevel ?? 0;
    const arrow = s.sdk.getEquipment().find(i => i.slot === 13)?.id ?? -1;
    const own = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const shootable = campShootable(BLUE_DRAGON, s.sdk.getEquipment().find(i => i.slot === 3)?.id);
    const level0 = level();
    const start = s.tick();
    let kills = 0;
    let rangedXp = 0;
    let ammoUsed = 0;
    let failure = '';
    let misses = 0;
    const seen = new Set<string>();
    if (process.env.BOW_TRACE === '1') {
        s.onTick(() => {
            const st = s.sdk.getState();
            const d = (st?.nearbyNpcs ?? []).filter(n => n.id === BLUE_DRAGON.npc).map(n => `${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}${n.inCombat ? 'c' + n.targetIndex : ''}${n.hp ?? '?'}a${n.animId}`);
            const foes = (st?.nearbyNpcs ?? []).filter(n => n.id !== BLUE_DRAGON.npc && (n.inCombat || n.targetIndex === 32768 + own!)).map(n => `${n.name}#${n.id}:${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}t${n.targetIndex}`);
            console.log(`TRACE t=${s.tick() - start} me=${st?.player?.worldX},${st?.player?.worldZ} ${d.join(' ')}${foes.length ? ' FOES ' + foes.join(' ') : ''}`);
            for (const m of st?.gameMessages ?? []) {
                const key = `${m.observationId ?? m.tick}:${m.text}`;
                if (!seen.has(key)) { seen.add(key); console.log(`MSG t=${s.tick() - start} ${m.text}`); }
            }
        });
    }
    while (kills < KILLS && !stopped) {
        const left = CAP - (s.tick() - start);
        if (left < 1) { failure = `cap ${CAP} ticks`; break; }
        // A dragon respawns 60 ticks after its death (respawnrate=60); wait for one the bow reaches from the safespot.
        const ready = () => !!selectCampTarget(s.sdk.getState()?.nearbyNpcs ?? [], BLUE_DRAGON, own, shootable);
        if (!(await waitUntil(s, () => !!stopped || ready(), { timeoutTicks: Math.min(left, 200) })) || !ready()) {
            failure = stopped || 'no dragon in bow range for 200 ticks';
            break;
        }
        const me = s.sdk.getState()?.player;
        const t = selectCampTarget(s.sdk.getState()?.nearbyNpcs ?? [], BLUE_DRAGON, own, shootable)!;
        console.log(`AIM tick=${s.tick() - start} at=${me?.worldX},${me?.worldZ} target=${t.tileX ?? t.x},${t.tileZ ?? t.z} distance=${t.distance} index=${t.index} hp=${t.hp}/${t.maxHp} anim=${t.animId}`);
        const r = await runRangedCamp(s, BLUE_DRAGON, { cap: Math.min(left, 10000), stop: () => !!stopped });
        rangedXp += r.rangedXp;
        ammoUsed += r.ammoUsed;
        if (!r.ok) {
            const why = (r.failure || 'camp kill not credited') + ` foreign=${r.foreign} injured=${r.injured} witness=${r.witness}`;
            // The camp takes only a fresh dragon in reach that the single-combat lock lets it attack; when none is
            // there, try the next kill. A hit taken, a death or a stop ends the run.
            const p = s.sdk.getState()?.player;
            if (r.injured || !p || p.isDead || stopped || ++misses > MAX_MISSES) { failure = why; break; }
            console.log(`MISS ${misses} tick=${s.tick() - start} rangedXp=${r.rangedXp} ammoUsed=${r.ammoUsed} ${why}`);
            if (p.worldX !== BLUE_DRAGON.safe.x || p.worldZ !== BLUE_DRAGON.safe.z) {
                await s.sdk.sendWalk(BLUE_DRAGON.safe.x, BLUE_DRAGON.safe.z);
                await waitUntil(s, () => s.sdk.getState()?.player?.worldX === BLUE_DRAGON.safe.x && s.sdk.getState()?.player?.worldZ === BLUE_DRAGON.safe.z, { timeoutTicks: 10 });
            }
            continue;
        }
        kills++;
        console.log(`KILL ${kills} tick=${s.tick() - start} rangedXp=${r.rangedXp} ammoUsed=${r.ammoUsed} ticks=${r.ticks}`);
    }
    const ticks = s.tick() - start;
    const per1k = rangedXp > 0 ? ((ammoUsed * 1000) / rangedXp).toFixed(2) : 'NaN';
    const detail = `blue-dragon-bow kills=${kills} arrow=${arrow} ranged=${level0}->${level()} rangedXp=${rangedXp} ammoUsed=${ammoUsed} ` +
        `arrowsPer1kRanged=${per1k} xpPerTick=${(rangedXp / Math.max(1, ticks)).toFixed(1)} ticks=${ticks} misses=${misses}` +
        (failure || stopped ? ` failure=${JSON.stringify(failure || stopped)}` : '');
    await finish([s], kills === KILLS && !failure && !stopped, detail);
} catch (e) {
    await finish([s], false, String(e));
}
