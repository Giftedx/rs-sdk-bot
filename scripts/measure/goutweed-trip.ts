// Bench worker: the production goutweed trip of the Herblore driver (HERB_SOURCE=goutweed), TRIPS full trips in a row
// (default 3). The storeroom crate gives one goutweed a take (quest_eadgar.rs2 oploc1,eadgar_crate_goutweed); the
// sleeping guard then knocks the player out to 2865,10088 for random(7) damage, and the walk back times the 8 patrol
// guards (goutweed-guards.ts). Sanfew swaps every goutweed for one ~randomherb (sanfew.rs2 sanfew_goutweed_exchange).
// Trip 1 starts in the storeroom with no food. Each later trip starts at the Falador west bank, which takes the herbs:
// the trip takes its runes and the food for its HP budget (goutweedHealNeed), Trollheim teleport, the stronghold to the
// storeroom door, a full pack, Falador teleport, Sanfew. Only the worker eats: the harness holds no food, so the
// knock-out drain across trips shows. Each trip prints GOUTWEED_HP; the run fails under MIN_TAKE_HP - KNOCKOUT_MAX_HIT.
// Start staged in the storeroom (preset goutweed_store: %eadgar_quest 110, runes for one Falador teleport; runes, salmon
// and trout in the bank). Usage: bun scripts/measure/goutweed-trip.ts <bot> [goutweed=fill] [TRIPS=3] [CAP=<ticks>]
import { openQuest } from '../generated/quest-lib';
import { GOUTWEED_ID, KNOCKOUT_MAX_HIT, MIN_TAKE_HP, SANFEW_HERB_IDS, loadCanStep, runGoutweedTrip } from '../../packages/workers/src/bank-artisan/goutweed';
import { FALADOR_WEST_BANK, createGoutweedDeps } from '../../packages/workers/src/bank-artisan/herblore-druids';
import { depositPack } from '../../packages/core/src/deposit';

const want = Number(process.argv[3] ?? process.env.GOUTWEED ?? 28);
const trips = Number(process.env.TRIPS ?? 3);
const q = await openQuest({ cap: Number(process.env.CAP ?? 5000), food: [], strictFood: true, burst: true });
try {
    const stop = () => q.s.sdk.getState() === null;
    const deps = createGoutweedDeps(q.s as any, stop);
    const canStep = await loadCanStep();
    const t0 = q.T();
    const rows: { hp0: number; hpMin: number; goutweed: number; herbs: number; eats: number; ticks: number; end: string }[] = [];
    let bankTicks = 0;
    for (let i = 1; i <= trips; i++) {
        if (i > 1) {
            const tb = q.T();
            await deps.openBank(FALADOR_WEST_BANK);
            await depositPack(q.s, it => it.id !== GOUTWEED_ID && !SANFEW_HERB_IDS.has(it.id));
            bankTicks += q.T() - tb;
        }
        const hp0 = q.hp();
        const r = await runGoutweedTrip(q.s as any, deps, { bank: FALADOR_WEST_BANK, stop, want, canStep });
        const c = r.crate;
        const row = { hp0, hpMin: c?.hpMin ?? hp0, goutweed: r.goutweed, herbs: r.herbs, eats: c?.eats ?? 0, ticks: r.ticks, end: c?.end ?? 'none' };
        rows.push(row);
        console.log(`GOUTWEED_HP ${JSON.stringify({ trip: i, ...row, phases: r.phases, patrolHits: c?.patrolHits ?? 0 })}`);
        if (row.hpMin < MIN_TAKE_HP - KNOCKOUT_MAX_HIT) await q.fail(`trip ${i}: hpMin ${row.hpMin} under ${MIN_TAKE_HP - KNOCKOUT_MAX_HIT}`);
        if (r.herbs < 15) await q.fail(`trip ${i}: goutweed=${r.goutweed} herbs=${r.herbs} end=${row.end}`);
    }
    const col = (k: keyof typeof rows[number]) => rows.map(r => r[k]).join('/');
    const herbs = rows.reduce((n, r) => n + r.herbs, 0), ticks = q.T() - t0;
    await q.end(true, `trips=${trips} herbs=${herbs} hpStart=${col('hp0')} hpMin=${col('hpMin')} perTrip=${col('herbs')} eats=${col('eats')}`
        + ` tripTicks=${col('ticks')} bankTicks=${bankTicks} ticks=${ticks} ticksPerHerb=${(ticks / Math.max(1, herbs)).toFixed(1)}`);
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
