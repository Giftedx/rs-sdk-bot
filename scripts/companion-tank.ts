// Usage: bun scripts/companion-tank.ts <tank> <specialist> [post] [cap] [stopFile]
// Holds one Deserted Keep post (0, 1 or 2) as the target of a combat specialist, until the cap or a stop file.
// SWING_MODE and SWING_PLACE must equal those of the specialist. SWING_PLACE=duel takes duels at the Duel Arena.
// TANK_KIT=1 makes this tank the one that trades the potions to the specialist.
// tools/specialist-launch.ts --tanks starts one for each tank.
import { finish, openBot } from '../packages/core/src/bot';
import { configureSpecialistGuardEnv, inDuelPit, potionKitOf, resolveSwingPlace, runCompanionRole, type SwingMode, type SwingPlace } from './combat-quest-specialists';

export function tankSwingOptions(env: Readonly<Record<string, string | undefined>>): { swingMode: SwingMode; place: SwingPlace; keepKit?: ReturnType<typeof potionKitOf> } {
    const place = resolveSwingPlace(env.SWING_PLACE);
    const swingMode: SwingMode = env.SWING_MODE === 'normal' ? 'normal' : 'relog';
    if (place === 'duel' && swingMode !== 'normal') throw Error('SWING_PLACE=duel needs SWING_MODE=normal');
    return { swingMode, place, ...(env.TANK_KIT === '1' ? { keepKit: potionKitOf(place) } : {}) };
}

async function runCompanionMain([tank, specialist, post = '0', cap = '4000', stopFile]: string[]): Promise<void> {
    if (!tank || !specialist) throw Error('usage: bun scripts/companion-tank.ts <tank> <specialist> [post] [cap] [stopFile]');
    configureSpecialistGuardEnv();
    const swing = tankSwingOptions(process.env);
    let stopped = false;
    const s = await openBot(tank, {
        onStop: async () => { stopped = true; },
        // A tank loses each duel. That death costs nothing and writes no alert.
        ...(swing.place === 'duel' ? { continueAfterDeath: true, plannedDeath: at => inDuelPit({ worldX: at.x, worldZ: at.z }) } : {}),
    });
    const res = await runCompanionRole(s, {
        role: 'tank',
        ...swing,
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
