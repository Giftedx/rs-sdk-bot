// No PvP combat XP on an Iron Man stage.
//
// The server ends Iron Man status for good past 10,000 PvP combat XP (rs-sdk IRONMAN_PVP_XP_LIMIT_TENTHS, about 75
// damage at 25x). The route never attacks a player, so the XP can come only from auto-retaliate against a player who
// attacks the account in the Wilderness. In the Wilderness the account keeps auto-retaliate off. It turns it on again
// after it leaves, if it was on before.
// It imports no session module: the login attaches it (inprocess/connect.ts), so an import of inprocess.ts here would
// close an import cycle.
import { inWilderness, RETALIATE_OFF, RETALIATE_ON } from './retaliate';

/** The parts of a session the guard uses (inprocess/types.ts Session). */
export interface RetaliateSession {
    sdk: { getState(): unknown };
    tick(): number;
    onTick(cb: () => void): () => void;
    direct(action: { type: 'clickComponent'; componentId: number; reason: string }): Promise<unknown>;
}

export const RETALIATE_RESEND_TICKS = 5;

/** The click to send this tick, or null. `turnedOff` is true when this guard turned auto-retaliate off. */
export function retaliateClick(
    at: { x: number; z: number } | undefined,
    enabled: boolean | undefined,
    turnedOff: boolean,
): { componentId: number; turnedOff: boolean } | null {
    if (!at || enabled === undefined) return null;
    if (inWilderness(at)) return enabled ? { componentId: RETALIATE_OFF, turnedOff: true } : null;
    return turnedOff && !enabled ? { componentId: RETALIATE_ON, turnedOff: false } : null;
}

const guarded = new WeakSet<object>();

/**
 * One guard per session: the login attaches it to each session of a protected account (inprocess/connect.ts), and a
 * second attach (the live runner's) returns a function that does nothing.
 */
export function attachIronmanRetaliateGuard(
    s: RetaliateSession,
    log: (line: string) => void = line => console.log(line),
): () => void {
    if (guarded.has(s)) return () => {};
    guarded.add(s);
    let turnedOff = false;
    let lastClick = -Infinity;
    const off = s.onTick(() => {
        const st = s.sdk.getState() as any;
        const p = st?.player;
        const click = retaliateClick(p ? { x: p.worldX, z: p.worldZ } : undefined, st?.autoRetaliateEnabled, turnedOff);
        if (!click || s.tick() - lastClick < RETALIATE_RESEND_TICKS) return;
        lastClick = s.tick();
        turnedOff = click.turnedOff;
        log(`IRONMAN_RETALIATE ${click.componentId === RETALIATE_OFF ? 'off' : 'on'} at=${p.worldX},${p.worldZ}`);
        void s.direct({ type: 'clickComponent', componentId: click.componentId, reason: 'Iron Man: no PvP XP' }).catch(() => undefined);
    });
    return () => {
        off();
        guarded.delete(s);
    };
}
