// Where an Underground Pass run goes on after a stop. The journal names %upass (resume.ts upassJournalStage), and the
// tile and the quest items that the account holds name the block of scripts/generated/quest-upass.ts that goes on there.
// Server truth: vendor/rs-sdk/server/content/scripts/quests/quest_upass/scripts/*.rs2.
import { BRIDGE_BOWS } from './upass-bow';
import type { PassBridge } from './upass-ledge';

// The blocks of quest-upass.ts, in order. The quest sweep starts the script at an index of this list.
export const UPASS_STAGES = [
    'start', 'koftik', 'cave', 'bridge', 'swing', 'grid', 'orbs', 'area2', 'paladins', 'main', 'witch', 'demons', 'lower', 'dove',
    'temple', 'altar', 'out', 'lathas',
] as const;
export type UpassStage = (typeof UPASS_STAGES)[number];
// A second crossing of the pass at that %upass value: the obstacles again, and no work that is done (the orbs, the unicorn,
// the well of the paladins, Nilhoof). It starts at the tile inside the pass, or at the city. 7 is 7 and 8.
export const UPASS_AGAIN = ['again 2', 'again 3', 'again 4', 'again 5', 'again 6', 'again 7'] as const;
export const UPASS_ENTRIES = [...UPASS_STAGES, ...UPASS_AGAIN] as const;
export type UpassEntry = (typeof UPASS_ENTRIES)[number];
/** The %upass value of a second crossing, or undefined for a block. */
export const againStage = (entry: UpassEntry): number | undefined => entry.startsWith('again ') ? Number(entry.slice(6)) : undefined;

export const UPASS_ITEM = { doll: 1492, staff: 1409, zamrobetop: 1035, zamrobebottom: 1033, gauntlets: 1495, dove: 1496, horn: 1487, spade: 952, rope: 954 } as const;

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

// The parts of the upper cave at %upass 2-4, in the order of the run. Each box holds the tiles of one walk area of the
// static server maps and no tile of another (a flood fill of the SDK collision data, vendor/rs-sdk/sdk/pathfinding.ts,
// with the step rule of packages/core/src/reach.ts canStepLocal): the obstacle between two areas is a one-way move.
// A tile of a box set is in one of its boxes.
type Box = readonly [x0: number, x1: number, z0: number, z1: number];
const inBoxes = (t: Tile, boxes: readonly Box[], level = 0): boolean => boxes.some(([x0, x1, z0, z1]) => inBox(t, level, x0, x1, z0, z1));
// The rim of the main cavern (level 1), one walk area: the skull door landing (2173,4725), the tunnel down to the dwarves
// (2150,4546) and the near ends of the bridges to the witch and to the north. No box reaches a far end of a bridge.
const RIM_BOXES: readonly Box[] = [
    [2113, 2117, 4545, 4734], [2118, 2175, 4545, 4549], [2166, 2175, 4550, 4552], [2168, 2175, 4553, 4555], [2171, 2175, 4556, 4584],
    [2169, 2170, 4581, 4584], [2159, 2168, 4582, 4582], [2170, 2175, 4585, 4734], [2167, 2169, 4609, 4617], [2167, 2169, 4624, 4632],
    [2166, 2169, 4639, 4653], [2168, 2169, 4667, 4676], [2118, 2175, 4730, 4734],
];
export const inUpassRim = (t: Tile): boolean => inUpassSkullLanding(t) || inBoxes(t, RIM_BOXES, 1);
// %upass 2 before the spike grid: the bridge landing and the swing rope stand (2462,9699); east of the swing (2466,9699)
// before slide 4 (rockslide 2491,9691, z 9691 and up); between slide 4 and slide 5 (rockslide 2482,9679, x 2483 and up).
const SWING_BOXES: readonly Box[] = [[2429, 2444, 9689, 9726], [2445, 2463, 9689, 9708], [2433, 2441, 9686, 9688], [2464, 2495, 9691, 9707], [2483, 2495, 9670, 9690]];
export const inUpassSwing = (t: Tile): boolean => inBoxes(t, SWING_BOXES);
// %upass 2: the hand holds landing east of the spike grid (2477,9677, upass_grid.rs2:62-106) and slide 5's foot.
export const inUpassGridEast = (t: Tile): boolean => inBox(t, 0, 2477, 2481, 9670, 9685);
// %upass 2: west of the portcullis (the lever lands at 2464,9677): the four orbs, the furnace and the well.
const ORB_BOXES: readonly Box[] = [[2379, 2464, 9664, 9685], [2379, 2432, 9686, 9688], [2442, 2464, 9686, 9688], [2406, 2420, 9689, 9698]];
export const inUpassOrbs = (t: Tile): boolean => inBoxes(t, ORB_BOXES);
// %upass 3: the well lands at 2423,9660 in the corridor of the cells (the cell lock at 2393,9655); the rat pit below the
// ledge joins it (x 2369-2373).
export const inUpassCells = (t: Tile): boolean => inBoxes(t, [[2365, 2430, 9648, 9663], [2369, 2373, 9640, 9647]]);
// The cell itself, south of the lock: the lock is behind an account here, and the mud (2393,9650) is before it.
export const inUpassCellRoom = (t: Tile): boolean => inBox(t, 0, 2392, 2394, 9650, 9654);
// The tunnel under the mud (2392,9646) west to the ledge (2374,9644).
export const inUpassTunnel = (t: Tile): boolean => inBox(t, 0, 2374, 2395, 9640, 9647);
// Past the ledge (2374,9638) to cage door 1 (2380,9619).
export const inUpassPastLedge = (t: Tile): boolean => inBoxes(t, [[2365, 2380, 9615, 9639], [2381, 2392, 9621, 9639]]);
// Between cage door 1 and cage door 2 (2404,9620).
export const inUpassCageDoors = (t: Tile): boolean => inBoxes(t, [[2381, 2403, 9615, 9620], [2393, 2403, 9621, 9636]]);
// East of cage door 2 to the pipe (2417,9605).
export const inUpassPipeEast = (t: Tile): boolean => inBoxes(t, [[2415, 2432, 9598, 9614], [2404, 2432, 9615, 9646]]);
// West of the pipe: the unicorn's side. The boulder puts the bot west of x 2385; the smashed cage (2371,9603) and
// tunnel 2 (2375,9611) up to the paladins are there.
export const inUpassUnicorn = (t: Tile): boolean => inBox(t, 0, 2365, 2414, 9590, 9614);

