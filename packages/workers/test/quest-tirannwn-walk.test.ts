import { describe, expect, test } from 'bun:test';
import { DIRECT_COLLISION_MASKS as M } from '../../core/src/wasm-grid';
import { loadCollision } from '../../knowledge/src/loc-reach';
import { planTirannwn, TIRANNWN_TRAPS, tirannwnWalker, type CanStep, type TirannwnQuest } from '../src/quest/tirannwn-walk';

const trap = (x: number, z: number): boolean => TIRANNWN_TRAPS.has(x * 16384 + z);

/** The ground floor of Tirannwn from the collision export, with the step rule of canTravelDirect. */
function tirannwnSteps(): CanStep {
    const grid = loadCollision(new Set([0]))!;
    const f = (x: number, z: number) => grid.at(x, z, 0);
    const w = (dx: number) => dx < 0 ? M.BLOCK_WEST : M.BLOCK_EAST, n = (dz: number) => dz < 0 ? M.BLOCK_SOUTH : M.BLOCK_NORTH;
    const corner = (dx: number, dz: number) => dz < 0 ? (dx < 0 ? M.BLOCK_SOUTH_WEST : M.BLOCK_SOUTH_EAST) : dx < 0 ? M.BLOCK_NORTH_WEST : M.BLOCK_NORTH_EAST;
    return (x, z, dx, dz) => dz === 0 ? !(f(x + dx, z) & w(dx)) : dx === 0 ? !(f(x, z + dz) & n(dz))
        : !(f(x + dx, z + dz) & corner(dx, dz)) && !(f(x + dx, z) & w(dx)) && !(f(x, z + dz) & n(dz));
}

describe('Tirannwn legs', () => {
    const can = tirannwnSteps();
    const south = { x: 2385, z: 3332 }, camp = { x: 2290, z: 3146 };

    test('the way from the Arandar gate to the first elf camp passes every crossing once', () => {
        const leg = planTirannwn(can, south, camp)!;
        expect(leg.split(' ').filter(t => /^[A-Z]:/.test(t))).toEqual([
            'W:2294,3243:2294,3245>2294,3242', 'L:2290,3238:2290,3239>2290,3232',
            'C:2302,3223:2303,3225>2303,3222', 'C:2302,3220:2303,3222>2303,3219', 'C:2302,3217:2303,3219>2303,3216', 'C:2302,3214:2303,3216>2303,3213',
            'J:2267,3204:2267,3205>2267,3201', 'C:2266,3191:2265,3192>2268,3192', 'C:2269,3191:2268,3192>2271,3192', 'C:2272,3191:2271,3192>2274,3192',
            'W:2285,3188:2284,3188>2287,3188',
        ]);
    });

    test('no waypoint lies on a trap tile or farther than one click from the one before it', () => {
        for (const from of [south, { x: 2303, z: 3213 }, { x: 2206, z: 3158 }]) {
            let at = from;
            for (const tok of planTirannwn(can, from, camp)!.split(' ')) {
                const [x, z] = (tok.match(/(\d+),(\d+)$/) ?? []).slice(1).map(Number) as [number, number];
                expect(trap(x, z)).toBe(false);
                expect(Math.max(Math.abs(x - at.x), Math.abs(z - at.z))).toBeLessThanOrEqual(18);
                at = { x, z };
            }
            expect(Math.max(Math.abs(at.x - camp.x), Math.abs(at.z - camp.z))).toBeLessThanOrEqual(1);
        }
    });

    test('a bot at the goal has no leg, and a tile outside has no way', () => {
        expect(planTirannwn(can, camp, camp)).toBe('');
        expect(planTirannwn(can, { x: 2385, z: 3336 }, camp)).toBeUndefined();
    });
});

/** A server that moves the player where it is told, and holds it for `delay` ticks after a crossing. */
function world(x: number, z: number, delay: number, fallAt?: string) {
    const log: string[] = [];
    let tick = 0, pos = { worldX: x, worldZ: z }, freeAt = 0, falls = fallAt ? 1 : 0;
    const delayed = () => tick < freeAt;
    const q: TirannwnQuest = {
        s: { direct: async (a: { x: number; z: number }) => { log.push(`walk ${a.x},${a.z}${delayed() ? ' refused' : ''}`); if (!delayed()) pos = { worldX: a.x, worldZ: a.z }; } },
        st: () => ({ player: { delayed: delayed() } }), pos: () => pos, lvl: () => 0, T: () => tick, stats: { retries: 0, walkTicks: 0 },
        findLoc: () => undefined,
        opLoc: async (l: { id: number; x: number; z: number }) => {
            log.push(`op ${l.id} ${l.x},${l.z}`);
            if (l.id === 3927) pos = { worldX: 2267, worldZ: 3205 };
            else if (`${l.x},${l.z}` === fallAt && falls-- > 0) pos = { worldX: 2354, worldZ: 9657 };
            else pos = { worldX: 2267, worldZ: 3201 };
            freeAt = tick + delay;
        },
        guard: async () => {}, fail: async why => { throw Error(why); }, dialogOpen: () => false,
        step: async (_label, send, ok) => { await send(); expect(ok()).toBe(true); },
        waitTicks: async n => { tick += n; },
        waitUntil: async (f, ticks) => { for (let i = 0; i < ticks && !f(); i++) tick++; return f(); },
    };
    return { q, log };
}

describe('Tirannwn walker', () => {
    test('the walk after a crossing waits until the server lets the player go', async () => {
        const { q, log } = world(2267, 3205, 5);
        await tirannwnWalker(q).walkLeg('leg', 'J:2267,3204:2267,3205>2267,3201 2266,3192');
        expect(log).toEqual(['op 3925 2267,3204', 'walk 2266,3192']);
    });

    test('a fall into the pit is climbed out of, and the jump is made again', async () => {
        const { q, log } = world(2267, 3205, 0, '2267,3204');
        await tirannwnWalker(q).walkLeg('leg', 'J:2267,3204:2267,3205>2267,3201');
        expect(log).toEqual(['op 3925 2267,3204', 'op 3927 2354,9657', 'op 3925 2267,3204']);
    });

    test('a log that the client does not list is clicked with the id of the server map', async () => {
        const { q, log } = world(2290, 3239, 0);
        await tirannwnWalker(q).walkLeg('leg', 'L:2290,3238:2290,3239>2267,3201').catch(() => {});
        expect(log[0]).toBe('op 3933 2290,3238');
    });
});
