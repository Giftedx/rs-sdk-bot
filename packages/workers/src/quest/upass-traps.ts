// upass_obstacles.rs2 checks the landing tile once per tick. Alternate the
// parity of the run in the gaps between trigger columns (m37_151 and
// m38_151). Reversing the same stops lands on the traps in the other direction.
const stops = {
    west: [[2444, 9677], [2441, 9677], [2436, 9676], [2433, 9676], [2425, 9676]],
    east: [[2429, 9676], [2434, 9676], [2439, 9677], [2442, 9677], [2444, 9677]],
    north: [[2418, 9680]],
    orb2: [[2409, 9674], [2402, 9675], [2394, 9676]],
    orb3: [[2395, 9677], [2400, 9675], [2403, 9675]],
    blood: [[2407, 9719], [2405, 9719]],
} as const;

// walkPath can skip intermediate waypoints even with zero tolerance.
// Each stop must be the final destination of its own movement command.
export async function crossPassTraps(
    walk: (label: string, points: Array<{ x: number; z: number; tol: number }>) => Promise<void>,
    ...legs: Array<keyof typeof stops>
) {
    for (const leg of legs) for (const [x, z] of stops[leg]) {
        await walk(`pass traps ${leg} ${x},${z}`, [{ x, z, tol: 0 }]);
    }
}
