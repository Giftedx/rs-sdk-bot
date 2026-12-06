import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';

const engineSrc = resolve(import.meta.dir, '../../../vendor/rs-sdk/server/engine/src');

const { CollisionFlag, CollisionType } = (await import(resolve(engineSrc, 'engine/routefinder/flags.ts'))) as typeof import('../../../vendor/rs-sdk/server/engine/src/engine/routefinder/flags.ts');
const { default: CollisionEngine } = await import(resolve(engineSrc, 'engine/routefinder/CollisionEngine.ts'));
const { canTravel } = await import(resolve(engineSrc, 'engine/routefinder/StepValidator.ts'));
const { canMove } = await import(resolve(engineSrc, 'engine/routefinder/CollisionStrategy.ts'));
const { CoordGrid } = await import(resolve(engineSrc, 'engine/CoordGrid.ts'));
const { default: Linkable } = await import(resolve(engineSrc, 'datastruct/Linkable.ts'));
const { default: LinkList } = await import(resolve(engineSrc, 'datastruct/LinkList.ts'));
const { default: DoublyLinkable } = await import(resolve(engineSrc, 'datastruct/DoublyLinkable.ts'));
const { default: DoublyLinkList } = await import(resolve(engineSrc, 'datastruct/DoublyLinkList.ts'));
const { default: ZoneGrid } = await import(resolve(engineSrc, 'engine/zone/ZoneGrid.ts'));

