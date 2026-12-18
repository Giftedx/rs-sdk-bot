// The auto-retaliate buttons and the Wilderness test. A leaf module: the login (inprocess/connect.ts) reaches it
// through ironman-pvp.ts, so it imports nothing.

// The interface buttons of auto-retaliate (combat tab): 150 on, 151 off. A monster that still fights holds an account
// with auto-retaliate on in place to hit back (scripts/gather-combat.ts leave), so the walk out turns it off.
export const RETALIATE_ON = 150, RETALIATE_OFF = 151;

// Surface Wilderness (z 3520..6399) and Edgeville Dungeon Wilderness north of the gate (z 9918..12799).
export const inWilderness = (t: { x: number; z: number }): boolean =>
    t.x >= 2944 && t.x < 3392 && ((t.z >= 3520 && t.z < 6400) || (t.z >= 9918 && t.z < 12800));
