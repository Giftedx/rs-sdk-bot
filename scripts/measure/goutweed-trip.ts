// Bench worker: the production goutweed trip of the Herblore driver (HERB_SOURCE=goutweed), one full cycle. The
// storeroom crate gives one goutweed a take (quest_eadgar.rs2 oploc1,eadgar_crate_goutweed); the sleeping guard then
// knocks the player out to 2865,10088, and the walk back times the 8 patrol guards (goutweed-guards.ts). Sanfew swaps
// every goutweed for one ~randomherb (sanfew.rs2 sanfew_goutweed_exchange).
// Trip 1 (runGoutweedTrip from the storeroom): crate to `goutweed`, Falador teleport, Sanfew. Then the Falador west
// bank takes the herbs. Trip 2 (from the bank): runes and food, Trollheim teleport, the stronghold to the storeroom
// door, one take, Falador teleport, Sanfew.
// Start staged in the storeroom (preset goutweed_store: %eadgar_quest 110, runes for one Falador and one Trollheim
// teleport, sharks; runes and sharks in the bank). Usage: bun scripts/measure/goutweed-trip.ts <bot> [goutweed=fill] [CAP=<ticks>]
import { openQuest } from '../generated/quest-lib';
import { GOUTWEED_ID, SANFEW_HERB_IDS, loadCanStep, runGoutweedTrip } from '../../packages/workers/src/bank-artisan/goutweed';
import { FALADOR_WEST_BANK, createGoutweedDeps } from '../../packages/workers/src/bank-artisan/herblore-druids';
import { depositPack } from '../../packages/core/src/deposit';

const want = Number(process.argv[3] ?? process.env.GOUTWEED ?? 28);
const q = await openQuest({ cap: Number(process.env.CAP ?? 3000), eatAt: 30, food: [385], burst: true });
try {
    const stop = () => q.s.sdk.getState() === null;
    const deps = createGoutweedDeps(q.s as any, stop);
    const canStep = await loadCanStep();
    const t0 = q.T();
    const hp0 = q.hp();

    const one = await runGoutweedTrip(q.s as any, deps, { bank: FALADOR_WEST_BANK, stop, want, canStep });
    if (one.goutweed < 1 || one.herbs < 1) await q.fail(`trip 1: goutweed=${one.goutweed} herbs=${one.herbs}`);

    const tb = q.T();
    await deps.openBank(FALADOR_WEST_BANK);
    await depositPack(q.s, i => i.id !== GOUTWEED_ID && !SANFEW_HERB_IDS.has(i.id));
    const bankTicks = q.T() - tb;
    console.log(`PHASE bank ticks=${bankTicks}`);

    const two = await runGoutweedTrip(q.s as any, deps, { bank: FALADOR_WEST_BANK, stop, want: 1, canStep });
    if (two.herbs < 1) await q.fail(`trip 2: goutweed=${two.goutweed} herbs=${two.herbs}`);
    const c = one.crate!;
    await q.end(true, `goutweed=${one.goutweed} herbs=${one.herbs} takes=${c.takes} patrolHits=${c.patrolHits + (two.crate?.patrolHits ?? 0)}`
        + ` walkTicksPerTake=${c.walks ? (c.walkTicks / c.walks).toFixed(1) : 'na'} crateTicks=${one.phases.crate ?? 0} sanfewTicks=${one.phases.sanfew ?? 0}`
        + ` bankTicks=${bankTicks} returnTicks=${(two.phases.bank ?? 0) + (two.phases['to-crate'] ?? 0)} trip2=${JSON.stringify(two.phases)}`
        + ` eats=${c.eats} hp0=${hp0} tripTicks=${q.T() - t0}`);
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