function referenceCanTravel(
    flags: InstanceType<typeof CollisionEngine>,
    y: number,
    x: number,
    z: number,
    ox: number,
    oz: number,
    size: number,
    extra: number,
    col: number
): boolean {
    if (ox === 0 && oz === -1) {
        if (size === 1) return canMove(col, flags.get(x, z - 1, y), CollisionFlag.BLOCK_SOUTH | extra);
        if (size === 2) {
            return (
                canMove(col, flags.get(x, z - 1, y), CollisionFlag.BLOCK_SOUTH_WEST | extra) &&
                canMove(col, flags.get(x + 1, z - 1, y), CollisionFlag.BLOCK_SOUTH_EAST | extra)
            );
        }
        if (!canMove(col, flags.get(x, z - 1, y), CollisionFlag.BLOCK_SOUTH_WEST | extra)) return false;
        if (!canMove(col, flags.get(x + size - 1, z - 1, y), CollisionFlag.BLOCK_SOUTH_EAST | extra)) return false;
        for (let mx = x + 1; mx < x + size - 1; mx++) {
            if (!canMove(col, flags.get(mx, z - 1, y), CollisionFlag.BLOCK_NORTH_EAST_AND_WEST | extra)) return false;
        }
        return true;
    }
    if (ox === 0 && oz === 1) {
        if (size === 1) return canMove(col, flags.get(x, z + 1, y), CollisionFlag.BLOCK_NORTH | extra);
        if (size === 2) {
            return (
                canMove(col, flags.get(x, z + 2, y), CollisionFlag.BLOCK_NORTH_WEST | extra) &&
                canMove(col, flags.get(x + 1, z + 2, y), CollisionFlag.BLOCK_NORTH_EAST | extra)
            );
        }
        if (!canMove(col, flags.get(x, z + size, y), CollisionFlag.BLOCK_NORTH_WEST | extra)) return false;
        if (!canMove(col, flags.get(x + size - 1, z + size, y), CollisionFlag.BLOCK_NORTH_EAST | extra)) return false;
        for (let mx = x + 1; mx < x + size - 1; mx++) {
            if (!canMove(col, flags.get(mx, z + size, y), CollisionFlag.BLOCK_SOUTH_EAST_AND_WEST | extra)) return false;
        }
        return true;
    }
    if (ox === -1 && oz === 0) {
        if (size === 1) return canMove(col, flags.get(x - 1, z, y), CollisionFlag.BLOCK_WEST | extra);
        if (size === 2) {
            return (
                canMove(col, flags.get(x - 1, z, y), CollisionFlag.BLOCK_SOUTH_WEST | extra) &&
                canMove(col, flags.get(x - 1, z + 1, y), CollisionFlag.BLOCK_NORTH_WEST | extra)
            );
        }
        if (!canMove(col, flags.get(x - 1, z, y), CollisionFlag.BLOCK_SOUTH_WEST | extra)) return false;
        if (!canMove(col, flags.get(x - 1, z + size - 1, y), CollisionFlag.BLOCK_NORTH_WEST | extra)) return false;
        for (let mz = z + 1; mz < z + size - 1; mz++) {
            if (!canMove(col, flags.get(x - 1, mz, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_EAST | extra)) return false;
        }
        return true;
    }
    if (ox === 1 && oz === 0) {
        if (size === 1) return canMove(col, flags.get(x + 1, z, y), CollisionFlag.BLOCK_EAST | extra);
        if (size === 2) {
            return (
                canMove(col, flags.get(x + 2, z, y), CollisionFlag.BLOCK_SOUTH_EAST | extra) &&
                canMove(col, flags.get(x + 2, z + 1, y), CollisionFlag.BLOCK_NORTH_EAST | extra)
            );
        }
        if (!canMove(col, flags.get(x + size, z, y), CollisionFlag.BLOCK_SOUTH_EAST | extra)) return false;
        if (!canMove(col, flags.get(x + size, z + size - 1, y), CollisionFlag.BLOCK_NORTH_EAST | extra)) return false;
        for (let mz = z + 1; mz < z + size - 1; mz++) {
            if (!canMove(col, flags.get(x + size, mz, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_WEST | extra)) return false;
        }
        return true;
    }
    if (ox === -1 && oz === -1) {
        if (size === 1) {
            return (
                canMove(col, flags.get(x - 1, z - 1, y), CollisionFlag.BLOCK_SOUTH_WEST | extra) &&
                canMove(col, flags.get(x - 1, z, y), CollisionFlag.BLOCK_WEST | extra) &&
                canMove(col, flags.get(x, z - 1, y), CollisionFlag.BLOCK_SOUTH | extra)
            );
        }
        if (size === 2) {
            return (
                canMove(col, flags.get(x - 1, z, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_EAST | extra) &&
                canMove(col, flags.get(x - 1, z - 1, y), CollisionFlag.BLOCK_SOUTH_WEST | extra) &&
                canMove(col, flags.get(x, z - 1, y), CollisionFlag.BLOCK_NORTH_EAST_AND_WEST | extra)
            );
        }
        if (!canMove(col, flags.get(x - 1, z - 1, y), CollisionFlag.BLOCK_SOUTH_WEST | extra)) return false;
        for (let m = 1; m < size; m++) {
            if (!canMove(col, flags.get(x - 1, z + m - 1, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_EAST | extra)) return false;
            if (!canMove(col, flags.get(x + m - 1, z - 1, y), CollisionFlag.BLOCK_NORTH_EAST_AND_WEST | extra)) return false;
        }
        return true;
    }
    if (ox === -1 && oz === 1) {
        if (size === 1) {
            return (
                canMove(col, flags.get(x - 1, z + 1, y), CollisionFlag.BLOCK_NORTH_WEST | extra) &&
                canMove(col, flags.get(x - 1, z, y), CollisionFlag.BLOCK_WEST | extra) &&
                canMove(col, flags.get(x, z + 1, y), CollisionFlag.BLOCK_NORTH | extra)
            );
        }
        if (size === 2) {
            return (
                canMove(col, flags.get(x - 1, z + 1, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_EAST | extra) &&
                canMove(col, flags.get(x - 1, z + 2, y), CollisionFlag.BLOCK_NORTH_WEST | extra) &&
                canMove(col, flags.get(x, z + 2, y), CollisionFlag.BLOCK_SOUTH_EAST_AND_WEST | extra)
            );
        }
        if (!canMove(col, flags.get(x - 1, z + size, y), CollisionFlag.BLOCK_NORTH_WEST | extra)) return false;
        for (let m = 1; m < size; m++) {
            if (!canMove(col, flags.get(x - 1, z + m, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_EAST | extra)) return false;
            if (!canMove(col, flags.get(x + m - 1, z + size, y), CollisionFlag.BLOCK_SOUTH_EAST_AND_WEST | extra)) return false;
        }
        return true;
    }
    if (ox === 1 && oz === -1) {
        if (size === 1) {
            return (
                canMove(col, flags.get(x + 1, z - 1, y), CollisionFlag.BLOCK_SOUTH_EAST | extra) &&
                canMove(col, flags.get(x + 1, z, y), CollisionFlag.BLOCK_EAST | extra) &&
                canMove(col, flags.get(x, z - 1, y), CollisionFlag.BLOCK_SOUTH | extra)
            );
        }
        if (size === 2) {
            return (
                canMove(col, flags.get(x + 1, z - 1, y), CollisionFlag.BLOCK_NORTH_EAST_AND_WEST | extra) &&
                canMove(col, flags.get(x + 2, z - 1, y), CollisionFlag.BLOCK_SOUTH_EAST | extra) &&
                canMove(col, flags.get(x + 2, z, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_WEST | extra)
            );
        }
        if (!canMove(col, flags.get(x + size, z - 1, y), CollisionFlag.BLOCK_SOUTH_EAST | extra)) return false;
        for (let m = 1; m < size; m++) {
            if (!canMove(col, flags.get(x + size, z + m - 1, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_WEST | extra)) return false;
            if (!canMove(col, flags.get(x + m, z - 1, y), CollisionFlag.BLOCK_NORTH_EAST_AND_WEST | extra)) return false;
        }
        return true;
    }
    if (ox === 1 && oz === 1) {
        if (size === 1) {
            return (
                canMove(col, flags.get(x + 1, z + 1, y), CollisionFlag.BLOCK_NORTH_EAST | extra) &&
                canMove(col, flags.get(x + 1, z, y), CollisionFlag.BLOCK_EAST | extra) &&
                canMove(col, flags.get(x, z + 1, y), CollisionFlag.BLOCK_NORTH | extra)
            );
        }
        if (size === 2) {
            return (
                canMove(col, flags.get(x + 1, z + 2, y), CollisionFlag.BLOCK_SOUTH_EAST_AND_WEST | extra) &&
                canMove(col, flags.get(x + 2, z + 2, y), CollisionFlag.BLOCK_NORTH_EAST | extra) &&
                canMove(col, flags.get(x + 2, z + 1, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_WEST | extra)
            );
        }
        if (!canMove(col, flags.get(x + size, z + size, y), CollisionFlag.BLOCK_NORTH_EAST | extra)) return false;
        for (let m = 1; m < size; m++) {
            if (!canMove(col, flags.get(x + m, z + size, y), CollisionFlag.BLOCK_SOUTH_EAST_AND_WEST | extra)) return false;
            if (!canMove(col, flags.get(x + size, z + m, y), CollisionFlag.BLOCK_NORTH_AND_SOUTH_WEST | extra)) return false;
        }
        return true;
    }
    return false;
}

describe('CollisionEngine 2-level page table and helpers', () => {
    test('zone boundaries, multi-level isolation, and deallocation accounting', () => {
        const engine = new CollisionEngine();
        expect(engine.zoneCount()).toBe(0);
        expect(engine.get(3200, 3200, 0)).toBe(CollisionFlag.NULL);
        expect(engine.isZoneAllocated(3200, 3200, 0)).toBe(false);
        expect(engine.isFlagged(3200, 3200, 0, CollisionFlag.LOC)).toBe(false);

        const coords: [number, number, number][] = [
            [0, 0, 0],
            [7, 7, 0],
            [8, 8, 0],
            [3200, 3200, 0],
            [3200, 3200, 3],
            [16376, 16376, 3],
        ];
        for (const [x, z, y] of coords) {
            engine.add(x, z, y, CollisionFlag.LOC);
        }
        // (0,0,0) and (7,7,0) share the same 8x8 zone
        expect(engine.zoneCount()).toBe(5);
        expect(engine.isZoneAllocated(0, 0, 0)).toBe(true);
        expect(engine.isFlagged(7, 7, 0, CollisionFlag.LOC)).toBe(true);
        expect(engine.isFlagged(3200, 3200, 1, CollisionFlag.LOC)).toBe(false);

        engine.set(3200, 3200, 3, CollisionFlag.ROOF | CollisionFlag.NPC_OCC);
        expect(engine.get(3200, 3200, 3)).toBe((CollisionFlag.ROOF | CollisionFlag.NPC_OCC) >>> 0);
        engine.remove(3200, 3200, 3, CollisionFlag.NPC_OCC);
        expect(engine.get(3200, 3200, 3)).toBe(CollisionFlag.ROOF >>> 0);

        engine.deallocateIfPresent(3200, 3200, 3);
        engine.deallocateIfPresent(3200, 3200, 3); // idempotent on absent zone
        expect(engine.zoneCount()).toBe(4);
        expect(engine.isZoneAllocated(3200, 3200, 3)).toBe(false);
        expect(engine.get(3200, 3200, 3)).toBe(CollisionFlag.NULL);

        // Re-allocating after delete starts clean
        engine.add(3201, 3201, 3, CollisionFlag.NPC_OCC);
        expect(engine.zoneCount()).toBe(5);
        expect(engine.get(3200, 3200, 3)).toBe(0);
        expect(engine.get(3201, 3201, 3)).toBe(CollisionFlag.NPC_OCC);
    });

    test('moveSquare (same-zone, cross-zone, size=2 overlap) and ensureSquare preserve unrelated bits', () => {
        const engine = new CollisionEngine();
        // Same-zone 1x1 move
        engine.set(3201, 3201, 0, CollisionFlag.NPC_OCC | CollisionFlag.LOC);
        engine.set(3202, 3201, 0, CollisionFlag.ROOF >>> 0);
        engine.moveSquare(3201, 3201, 0, 3202, 3201, 0, 1, CollisionFlag.NPC_OCC);
        expect(engine.get(3201, 3201, 0)).toBe(CollisionFlag.LOC);
        expect(engine.get(3202, 3201, 0)).toBe((CollisionFlag.ROOF | CollisionFlag.NPC_OCC) >>> 0);

        // Cross-zone + cross-level 1x1 move (zone boundary 3207 -> 3208)
        engine.set(3207, 3200, 0, CollisionFlag.NPC_OCC | CollisionFlag.FLOOR_DECORATION);
        engine.moveSquare(3207, 3200, 0, 3208, 3200, 1, 1, CollisionFlag.NPC_OCC);
        expect(engine.get(3207, 3200, 0)).toBe(CollisionFlag.FLOOR_DECORATION);
        expect(engine.get(3208, 3200, 1)).toBe(CollisionFlag.NPC_OCC);

        // 2x2 overlapping shift preserves shared overlap column
        engine.set(100, 100, 0, CollisionFlag.LOC);
        engine.ensureSquare(100, 100, 0, 2, CollisionFlag.NPC_OCC);
        engine.moveSquare(100, 100, 0, 101, 100, 0, 2, CollisionFlag.NPC_OCC);
        expect(engine.get(100, 100, 0)).toBe(CollisionFlag.LOC);
        expect(engine.get(100, 101, 0)).toBe(0);
        expect(engine.get(101, 100, 0)).toBe(CollisionFlag.NPC_OCC);
        expect(engine.get(101, 101, 0)).toBe(CollisionFlag.NPC_OCC);
        expect(engine.get(102, 100, 0)).toBe(CollisionFlag.NPC_OCC);
        expect(engine.get(102, 101, 0)).toBe(CollisionFlag.NPC_OCC);

        // ensureSquare restores cleared bit on stationary tile (e.g. stacked entity stepped off)
        engine.remove(102, 101, 0, CollisionFlag.NPC_OCC);
        engine.ensureSquare(102, 101, 0, 1, CollisionFlag.NPC_OCC);
        expect(engine.get(102, 101, 0)).toBe(CollisionFlag.NPC_OCC);
    });
});

describe('StepValidator.canTravel exhaustive equivalence oracle', () => {
    test('fast-path and general path match reference across dirs, sizes, collision types, and bitmasks', () => {
        const flags = new CollisionEngine();
        // Allocate a 16x16 block around (3204, 3204) on level 0 (leaving level 1 unallocated)
        for (let tx = 3200; tx <= 3212; tx++) {
            for (let tz = 3200; tz <= 3212; tz++) {
                flags.set(tx, tz, 0, 0);
            }
        }
        const masks = [
            0,
            CollisionFlag.WALL_NORTH,
            CollisionFlag.WALL_EAST | CollisionFlag.WALL_SOUTH,
            CollisionFlag.WALL_NORTH_WEST | CollisionFlag.WALL_NORTH_WEST_PROJ_BLOCKER,
            CollisionFlag.LOC | CollisionFlag.LOC_PROJ_BLOCKER,
            CollisionFlag.FLOOR,
            CollisionFlag.ROOF,
            CollisionFlag.FLOOR_DECORATION,
            CollisionFlag.NPC_OCC,
            CollisionFlag.PLAYER_OCC,
            CollisionFlag.BLOCK_NPC_AND_PLAYERS,
        ];
        const offsets: [number, number][] = [
            [0, -1],
            [0, 1],
            [-1, 0],
            [1, 0],
            [-1, -1],
            [-1, 1],
            [1, -1],
            [1, 1],
            [0, 0],
            [2, 0],
        ];
        const types = [
            CollisionType.NORMAL,
            CollisionType.BLOCKED,
            CollisionType.INDOORS,
            CollisionType.OUTDOORS,
            CollisionType.LINE_OF_SIGHT,
        ];
        const extras = [0, CollisionFlag.BLOCK_NPC_AND_PLAYERS | CollisionFlag.NPC_OCC | CollisionFlag.PLAYER_OCC];

        for (let m = 0; m < masks.length; m++) {
            flags.set(3205, 3206, 0, masks[m]!);
            flags.set(3206, 3205, 0, masks[(m + 3) % masks.length]!);
            flags.set(3206, 3206, 0, masks[(m + 5) % masks.length]!);
            for (const level of [0, 1]) {
                for (const size of [1, 2, 3]) {
                    for (const col of types) {
                        for (const extra of extras) {
                            for (const [ox, oz] of offsets) {
                                const actual = canTravel(flags, level, 3205, 3205, ox, oz, size, extra, col);
                                const expected = referenceCanTravel(flags, level, 3205, 3205, ox, oz, size, extra, col);
                                if (actual !== expected) {
                                    throw new Error(
                                        `Mismatch m=${m} lvl=${level} size=${size} col=${col} extra=${extra} off=${ox},${oz}: got=${actual} want=${expected}`
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
        expect(true).toBe(true);
    });
});

describe('LinkList.isEmpty & validateDistanceWalked oracle', () => {
    test('LinkList.isEmpty tracks additions, removals, and clear without mutating cursor', () => {
        const list = new LinkList();
        expect(list.isEmpty()).toBe(true);
        expect(list.head()).toBeNull();
        const a = new Linkable();
        const b = new Linkable();
        list.addTail(a);
        expect(list.isEmpty()).toBe(false);
        expect(list.head()).toBe(a);
        list.cursor = a;
        expect(list.isEmpty()).toBe(false);
        expect(list.cursor).toBe(a);
        list.addTail(b);
        expect(list.removeHead()).toBe(a);
        expect(list.isEmpty()).toBe(false);
        list.clear();
        expect(list.isEmpty()).toBe(true);
        expect(list.head()).toBeNull();
    });

    test('validateDistanceWalked fast check matches CoordGrid.distanceTo > 2', () => {
        for (const width of [1, 2, 3, 4]) {
            for (const length of [1, 2, 3, 4]) {
                for (let dx = -6; dx <= 6; dx++) {
                    for (let dz = -6; dz <= 6; dz++) {
                        const a = { x: 3200 + dx, z: 3200 + dz, width, length };
                        const b = { x: 3200, z: 3200, width, length };
                        const oracle = CoordGrid.distanceTo(a, b) > 2;
                        const fast =
                            a.x !== b.x || a.z !== b.z
                                ? Math.abs(a.x - b.x) - Math.max(0, width - 1) > 2 || Math.abs(a.z - b.z) - Math.max(0, length - 1) > 2
                                : false;
                        expect(fast).toBe(oracle);
                    }
                }
            }
        }
    });
});

describe('LinkList.all, DoublyLinkList.all & ZoneGrid oracle', () => {
    class TaggedNode extends Linkable {
        constructor(readonly id: number) {
            super();
        }
    }

    class TaggedDoublyNode extends DoublyLinkable {
        constructor(readonly id: number) {
            super();
        }
    }

    test('LinkList.all matches generator semantics on empty, forward, reverse, unlink-current, nested iteration, and early break', () => {
        const list = new LinkList();
        expect([...list.all()]).toEqual([]);
        expect([...list.all(true)]).toEqual([]);
        expect(list.cursor).toBeNull();

        const nodes = [1, 2, 3, 4].map(id => new TaggedNode(id));
        for (const n of nodes) list.addTail(n);

        expect(([...list.all()] as TaggedNode[]).map(n => n.id)).toEqual([1, 2, 3, 4]);
        expect(([...list.all(true)] as TaggedNode[]).map(n => n.id)).toEqual([4, 3, 2, 1]);

        // Nested iteration preserves outer cursor, and early break leaves subsequent iteration intact.
        const pairs: string[] = [];
        for (const outer of list.all() as IterableIterator<TaggedNode>) {
            for (const inner of list.all(true) as IterableIterator<TaggedNode>) {
                pairs.push(`${outer.id}:${inner.id}`);
                if (inner.id === 3) break;
            }
        }
        expect(pairs).toEqual(['1:4', '1:3', '2:4', '2:3', '3:4', '3:3', '4:4', '4:3']);
        expect(([...list.all()] as TaggedNode[]).map(n => n.id)).toEqual([1, 2, 3, 4]);

        // Mid-iteration unlink of current node does not skip next node.
        const seenForward: number[] = [];
        for (const n of list.all() as IterableIterator<TaggedNode>) {
            seenForward.push(n.id);
            if (n.id === 2 || n.id === 4) n.unlink();
        }
        expect(seenForward).toEqual([1, 2, 3, 4]);
        expect(([...list.all()] as TaggedNode[]).map(n => n.id)).toEqual([1, 3]);

        // Mid-iteration unlink during reverse iteration.
        const seenReverse: number[] = [];
        for (const n of list.all(true) as IterableIterator<TaggedNode>) {
            seenReverse.push(n.id);
            if (n.id === 3) n.unlink();
        }
        expect(seenReverse).toEqual([3, 1]);
        expect(([...list.all()] as TaggedNode[]).map(n => n.id)).toEqual([1]);
    });

    test('DoublyLinkList.isEmpty and DoublyLinkList.all handle forward, reverse, unlink2, and nesting', () => {
        const list = new DoublyLinkList();
        expect(list.isEmpty()).toBe(true);
        expect([...list.all()]).toEqual([]);
        expect(list.cursor).toBeNull();

        const nodes = [10, 20, 30].map(id => new TaggedDoublyNode(id));
        for (const n of nodes) list.addTail(n);
        expect(list.isEmpty()).toBe(false);
        expect(([...list.all()] as TaggedDoublyNode[]).map(n => n.id)).toEqual([10, 20, 30]);
        expect(([...list.all(true)] as TaggedDoublyNode[]).map(n => n.id)).toEqual([30, 20, 10]);

        const nested: string[] = [];
        for (const outer of list.all(true) as IterableIterator<TaggedDoublyNode>) {
            if (outer.id === 20) outer.unlink2();
            for (const inner of list.all() as IterableIterator<TaggedDoublyNode>) {
                nested.push(`${outer.id}:${inner.id}`);
            }
        }
        expect(nested).toEqual(['30:10', '30:20', '30:30', '20:10', '20:30', '10:10', '10:30']);
        expect(([...list.all()] as TaggedDoublyNode[]).map(n => n.id)).toEqual([10, 30]);

        list.removeHead();
        list.removeHead();
        expect(list.isEmpty()).toBe(true);
    });

    test('ZoneGrid flag/unflag/isFlagged across bit 0, bit 31 sign bit, word boundary 31->32, and radius', () => {
        const grid = new ZoneGrid();
        expect(grid.isFlagged(400, 400, 2)).toBe(false);

        // Bit 0 of word (y=320) & bit 31 sign bit (y=351) & next word bit 0 (y=352)
        for (const z of [320, 351, 352]) {
            grid.flag(400, z);
            expect(grid.isFlagged(400, z, 0)).toBe(true);
            expect(grid.isFlagged(401, z + 1, 1)).toBe(true);
            expect(grid.isFlagged(402, z, 1)).toBe(false);
            grid.unflag(400, z);
            expect(grid.isFlagged(400, z, 0)).toBe(false);
            expect(grid.isFlagged(401, z + 1, 2)).toBe(false);
        }
    });
});
