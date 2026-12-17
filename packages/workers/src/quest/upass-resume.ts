// Where an Underground Pass run goes on after a stop inside the pass. The journal shows the bridge line for every
// %upass value from 2 to 9 (upass_journal.rs2), so the journal stage is 2 for most of the quest. The tile and the
// quest items that the account holds name the block of scripts/generated/quest-upass.ts that can go on from there.
// Server truth: vendor/rs-sdk/server/content/scripts/quests/quest_upass/scripts/*.rs2.

// The blocks of quest-upass.ts, in order. The quest sweep starts the script at an index of this list.
export const UPASS_STAGES = [
    'start', 'koftik', 'cave', 'bridge', 'grid', 'orbs', 'area2', 'paladins', 'main', 'witch', 'demons', 'lower', 'dove',
    'temple', 'altar', 'out', 'lathas',
] as const;
export type UpassStage = (typeof UPASS_STAGES)[number];

export const UPASS_ITEM = { doll: 1492, staff: 1409, zamrobetop: 1035, zamrobebottom: 1033, gauntlets: 1495, dove: 1496 } as const;

type Tile = { readonly x: number; readonly z: number; readonly level: number };
const inBox = (t: Tile, level: number, x0: number, x1: number, z0: number, z1: number): boolean =>
    t.level === level && t.x >= x0 && t.x <= x1 && t.z >= z0 && t.z <= z1;

// The dwarves' cave below the main cavern: the tunnel down lands at 2336,9794 and 2305,9915 (quest_upass.rs2
// cavewalltunnel_upass_down), a fall from a broken bridge at 2335,9821 or 2333,9866 (upass_obstacles.rs2
// upass_cross_bridge); Klank 2323,9803, the tomb 2356,9800, Kalrag 2356,9908.
export const inUpassLower = (t: Tile): boolean => inBox(t, 0, 2290, 2370, 9780, 9930);
// The main cavern (level 1): the skull door lands at 2173,4725 and the tunnels up at 2150,4546 and 2113,4729.
export const inUpassMain = (t: Tile): boolean => inBox(t, 1, 2100, 2200, 4530, 4740);
// The temple side of the two temple bridges: bridge 1 (2162,4663) lands at z 4662 and bridge 2 (2161,4654) at z 4653.
export const inUpassTempleSide = (t: Tile): boolean => inBox(t, 1, 2125, 2175, 4636, 4662);
// Inside the temple: the door (2143,4647) puts the bot west of x 2143 (quest_upass.rs2 open_iban_door).
export const inUpassTemple = (t: Tile): boolean => inBox(t, 1, 2125, 2142, 4636, 4658);
// North of the temple bridges: the island of the tunnel up from Kalrag (2113,4729) and the dove cage (2134,4702).
export const inUpassNorth = (t: Tile): boolean => inUpassMain(t) && t.z >= 4663;
// The skull door landing (2173,4725) and the way south from it, east of the dove cage.
export const inUpassSkullLanding = (t: Tile): boolean => inBox(t, 1, 2160, 2190, 4710, 4740);
// The witch's room and the corridor outside it, where the demons block starts: the chest at 2157,4564, the corridor at
// 2159,4569 (kardia.rs2). Other tiles of the south of the main cavern lie across broken bridges from it.
export const inUpassWitchRoom = (t: Tile): boolean => inBox(t, 1, 2150, 2160, 4560, 4575);
// The upper cave and the cells below the well (level 0): the entrance lands at 2494,9716, Iban's death throws the bot
// to 2482,9607, and Koftik waits at 2443,9607.
export const inUpassUpper = (t: Tile): boolean => inBox(t, 0, 2365, 2500, 9590, 9735);

/**
 * The block of quest-upass.ts that goes on where the account stands, from the tile and the items that it holds
 * (pack and worn), or undefined when no block can go on there. Only journal stage 2 (%upass 2-9) reads the tile.
 * - Iban's staff: Iban is dead (%upass 9, the altar adds the staff). In the upper cave Koftik leads the bot out; from
 *   any other tile the bot walks to King Lathas.
 * - The doll (%upass 7 or 8): the area names the block. The script searches the doll and skips the parts done. The
 *   south of the main cavern away from the witch's room has no block that starts there.
 * - No doll in the dwarves' cave or at the skull door landing: %upass 5 or 6, the talk to Nilhoof and on.
 */
export function upassInPlace(stage: number, here: Tile, held: (id: number) => number): UpassStage | undefined {
    if (stage !== 2) return undefined;
    if (held(UPASS_ITEM.staff) > 0) return inUpassUpper(here) ? 'out' : 'lathas';
    if (held(UPASS_ITEM.doll) > 0) {
        if (inUpassTemple(here) && held(UPASS_ITEM.zamrobetop) > 0 && held(UPASS_ITEM.zamrobebottom) > 0) return 'altar';
        if (inUpassTempleSide(here)) return 'temple';
        if (inUpassNorth(here)) return 'dove';
        if (inUpassLower(here)) return 'lower';
        if (inUpassWitchRoom(here)) return 'demons';
        return undefined;
    }
    if (inUpassLower(here) || inUpassSkullLanding(here)) return 'main';
    return undefined;
}

export type DollPart = 'blood' | 'dove' | 'ashes' | 'shadow';

// The parts that "Search" on the doll names (quest_upass.rs2 [opheld1,ibandoll]): one line for each part rubbed in.
export function dollParts(lines: readonly string[]): Set<DollPart> {
    const parts = new Set<DollPart>();
    for (const line of lines) {
        if (/Blood has been smeared onto the doll/i.test(line)) parts.add('blood');
        if (/Crushed bones have been spread onto the doll/i.test(line)) parts.add('dove');
        if (/Burnt ash has been smeared onto the doll/i.test(line)) parts.add('ashes');
        if (/Dark liquid has been smeared onto the doll/i.test(line)) parts.add('shadow');
    }
    return parts;
}