// The step of the cells block (quest-upass.ts 'area2') where a stop there goes on, in the order of the run.
export const UPASS_AREA2_STEPS = ['cell', 'ledge', 'cage1', 'cage2', 'pipe', 'railing', 'horn'] as const;
export type UpassArea2Step = (typeof UPASS_AREA2_STEPS)[number];
export function upassArea2Step(t: Tile): UpassArea2Step | undefined {
    if (inUpassCells(t)) return 'cell';
    if (inUpassTunnel(t)) return 'ledge';
    if (inUpassPastLedge(t)) return 'cage1';
    if (inUpassCageDoors(t)) return 'cage2';
    if (inUpassPipeEast(t)) return 'pipe';
    if (inUpassUnicorn(t)) return t.x >= 2385 ? 'railing' : 'horn';
    return undefined;
}

// A crossing of the finished pass from West Ardougne to Tirannwn (quest-regicide.ts), step by step. A step starts in the
// walk area where the one before it lands, so the tile names the step.
export const PASS_STEPS = [
    'city', 'slide 1', 'slide 2', 'slide 3', 'bridge', 'swing', 'slide 4', 'slide 5', 'grid', 'well', 'cell', 'ledge', 'cage 1', 'cage 2', 'pipe',
    'unicorn', 'skull', 'north', 'temple 1', 'temple 2', 'temple', 'voyage', 'exit',
] as const;
export type PassStep = (typeof PASS_STEPS)[number];
/** True while a crossing that goes on at `from` still has the step `step` before it. */
export const passTakes = (from: PassStep, step: PassStep): boolean => PASS_STEPS.indexOf(from) <= PASS_STEPS.indexOf(step);

const ENTRANCE: readonly Box[] = [[2467, 2500, 9716, 9720], [2469, 2500, 9710, 9715], [2478, 2500, 9721, 9726]];
const PAST_SLIDE_1: readonly Box[] = [[2468, 2477, 9721, 9726]];
const PAST_SLIDE_2: readonly Box[] = [[2460, 2467, 9720, 9726]];
const KOFTIK_SIDE: readonly Box[] = [[2445, 2459, 9709, 9726], [2460, 2466, 9709, 9719], [2467, 2468, 9709, 9715]];
// The spike grid: slide 5 lands east of it, and a fall ends in the pit by 2395,9559, whose hand hold leads back there.
const GRID: readonly Box[] = [[2465, 2482, 9670, 9685], [2393, 2399, 9555, 9564]];
// The unicorn's door lands at 2371,9666. North of the well the halls of the paladins reach east to x 2428.
const PALADINS: readonly Box[] = [[2365, 2378, 9664, 9688], [2365, 2405, 9689, 9698], [2365, 2430, 9699, 9730]];
const AREA2_STEP: Readonly<Record<UpassArea2Step, PassStep>> = { cell: 'cell', ledge: 'ledge', cage1: 'cage 1', cage2: 'cage 2', pipe: 'pipe', railing: 'unicorn', horn: 'unicorn' };

