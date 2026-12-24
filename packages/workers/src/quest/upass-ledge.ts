// The Underground Pass ledge (upass_ledge, 2374,9639-9644). The bot operates it from the east (LEDGE_STAND): from
// x < 2374 the server refuses with "You can't do that from here." A failed Agility roll moves the bot one tile west
// into the rat pit (upass_obstacles.rs2:246-280). The pit tiles are x 2369-2373, z 9640-9644, and the pit joins the
// corridor outside the cell (sdk/collision-data.json), not the ledge side.
export const LEDGE_STAND = { x: 2375, z: 9644 };
export const LEDGE_ATTEMPTS = 5;
export const inRatPit = (x: number, z: number): boolean => x >= 2369 && x <= 2373 && z >= 9640 && z <= 9644;

// The three broken bridges from the skull door to Iban's temple, in the order of the way in, each with its approach tile.
// A failed Agility roll drops the bot into the dwarves' cave on level 0 (2335,9821 or 2333,9866, upass_obstacles.rs2
// upass_cross_bridge) and takes a quarter of its Hitpoints and 4. The tunnel up by Kalrag lands at 2113,4729, before the
// first bridge, so a fall starts the bridges again. Bench: extra:regicide-bridge-fall.
export const TEMPLE_BRIDGES = [
    { name: 'north', x: 2121, z: 4686, from: { x: 2120, z: 4686 } },
    { name: 'temple 1', x: 2162, z: 4663, from: { x: 2162, z: 4666 } },
    { name: 'temple 2', x: 2161, z: 4654, from: { x: 2161, z: 4657 } },
] as const;
export type TempleBridge = (typeof TEMPLE_BRIDGES)[number];
export const FALL_TUNNEL = { id: 3223, x: 2304, z: 9915, from: { x: 2305, z: 9915 } } as const;
export const BRIDGE_FALLS = 6;

/** Crosses the three bridges. `cross` ends on the far side or after a fall, and `climb` ends at the top of FALL_TUNNEL. */
export async function crossTempleBridges(ops: {
    cross(bridge: TempleBridge): Promise<void>;
    fell(): boolean;
    climb(fall: number): Promise<void>;
}): Promise<number> {
    let falls = 0;
    for (let i = 0; i < TEMPLE_BRIDGES.length;) {
        await ops.cross(TEMPLE_BRIDGES[i]!);
        if (!ops.fell()) { i++; continue; }
        console.log(`BRIDGE fell ${TEMPLE_BRIDGES[i]!.name} fall ${++falls}`);
        if (falls >= BRIDGE_FALLS) throw Error(`Underground Pass: ${falls} falls from the temple bridges`);
        await ops.climb(falls);
        i = 0;
    }
    return falls;
}
