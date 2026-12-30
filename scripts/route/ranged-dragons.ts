// Multi-trip strict Blue Dragon ranged training to target Ranged 99 (Falador west bank <-> Taverley safespot).
// Usage: bun scripts/route/ranged-dragons.ts <account> [targetLevel=99]
import { runRangedDragonsCli } from '../../packages/workers/src/combat/ranged-dragons';

if (import.meta.main) {
    // A hosted bot has its own arguments in this file only (core/src/host.ts), not in the worker module.
    await runRangedDragonsCli(process.argv.slice(2));
}
