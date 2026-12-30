import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session } from '../../core/src/inprocess';
import { CELLAR_SIDES, cellarAfter, cellarBeyond, cellarDoorOpen, cellarLevers, cellarMove, elenaPlace, ernestPlace, type CellarDoor, type CellarRoom } from '../src/quest/closed-rooms';
import { REPO_ROOT } from '../src/quest/types';
import { leaveWestArdougne } from '../src/quest/sweep-travel';

const DOORS = Object.keys(CELLAR_SIDES) as CellarDoor[];
const ROOMS: CellarRoom[] = ['S', 'R9', 'CA', 'R2', 'R3', 'R5', 'R6'];
const BIT = { A: 1, B: 2, C: 4, D: 8, E: 16, F: 32 };

test('each cellar door opens with the levers that the server asks for', () => {
    const src = readFileSync(join(REPO_ROOT, 'vendor/rs-sdk/server/content/scripts/quests/quest_haunted/scripts/quest_haunted.rs2'), 'utf8');
    const rule = src.slice(src.indexOf('[oploc1,_haunted_door]'), src.indexOf('~open_and_close_door2(loc_1535'));
    const js = rule.slice(rule.indexOf('if(') + 2, rule.lastIndexOf('{'))
        .replace(/loc_type = (\w+)/g, 'door === "$1"').replace(/testbit\(%ernestlever, (\d)\) = \^(true|false)/g, '((levers >> $1 & 1) === 1) === $2').replace(/ & (?!1\))/g, ' && ').replace(/\| /g, '|| ');
    const server = new Function('door', 'levers', `return ${js};`) as (door: string, levers: number) => boolean;
    for (const door of DOORS) for (let levers = 0; levers < 64; levers++) expect([door, levers, cellarDoorOpen(door, levers)]).toEqual([door, levers, server(door, levers)]);
});

// The server answers a move: a lever goes, a door opens or is locked.
function walk(room: CellarRoom, truth: number, goals: readonly CellarRoom[]): number {
    let levers = cellarLevers(room), moves = 0;
    for (const goal of goals) while (room !== goal) {
        const move = cellarMove({ room, levers: levers[0]! }, goal)!;
        if (move[0] === 'lever') {
            truth ^= BIT[move[1]];
            levers = cellarAfter(levers, move, truth & BIT[move[1]] ? 'down' : 'up');
        } else {
            const open = cellarDoorOpen(move[1], truth);
            levers = cellarAfter(levers, move, open ? 'open' : 'locked');
            if (open) room = cellarBeyond(move[1], room);
        }
        if (++moves > 80) throw Error(`no way from ${room} with ${truth}`);
    }
    return moves;
}

test('a login in any room of the cellar, at any lever setting, gets the oil and comes to the ladder', () => {
    let most = 0, cells = 0;
    for (const room of ROOMS) for (const levers of cellarLevers(room)) {
        cells++;
        most = Math.max(most, walk(room, levers, ['R9', 'S']));
        walk(room, levers, ['S']);
    }
    expect(cells).toBeGreaterThan(64);
    expect(most).toBeLessThanOrEqual(45);
});

test('names the closed place of a tile', () => {
    expect([[2534, 9715], [2541, 9672], [2533, 3271], [2531, 3331], [2541, 3313], [2566, 3332], [2561, 9800]].map(([x, z]) => elenaPlace({ x: x!, z: z!, level: 0 })))
        .toEqual(['sewer', 'cell', 'plague house', 'rehnison', 'city', undefined, undefined]);
    expect([[3102, 9757], [3092, 3361], [3107, 3360], [3108, 3352]].map(([x, z]) => ernestPlace({ x: x!, z: z!, level: 0 }))).toEqual(['cellar', 'secret room', 'manor', undefined]);
    expect(ernestPlace({ x: 3110, z: 3367, level: 2 })).toBe('upstairs');
});

test('before Biohazard the sweep leaves West Ardougne by the manhole and the mud pile, not over the wall', async () => {
    let player = { worldX: 2541, worldZ: 3313, level: 0 }, tick = 0, manhole = 2543;
    const clicks: number[] = [], talks: unknown[] = [], listeners = new Set<() => void>();
    const s = {
        sdk: { getState: () => ({ player, inventory: [], skills: [], nearbyLocs: player.worldZ < 9000 ? [{ id: manhole, x: 2529, z: 3303 }] : [], nearbyNpcs: [] }), getEquipment: () => [], getDialog: () => ({ isOpen: false }) },
        bot: { talkTo: async (n: unknown) => { talks.push(n); return { success: true }; } },
        tick: () => tick, onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: { locId: number }) => {
            clicks.push(a.locId);
            if (a.locId === 2543) manhole = 2544;
            else player = a.locId === 2544 ? { worldX: 2530, worldZ: 9703, level: 0 } : { worldX: 2566, worldZ: 3331, level: 0 };
            return { success: true };
        },
    } as unknown as Session;
    const pump = setInterval(() => { tick++; for (const cb of listeners) cb(); }, 1);
    try {
        const approach = async (to: readonly { x: number; z: number }[]) => { player = { worldX: to[0]!.x, worldZ: to[0]!.z, level: 0 }; return { ok: true }; };
        const deps = { approach, walled: () => true, canTeleport: () => false, manhole: () => true };
        expect(await leaveWestArdougne(s, deps)).toEqual({ ok: true });
        expect(clicks).toEqual([2543, 2544, 2533]);
        expect(talks).toEqual([]);
        player = { worldX: 2534, worldZ: 9715, level: 0 };
        expect(await leaveWestArdougne(s, deps)).toEqual({ ok: true });
        expect(clicks.slice(3)).toEqual([2533]);
    } finally { clearInterval(pump); }
});
