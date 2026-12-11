// The Underground Pass ledge (upass_ledge, 2374,9639-9644). The bot operates it from the east (LEDGE_STAND): from
// x < 2374 the server refuses with "You can't do that from here." A failed Agility roll moves the bot one tile west
// into the rat pit (upass_obstacles.rs2:246-280). The pit tiles are x 2369-2373, z 9640-9644, and the pit joins the
// corridor outside the cell (sdk/collision-data.json), not the ledge side.
export const LEDGE_STAND = { x: 2375, z: 9644 };
export const LEDGE_ATTEMPTS = 5;
export const inRatPit = (x: number, z: number): boolean => x >= 2369 && x <= 2373 && z >= 9640 && z <= 9644;
