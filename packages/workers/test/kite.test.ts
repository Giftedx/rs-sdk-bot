import { expect, test } from 'bun:test';
import { kiteFoeStep, kiteGap, kiteMove, kiteShotSafe, kiteBeside, kiteStrike, kiteWay, kiteTouches, type CanStep, kiteTarget } from '../src/quest/kite';

const open: CanStep = () => true;

test('the gap counts from the nearest tile of a large monster, and a corner is out of its reach', () => {
    expect(kiteGap({ x: 10, z: 10 }, { x: 7, z: 10 }, 2)).toBe(2);
    expect(kiteTouches({ x: 10, z: 10 }, { x: 8, z: 9 }, 2)).toBe(true);
    expect(kiteTouches({ x: 10, z: 10 }, { x: 8, z: 8 }, 2)).toBe(false);
});

test('a tree between them stops the monster, and it finds no way round', () => {
    const tree = new Set(['7,10', '7,11']);
    const canStep: CanStep = (x, z, dx, dz) => !tree.has(`${x + dx},${z + dz}`);
    expect(kiteFoeStep({ x: 9, z: 10 }, { x: 5, z: 10 }, 2, canStep)).toEqual({ x: 5, z: 10 });
    expect(kiteShotSafe({ me: { x: 9, z: 10 }, foe: { x: 5, z: 10 }, size: 2, canStep })).toBe(true);
});

test('in the open the player shoots every three or five ticks, and the monster never touches it', () => {
    for (const speed of [3, 5]) {
        let me = { x: 50, z: 50 }, foe = { x: 45, z: 50 }, ready = 0, shots = 0, touched = 0;
        for (let t = 0; t < 120; t++) {
            const shoot = ready === 0 && kiteGap(me, foe, 2) <= 7 && kiteShotSafe({ me, foe, size: 2, canStep: open });
            const to = shoot ? me : kiteMove({ me, foe, size: 2, ready, range: 7, canStep: open });
            foe = kiteFoeStep(me, foe, 2, open);
            if (kiteTouches(me, foe, 2)) touched++;
            me = to;
            if (shoot) { shots++; ready = speed; }
            ready = Math.max(0, ready - 1);
        }
        expect(touched).toBe(0);
        expect(shots).toBeGreaterThanOrEqual(Math.floor(120 / speed) - 4);
    }
});

test('between two swings the monster stands beside the player for two ticks of four, and it comes back for the swing', () => {
    let me = { x: 10, z: 10 }, foe = { x: 11, z: 10 }, touched = 0;
    for (let swing = 0; swing < 10; swing++) for (let ready = 4; ready >= 1; ready--) {
        const to = kiteStrike({ me, foe, size: 2, ready, canStep: open });
        foe = kiteFoeStep(me, foe, 2, open);
        if (kiteTouches(me, foe, 2)) touched++;
        if (ready === 1) { expect(to).toBeUndefined(); expect([kiteGap(me, foe, 2), kiteTouches(me, foe, 2)]).toEqual([1, true]); }
        me = to ?? me;
    }
    expect(touched).toBe(20);
});

test('ten dodges keep the player near the refill tile and still leave all ten swings in reach', () => {
    const home = { x: 10, z: 10 };
    let me = home, foe = { x: 11, z: 10 }, touched = 0;
    for (let swing = 0; swing < 10; swing++) for (let ready = 4; ready >= 1; ready--) {
        const to = kiteStrike({ me, foe, size: 2, ready, canStep: open, home });
        foe = kiteFoeStep(me, foe, 2, open);
        if (kiteTouches(me, foe, 2)) touched++;
        if (ready === 1) expect(kiteBeside(me, foe, 2, open)).toBe(true);
        me = to ?? me;
    }
    expect(touched).toBe(20);
    expect(kiteGap(me, home, 1)).toBeLessThanOrEqual(1);
});

test('beside the monster with a shot ready the player steps away first', () => {
    const me = { x: 10, z: 10 }, foe = { x: 11, z: 10 };
    expect(kiteShotSafe({ me, foe, size: 1, canStep: open })).toBe(false);
    const to = kiteMove({ me, foe, size: 1, ready: 0, range: 6, canStep: open });
    expect(kiteGap(to, foe, 1)).toBe(3);
});

test('the monster that hunts the account is the target, and two of them take turns when no shot goes', () => {
    const foes = [{ index: 1, distance: 5 }, { index: 2, distance: 1 }, { index: 3, distance: 3 }];
    const pick = (current: number, hunters: number[], sinceShot = 0) => kiteTarget({ current, foes, hunts: f => hunters.includes(f.index), sinceShot })?.index;
    expect(pick(1, [])).toBe(1);
    expect(pick(-1, [])).toBeUndefined();
    expect(pick(1, [2])).toBe(2);
    expect(pick(1, [1], 50)).toBe(1);
    expect(pick(1, [1, 3], 2)).toBe(1);
    expect(pick(1, [1, 3], 6)).toBe(3);
});

test('a wall between the player and the monster is no side to strike from, and the way goes round it', () => {
    const foe = { x: 10, z: 10 }, me = { x: 10, z: 12 };
    const wall = (x: number, z: number, _dx: number, dz: number) => !(x === 10 && z === 12 && dz === -1);
    const body = (x: number, z: number, dx: number, dz: number) => wall(x, z, dx, dz) && !(x + dx >= 10 && x + dx <= 11 && z + dz >= 10 && z + dz <= 11);
    expect(kiteBeside(me, foe, 2, () => true)).toBe(true);
    expect(kiteBeside(me, foe, 2, wall)).toBe(false);
    expect(kiteWay({ me, foe, size: 2, canStep: body, foeStep: wall })).toEqual({ x: 11, z: 12 });
    expect(kiteWay({ me, foe, size: 2, canStep: () => false, foeStep: wall })).toBeUndefined();
});
