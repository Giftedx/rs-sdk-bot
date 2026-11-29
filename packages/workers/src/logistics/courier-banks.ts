import type { Tile } from '../../../core/src/world';

export type CourierTile = { x: number; z: number };
export const ARDY_BANK: CourierTile = { x: 2654, z: 3283 };
export const DRAYNOR_BANK: CourierTile = { x: 3092, z: 3243 };

const pair = (a: [number, number], b: [number, number]): [Tile, Tile] => [
    { x: a[0], z: a[1], level: 0 },
    { x: b[0], z: b[1], level: 0 },
];
const VARROCK_WEST = pair([3183, 3440], [3182, 3440]);
const ARDOUGNE_NORTH = pair([2618, 3333], [2617, 3333]);

export const BANK_MEETS: readonly { bank: string; tiles: readonly [number, number][]; meet: [Tile, Tile] }[] = [
    { bank: 'varrock-west', tiles: [[3185, 3436], [3185, 3440]], meet: VARROCK_WEST },
    { bank: 'ardougne-north', tiles: [[2619, 3332], [2618, 3332]], meet: ARDOUGNE_NORTH },
    { bank: 'draynor', tiles: [[3092, 3243]], meet: pair([3093, 3243], [3093, 3244]) },
    { bank: 'al-kharid', tiles: [[3269, 3167]], meet: pair([3270, 3167], [3270, 3168]) },
    { bank: 'varrock-east', tiles: [[3254, 3420]], meet: pair([3254, 3421], [3253, 3421]) },
    { bank: 'falador-east', tiles: [[3013, 3355]], meet: pair([3013, 3356], [3014, 3356]) },
    { bank: 'falador-west', tiles: [[2947, 3368]], meet: pair([2947, 3369], [2946, 3369]) },
    { bank: 'edgeville', tiles: [[3094, 3491]], meet: pair([3093, 3491], [3093, 3492]) },
    { bank: 'ardougne-south', tiles: [[2655, 3283]], meet: pair([2654, 3283], [2654, 3284]) },
    { bank: 'catherby', tiles: [[2809, 3441]], meet: pair([2809, 3440], [2810, 3440]) },
    { bank: 'seers', tiles: [[2727, 3493]], meet: pair([2727, 3492], [2728, 3492]) },
    // West of the chest stand tile; (3309,3120) is not walkable.
    { bank: 'shantay-pass', tiles: [[3308, 3120]], meet: pair([3307, 3120], [3307, 3121]) },
];

export function meetingTiles(bank: { x: number; z: number }): [Tile, Tile] | null {
    const row = BANK_MEETS.find(r => r.tiles.some(([x, z]) => x === bank.x && z === bank.z));
    return row ? [{ ...row.meet[0] }, { ...row.meet[1] }] : null;
}
