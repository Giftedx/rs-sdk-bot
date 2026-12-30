// Usage: bun scripts/companion-tank.ts <tank> <specialist> [post] [cap] [stopFile]
// Holds one Deserted Keep post (0, 1 or 2) as the target of a combat specialist, until the cap or a stop file.
// SWING_MODE and SWING_PLACE must equal those of the specialist. SWING_PLACE=duel takes duels at the Duel Arena.
// TANK_KIT=1 makes this tank the one that trades the potions to the specialist.
// tools/specialist-launch.ts --tanks starts one for each tank.
import { finish, openBot } from '../packages/core/src/bot';
import { resolve } from 'node:path';
import { configureSpecialistGuardEnv, inDuelPit, playAcrossLostConnections, potionKitOf, readServerHost, resolveSwingPlace, returnAfterCut, runCompanionRole, type SwingMode, type SwingPlace, type TankMemo } from './combat-quest-specialists';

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
    let onLost = (): void => {};
    const memo: TankMemo = {};
    const s = await openBot(tank, {
        onStop: async () => { stopped = true; },
        ...(swing.place === 'duel' ? { onSessionEnd: async () => { onLost(); } } : {}),
        // A tank loses each duel. That death costs nothing and writes no alert.
        ...(swing.place === 'duel' ? { continueAfterDeath: true, plannedDeath: at => inDuelPit({ worldX: at.x, worldZ: at.z }) } : {}),
    });
    const res = await playAcrossLostConnections({
        session: s,
        lost: () => new Promise<void>(r => { onLost = r; }),
        play: session => runCompanionRole(session, {
            role: 'tank',
            ...swing,
            specialistName: specialist,
            postTileOffsetX: Number(post),
            cap: Number(cap),
            stopFile,
            stopRequested: () => stopped,
            memo,
        }),
        relog: session => returnAfterCut(session, readServerHost(resolve(import.meta.dir, '..'), tank), () => stopped),
        onReturn: n => console.log(`TANK_RELOG n=${n}`),
        stopped: () => stopped,
    });
    await finish([res.session], res.ok || stopped, res.detail);
}

// The live host ends a worker when the script body ends, so the body waits for the whole role.
if (import.meta.main) {
    await runCompanionMain(process.argv.slice(2)).catch(err => {
        console.log(`RESULT fail ${String(err instanceof Error ? err.message : err)}`);
        process.exit(1);
    });
}
