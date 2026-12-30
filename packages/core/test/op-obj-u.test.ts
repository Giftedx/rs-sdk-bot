import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BACKPACK_COM, writeOpLoc1, writeOpObjU } from '../src/op-obj-u';

const ROOT = join(import.meta.dir, '../../..');
const ENGINE = join(ROOT, 'vendor/rs-sdk/server/engine/src/network/game/client');

test('OPOBJU is written in the decoder field order, as one 12-byte packet, and flushed', () => {
    const ops: number[] = [], words: number[] = [];
    let flushed = 0;
    const client = { writeOpcode: (o: number) => ops.push(o), out: { p2: (v: number) => words.push(v) }, flush: () => flushed++ };
    expect(writeOpObjU(client, { x: 2613, z: 9639, obj: 21, useObj: 1929, useSlot: 4 })).toBe(true);
    // The engine's opcode and length (ClientGameProt.OPOBJU = new ClientGameProt(55, 12)).
    const prot = readFileSync(join(ENGINE, 'ClientGameProt.ts'), 'utf8').match(/OPOBJU = new ClientGameProt\((\d+), (\d+)\)/);
    expect(ops).toEqual([Number(prot![1])]);
    expect(words.length * 2).toBe(Number(prot![2]));
    // OpObjUDecoder reads x, z, obj, useObj, useSlot, useCom.
    const decoder = readFileSync(join(ENGINE, 'codec/OpObjUDecoder.ts'), 'utf8');
    expect([...decoder.matchAll(/const (\w+) = buf\.g2\(\)/g)].map(m => m[1])).toEqual(['x', 'z', 'obj', 'useObj', 'useSlot', 'useCom']);
    expect(words).toEqual([2613, 9639, 21, 1929, 4, BACKPACK_COM]);
    expect(flushed).toBe(1);
});

test('a client with no raw writer gets nothing', () => {
    expect(writeOpObjU(undefined, { x: 1, z: 2, obj: 3, useObj: 4, useSlot: 0 })).toBe(false);
    const words: number[] = [];
    expect(writeOpObjU({ out: { p2: (v: number) => words.push(v) } }, { x: 1, z: 2, obj: 3, useObj: 4, useSlot: 0 })).toBe(false);
    expect(words).toEqual([]);
});

test('OPLOC1 is written in the decoder field order with no walk before it', () => {
    const ops: number[] = [], words: number[] = [];
    const client = { writeOpcode: (o: number) => ops.push(o), out: { p2: (v: number) => words.push(v) } };
    expect(writeOpLoc1(client, { x: 3606, z: 3564, id: 5272 })).toBe(true);
    const prot = readFileSync(join(ENGINE, 'ClientGameProt.ts'), 'utf8').match(/OPLOC1 = new ClientGameProt\((\d+), (\d+)\)/);
    expect([ops, words.length * 2]).toEqual([[Number(prot![1])], Number(prot![2])]);
    expect([...readFileSync(join(ENGINE, 'codec/OpLocDecoder.ts'), 'utf8').matchAll(/const (\w+) = buf\.g2\(\)/g)].map(m => m[1])).toEqual(['x', 'z', 'loc']);
    expect(words).toEqual([3606, 3564, 5272]);
    expect(writeOpLoc1(undefined, { x: 0, z: 0, id: 0 })).toBe(false);
});
