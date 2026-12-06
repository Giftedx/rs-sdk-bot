// Strict Herblore 34 unlock: Chaos Druids + strict secondaries (eggs/limpwurt) + 5/t identify & brew.
// Usage: bun scripts/route/herb-34-unlock.ts <account> [targetLevel=34]
import { runHerbloreDruidsCli } from '../../packages/workers/src/bank-artisan/herblore-druids';

if (import.meta.main) {
    await runHerbloreDruidsCli(34);
}
