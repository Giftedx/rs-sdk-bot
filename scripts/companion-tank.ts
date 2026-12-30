// Usage: bun scripts/companion-tank.ts <tank> <specialist> [post] [cap] [stopFile]
// Holds one Deserted Keep post (0, 1 or 2) as the target of a combat specialist, until the cap or a stop file.
// SWING_MODE and SWING_PLACE must equal those of the specialist. SWING_PLACE=duel takes duels at the Duel Arena.
// TANK_KIT=1 makes this tank the one that trades the potions to the specialist.
// tools/specialist-launch.ts --tanks starts one for each tank.
import { finish, openBot, relogSession } from '../packages/core/src/bot';
import { configureSpecialistGuardEnv, inDuelPit, potionKitOf, resolveSwingPlace, runCompanionRole, type SwingMode, type SwingPlace, type TankMemo } from './combat-quest-specialists';

export function tankSwingOptions(env: Readonly<Record<string, string | undefined>>): { swingMode: SwingMode; place: SwingPlace; keepKit?: ReturnType<typeof potionKitOf> } {
    const place = resolveSwingPlace(env.SWING_PLACE);
    const swingMode: SwingMode = env.SWING_MODE === 'normal' ? 'normal' : 'relog';
    if (place === 'duel' && swingMode !== 'normal') throw Error('SWING_PLACE=duel needs SWING_MODE=normal');
    return { swingMode, place, ...(env.TANK_KIT === '1' ? { keepKit: potionKitOf(place) } : {}) };
}

/** A tank has no board clock, so it logs in again after a lost connection. */
export const TANK_RELOGS = 5;

/** Plays the role until it ends. A lost connection starts it again in a new session, at most `limit` times. */
export async function playAcrossLostConnections<S>(o: {
    session: S;
    /** Resolves when the connection of the current session is lost. */
    lost: () => Promise<void>;
    play: (s: S) => Promise<{ ok: boolean; detail: string }>;
    relog: (s: S) => Promise<S>;
    stopped: () => boolean;
    limit?: number;
}): Promise<{ session: S; ok: boolean; detail: string }> {
    let session = o.session;
    for (let relogs = 0; ; relogs++) {
        let gone = false;
        const lost = o.lost().then(() => { gone = true; });
        const res = await Promise.race([
            o.play(session).catch(e => ({ ok: false, detail: String(e) })),
            lost.then(() => null),
        ]);
        // The role can fail a moment before the end of its session is known.
        if (res && !res.ok && !gone) await Promise.race([lost, Bun.sleep(1_000)]);
        if (!gone && res) return { session, ...res };
        if (o.stopped() || relogs >= (o.limit ?? TANK_RELOGS)) return { session, ok: false, detail: `connection lost after ${relogs} new logins` };
        session = await o.relog(session);
        console.log(`TANK_RELOG n=${relogs + 1}`);
    }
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
            memo,
        }),
        relog: session => relogSession(session),
        stopped: () => stopped,
    });
    await finish([res.session], res.ok || stopped, res.detail);
}

if (import.meta.main) {
    runCompanionMain(process.argv.slice(2)).catch(err => {
        console.log(`RESULT fail ${String(err instanceof Error ? err.message : err)}`);
        process.exit(1);
    });
}
