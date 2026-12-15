import { waitUntil } from '../../../core/src/ticks';
import { RUNE_ALTARS } from '../runecraft/altars';
import type { Session } from './types';

export function earthPortal(s: Session, over: () => boolean, check: () => void) {
    const earth = RUNE_ALTARS.find(a => a.name === 'earth')!;
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const insideEarth = () => {
        const p = pos();
        return !!p && p.level === 0 && p.worldX >= 2645 && p.worldX <= 2670 && p.worldZ >= 4820 && p.worldZ <= 4845;
    };
    // The Earth exit in runecraft.dbrow has one destination and zero search radius.
    const arrived = () => {
        const p = pos();
        return !!p && p.level === earth.outside.level &&
            p.worldX === earth.outside.x && p.worldZ === earth.outside.z;
    };
    const portal = () => st()?.nearbyLocs.find(l => l.id === earth.portal && l.optionsWithIndex.some(o => o.opIndex === 1 && /^use$/i.test(o.text)));
    // Normal production and its finally block share the same budget until landing.
    let attempts = 0;
    let retryAt = -1;
    const exitEarth = async () => {
        check();
        if (arrived()) return;
        if (attempts >= 3 || s.tick() < retryAt) throw Error('earth exit unobserved');
        const p = portal();
        if (!p) throw Error('earth exit portal unobserved');
        const edges = [{ x: p.x, z: p.z + 1 }, { x: p.x + 1, z: p.z }, { x: p.x, z: p.z - 1 }, { x: p.x - 1, z: p.z }];
        const edge = edges.find(t => pos()?.worldX === t.x && pos()?.worldZ === t.z)
            ?? edges.find(t => s.sdk.findPath(t.x, t.z).reachedDestination === true);
        if (!edge) throw Error('earth exit face unavailable');
        const atEdge = () => insideEarth() && pos()?.worldX === edge.x && pos()?.worldZ === edge.z;
        if (!atEdge()) await s.bot.walkTo(edge.x, edge.z, 0, { timeout: 10000 });
        while (true) {
            check();
            if (arrived()) {
                attempts = 0;
                retryAt = -1;
                return;
            }
            if (attempts >= 3 || s.tick() < retryAt) throw Error('earth exit unobserved');
            const current = portal();
            if (!atEdge() || current?.x !== p.x || current.z !== p.z) throw Error('earth exit face unobserved');
            attempts++;
            const sentAt = s.tick();
            retryAt = sentAt + 20;
            const reply = await s.sdk.sendInteractLoc(p.x, p.z, p.id, 1);
            // A refusal can still coincide with a late arrival. Observe a fresh tick before retrying.
            if (!reply.success) retryAt = sentAt + 1;
            await waitUntil(s, () => over() || arrived() || s.tick() >= retryAt, { timeoutTicks: 20 });
        }
    };
    return { insideEarth, exitEarth };
}