/**
 * The step where a crossing goes on from the tile `t`, or undefined outside the pass. In the dwarves' cave (a fall from a
 * bridge) and in the main cavern before the temple bridges it is 'north': the tunnel up leads there.
 */
export function passStep(t: Tile): PassStep | undefined {
    if (t.level === 1) {
        if (inBox(t, 1, 2000, 2020, 4705, 4720)) return 'voyage';
        if (inBox(t, 1, 2143, 2164, 4636, 4654)) return 'temple';
        if (inBox(t, 1, 2158, 2164, 4655, 4662)) return 'temple 2';
        if (inBox(t, 1, 2126, 2166, 4664, 4716) || inBox(t, 1, 2124, 2125, 4684, 4688)) return 'temple 1';
        return inUpassMain(t) && !inUpassTemple(t) ? 'north' : undefined;
    }
    if (inUpassLower(t)) return 'north';
    if (inBox(t, 0, 2310, 2355, 9610, 9640)) return 'exit';
    if (inBoxes(t, ENTRANCE)) return 'slide 1';
    if (inBoxes(t, PAST_SLIDE_1)) return 'slide 2';
    if (inBoxes(t, PAST_SLIDE_2)) return 'slide 3';
    if (inBoxes(t, KOFTIK_SIDE)) return 'bridge';
    if (inUpassSwing(t)) return t.x <= 2463 ? 'swing' : t.z >= 9691 ? 'slide 4' : 'slide 5';
    if (inBoxes(t, GRID)) return 'grid';
    if (inUpassOrbs(t)) return 'well';
    const step = upassArea2Step(t);
    if (step !== undefined) return AREA2_STEP[step];
    return inBoxes(t, PALADINS) ? 'skull' : undefined;
}

// The parts of the main cavern across the broken bridges south of the hub, each named by the bridge that ends there
// (upass-ledge.ts PASS_BRIDGES). Boxes as above: each tile of a part is in one of its boxes, and no tile of another part.
const ISLANDS: Partial<Record<PassBridge, readonly Box[]>> = {
    witch: [[2147, 2152, 4567, 4584], [2150, 2152, 4562, 4565], [2150, 2150, 4566, 4566], [2151, 2160, 4553, 4564], [2153, 2160, 4568, 4572], [2153, 2155, 4581, 4584], [2158, 2170, 4563, 4567]],
    cat: [[2119, 2145, 4592, 4604], [2130, 2133, 4591, 4591], [2139, 2146, 4565, 4591]],
    'west 1': [[2123, 2127, 4585, 4591]],
    'west 2': [[2120, 2126, 4559, 4581]],
    demons: [[2129, 2141, 4552, 4579], [2142, 2142, 4556, 4561]],
};
export const passIsland = (t: Tile): PassBridge | undefined => (Object.keys(ISLANDS) as PassBridge[]).find(name => inBoxes(t, ISLANDS[name]!, 1));
// The witch's room behind her door (2158,4566).
export const inUpassWitchCell = (t: Tile): boolean => inBox(t, 1, 2151, 2157, 4565, 4567);

/**
 * The block of quest-upass.ts that goes on where the account stands, from the tile and the items that it holds
 * (pack and worn), or undefined when no block can go on there. `stage` is a journal stage from 2 to 9. Only upassEntry
 * compares the block with the stage.
 * - Iban's staff: Iban is dead (%upass 9, the altar adds the staff). In the upper cave Koftik leads the bot out; from
 *   any other tile the bot walks to King Lathas.
 * - The doll (%upass 7 or 8): the area names the block. The script searches the doll and skips the parts done. The
 *   south of the main cavern away from the witch's room has no block that starts there.
 * - No doll in the dwarves' cave or on the rim of the main cavern: %upass 5 or 6, the talk to Nilhoof and on. At 6 he
 *   says one page, and the run comes up the same tunnel again.
 * - The unicorn horn in the upper cave: %upass 4, the paladins (from the unicorn's side, tunnel 2 first).
 * - No horn below the well: %upass 3 or 4, the cells block from the step where the account stands. The mud and the
 *   rat pit need the spade.
 * - No horn west of the portcullis: %upass 2, the orbs (a burned orb comes again from its floor spawn, and the
 *   furnace sets its bit again, quest_upass.rs2 destroy_orboflight). East of the grid: the grid. Before the grid: the
 *   swing and the slides that are left. Benches: extra:sweep-upass-resume-swing, extra:sweep-upass-resume-orbs,
 *   extra:sweep-upass-resume-cages and extra:sweep-upass-resume-unicorn.
 */
