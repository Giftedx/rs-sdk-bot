// Usage: bun scripts/companion-tank.ts <tank> <specialist> [post] [cap] [stopFile]
// Holds one Deserted Keep post (0, 1 or 2) as the target of a combat specialist, until the cap or a stop file.
// tools/specialist-launch.ts --tanks starts one for each tank.
import { finish, openBot } from '../packages/core/src/bot';
import { configureSpecialistGuardEnv, runCompanionRole } from './combat-quest-specialists';

async function runCompanionMain([tank, specialist, post = '0', cap = '4000', stopFile]: string[]): Promise<void> {
    if (!tank || !specialist) throw Error('usage: bun scripts/companion-tank.ts <tank> <specialist> [post] [cap] [stopFile]');
    configureSpecialistGuardEnv();
    let stopped = false;
    const s = await openBot(tank, { onStop: async () => { stopped = true; } });
    const res = await runCompanionRole(s, {
        role: 'tank',
        specialistName: specialist,
        postTileOffsetX: Number(post),
        cap: Number(cap),
        stopFile,
    });
    await finish([s], res.ok || stopped, res.detail);
}

if (import.meta.main) {
    runCompanionMain(process.argv.slice(2)).catch(err => {
        console.log(`RESULT fail ${String(err instanceof Error ? err.message : err)}`);
        process.exit(1);
    });
}
