// Wizards' Guild floor-2 empty vial spawn gather + Yanille sink water fill + Yanille bank deposit benchmark.
// Usage: bun scripts/route/vials-wizards-guild.ts <account> [targetVials=10]
import { runWizardsVialsCli } from '../../packages/workers/src/bank-artisan/herblore-druids';

if (import.meta.main) {
    await runWizardsVialsCli();
}