export function upassInPlace(stage: number, here: Tile, held: (id: number) => number): UpassStage | undefined {
    if (stage < 2 || stage > 9) return undefined;
    if (held(UPASS_ITEM.staff) > 0) return inUpassUpper(here) ? 'out' : 'lathas';
    if (held(UPASS_ITEM.doll) > 0) {
        if (inUpassTemple(here) && held(UPASS_ITEM.zamrobetop) > 0 && held(UPASS_ITEM.zamrobebottom) > 0) return 'altar';
        if (inUpassTempleSide(here)) return 'temple';
        if (inUpassNorth(here)) return 'dove';
        if (inUpassLower(here)) return 'lower';
        if (inUpassWitchRoom(here)) return 'demons';
        return undefined;
    }
    if (inUpassLower(here) || inUpassRim(here)) return 'main';
    if (held(UPASS_ITEM.horn) > 0) return inUpassUpper(here) ? 'paladins' : undefined;
    const step = upassArea2Step(here);
    if (step !== undefined) return (step === 'cell' || step === 'ledge') && held(UPASS_ITEM.spade) === 0 ? undefined : 'area2';
    if (inUpassOrbs(here)) return 'orbs';
    if (inUpassGridEast(here)) return 'grid';
    // The rope swings the bot over (upass_obstacles.rs2:94-131).
    if (inUpassSwing(here)) return here.x <= 2463 && held(UPASS_ITEM.rope) === 0 ? undefined : 'swing';
    return undefined;
}

// The journal stages at which the work of a block is still to do. At any other stage the tile is on a second crossing.
const BLOCK_STAGES: Partial<Record<UpassStage, readonly number[]>> = {
    swing: [2], grid: [2], orbs: [2], area2: [3], paladins: [4], main: [5, 6], demons: [7], dove: [7], temple: [7, 8], altar: [7, 8],
    out: [9], lathas: [9],
};
// The items of the obstacles that are ahead: a bow, an iron arrow and the tinderbox for the guide rope, the rope for the swing
// and the spade for the mud.
const passKit = (from: PassStep, held: (id: number) => number): boolean =>
    (!passTakes(from, 'bridge') || (held(884) > 0 && held(590) > 0 && BRIDGE_BOWS.some(([id]) => held(id) > 0)))
    && (!passTakes(from, 'swing') || held(UPASS_ITEM.rope) > 0) && (!passTakes(from, 'cell') || held(UPASS_ITEM.spade) > 0);

/**
 * The index in UPASS_ENTRIES where a stop at journal stage 2 to 9 goes on with no bank pass, or undefined: the account is
 * outside the pass, or it lacks an item for an obstacle ahead. Benches: extra:sweep-upass-again-city-4,
 * extra:sweep-upass-again-city-7, extra:sweep-upass-again-cat and extra:sweep-upass-again-demons.
 */
export function upassEntry(stage: number, here: Tile, held: (id: number) => number): number | undefined {
    if (stage < 2 || stage > 9) return undefined;
    const block = upassInPlace(stage, here, held), step = passStep(here);
    const fits = block !== undefined && BLOCK_STAGES[block]?.includes(stage)
        && (block !== 'paladins' || step === 'skull' || step === 'unicorn') && (block !== 'dove' || step === 'temple 1');
    if (fits) return UPASS_ENTRIES.indexOf(block);
    if (stage === 9 && inUpassUpper(here)) return UPASS_ENTRIES.indexOf('out');
    if (stage === 9 || step === undefined || step === 'voyage' || step === 'exit' || step.startsWith('temple')) return undefined;
    return passKit(step, held) ? UPASS_ENTRIES.indexOf(`again ${stage === 8 ? 7 : stage}` as UpassEntry) : undefined;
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

// quest_upass.rs2:496-523: upass_soulless_cage runs ~forcewalk + 5*p_delay(1) (~13t total), calling inv_add(ibansdove)
// at :511 BEFORE two more p_delay(1) ticks (4 delayed ticks) that end with "Klank's gauntlets protect you." (:519) or
// ~damage_self(10) (:523). Waiting for upassDoveReady avoids sending OpHeldU(dove, doll) while delayed=true.
export const UPASS_DOVE_WAIT_TICKS = 18;
export function upassDoveReady(hasDove: boolean, protectCount: number, protect0: number, hp: number, hp0: number): boolean {
    return hasDove && (protectCount > protect0 || hp < hp0);
}
