// Practice tool: prints the position of a bot as `POS x z level` (packages/practice/src/prove.ts).
// Usage: bun tools/where.ts
if (import.meta.main && process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
    console.log('Usage: bun tools/where.ts');
    process.exit(0);
}
import { runScript } from '../vendor/rs-sdk/sdk/runner';

await runScript(async ({ sdk }) => {
    const p = sdk.getState()?.player;
    console.log(p ? `POS ${p.worldX} ${p.worldZ} ${p.level}` : 'POS unknown');
}, { timeout: 30_000 });
