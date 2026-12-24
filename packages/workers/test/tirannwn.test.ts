import { expect, test } from 'bun:test';
import { inTirannwn, LEG, tirannwnWalker, type PassRunner } from '../src/quest/tirannwn';

const TOKEN = /^(?:\d+,\d+|([CLJPW]):(\d+),(\d+):(\d+),(\d+)>(\d+),(\d+))$/;

test('every token of a leg reads as a walk or a crossing', () => {
    for (const [name, leg] of Object.entries(LEG)) for (const tok of leg.split(' ')) expect([name, tok, TOKEN.test(tok)]).toEqual([name, tok, true]);
});

test('the elf leg sends the loc id of each crossing, also for a log that the client does not list', async () => {
    let at = { worldX: 2312, worldZ: 3216 }, tick = 0;
    const sent: { id: number; x: number; z: number }[] = [];
    // Each walk and each crossing lands at once. The far side of a crossing comes from its token.
    const far = new Map(LEG.E_ELVES.split(' ').flatMap(tok => { const m = TOKEN.exec(tok); return m?.[1] ? [[`${m[2]},${m[3]}`, [Number(m[6]), Number(m[7])]] as const] : []; }));
    const q = {
        s: { tick: () => tick, direct: async (a: { x: number; z: number }) => { at = { worldX: a.x, worldZ: a.z }; } },
        T: () => tick, st: () => ({}), pos: () => at, guard: async () => {}, findLoc: () => undefined,
        fail: async (m: string) => { throw Error(m); },
        waitTicks: async (n: number) => { tick += n; }, waitUntil: async () => {},
        opLoc: (l: { id: number; x: number; z: number }) => { sent.push(l); const to = far.get(`${l.x},${l.z}`)!; at = { worldX: to[0]!, worldZ: to[1]! }; },
        step: async (label: string, send: () => unknown, ok: () => boolean) => { await send(); if (!ok()) throw Error(label); },
    } as unknown as PassRunner;
    await tirannwnWalker(q).leg('elves', LEG.E_ELVES);
    expect(at).toEqual({ worldX: 2205, worldZ: 3251 });
    expect(inTirannwn({ ...at, level: 0 })).toBe(true);
    // maps/m35_50.jm2: the log at 2263,3250 is regicide_logbalance2_start.
    expect(sent.find(l => l.x === 2263)?.id).toBe(3932);
    expect(sent).toHaveLength(7);
});
