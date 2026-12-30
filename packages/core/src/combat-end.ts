// The end step of a combat worker. A run that ends while a monster still fights the account cannot log out: the server
// takes no logout for 16 ticks after each hit (logout.ts). The session then ends with no confirmed logout, and the
// account keeps its fleet claim until an authenticated recovery (fleet-trade-claim.ts releaseAfterLogout).
// The step: leave the ground on which the monsters keep a target, wait until no hit landed for the logout window, then
// press logout until the server confirms it. The ground comes from the content data (danger.ts loadRoamers and
// loadHunters), so a new site needs no tile list.
import type { Session } from './inprocess';
import { logout } from './logout';
import { waitUntil } from './ticks';
import { deathRecoveryOf, finish, logoutAdapter } from './bot';
import {
    LOGOUT_QUIET_TICKS,
    leaveCombat,
    type CombatLeave,
    type EatPolicy,
    type EndEater,
} from './combat-leave';

export {
    LOGOUT_QUIET_TICKS,
    RETALIATE_OFF,
    RETALIATE_ON,
    awaitLogoutQuiet,
    combatSquares,
    crossesWildernessCeiling,
    inWilderness,
    leaveCombat,
    logoutQuiet,
    nearestSafeTile,
    outside,
    safeCandidates,
    startEndEater,
    type CombatLeave,
    type EatPolicy,
    type EndEater,
    type LeaveDeps,
    type Square,
} from './combat-leave';

// Presses logout until the server confirms it: `tries` windows of `windowMs` each. A window that ends with no answer
// is a logout that the server did not take, so the next window waits for the logout window first.
export async function confirmedLogout(s: Session, o: {
    tries?: number; windowMs?: number; press?: typeof logout; quietTicks?: number;
    onAttack?: { targeted: () => boolean; escape: () => Promise<void> };
} = {}): Promise<{ out: string; tries: number }> {
    const press = o.press ?? logout, max = o.tries ?? 3, adapter = logoutAdapter(s);
    let out = 'timeout', tries = 0;
    while (tries < max) {
        tries++;
        // Two recoveries between windows: the first one can end within reach of another attacker. The remaining attempts
        // only wait for the server.
        const recover = tries <= 2 && tries < max ? o.onAttack : undefined;
        out = await press(adapter, o.windowMs ?? 15_000, { interrupt: recover?.targeted }).catch(e => `error ${String(e)}`);
        if (out === 'interrupted' && recover) {
            await recover.escape();
            continue;
        }
        if (out !== 'timeout') break;
        if (tries < max) await waitUntil(s, () => !s.sdk.getState()?.player?.combat?.inCombat, { timeoutTicks: o.quietTicks ?? LOGOUT_QUIET_TICKS });
    }
    s.lifecycle?.record('logout', out);
    return { out, tries };
}

// finish() for a combat worker: the end step first, then the settlement with a logout that is pressed until it is
// confirmed. The RESULT line ends with the ticks of the end step and the result of the logout.
// The step has a limit and no stop: at most 2 walks of 120 ticks and 2 waits of 60 ticks, then 3 logout windows of
// 15 s. A stop file or a lost lease that comes in that time does not end it sooner.
export async function finishCombat(s: Session, ok: boolean, detail: string | ((ok: boolean) => string),
    deps: EatPolicy & { leave?: typeof leaveCombat; logout?: typeof confirmedLogout; finish?: typeof finish; recovery?: typeof deathRecoveryOf } = {}): Promise<never> {
    let end: CombatLeave, eater: EndEater | undefined;
    try {
        // A death recovery walks the account by itself (bot.ts): the end step starts after it.
        await (deps.recovery ?? deathRecoveryOf)(s);
        // An account under attack keeps its eater through the logout windows too: the server takes no logout for 16
        // ticks after each hit, and the logout presses for up to 3 windows of 15 s.
        end = await (deps.leave ?? leaveCombat)(s, { food: deps.food, eatAt: deps.eatAt, keepEater: e => { eater = e; } });
    } catch (error) { end = { underAttack: true, left: false, quiet: false, ticks: 0, moves: 0, tiles: 0, eats: 0, detail: String(error).slice(0, 120) }; }
    let logged = { out: 'none', tries: 0 };
    return (deps.finish ?? finish)([s], ok, okNow => `${typeof detail === 'function' ? detail(okNow) : detail} ${combatEndText(eater ? { ...end, eats: eater.eats() } : end, logged)}`,
        { logout: async session => { try { logged = await (deps.logout ?? confirmedLogout)(session); } finally { eater?.stop(); } return logged.out; } });
}
export const combatEndText = (end: CombatLeave, logged: { out: string; tries: number }) =>
    `endTicks=${end.ticks} endUnderAttack=${end.underAttack} endLeft=${end.left} endQuiet=${end.quiet} endTiles=${end.tiles} endEats=${end.eats}${end.detail ? ` endDetail=${JSON.stringify(end.detail)}` : ''} logout=${logged.out === 'logged-out' ? 'confirmed' : logged.out} logoutTries=${logged.tries}`;
