// Strict Herblore 99 loop: Chaos Druids + strict secondaries + optional Wizards' Guild vials + 5/t identify & brew.
// Bench: extra:goutweed-trip (the timed storeroom walk, Sanfew) and extra:herb-eyes-betty (the eyes of newt from Betty).
// Usage: bun scripts/route/herb-druids.ts <account> [targetLevel=99]
import { runHerbloreDruidsCli } from '../../packages/workers/src/bank-artisan/herblore-druids';

if (import.meta.main) {
    await runHerbloreDruidsCli(99, process.argv.slice(2), { HERB_SHOP_SUPPLIES: '1', ...process.env });
}
