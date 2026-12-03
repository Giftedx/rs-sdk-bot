import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { sheepQuestWitness } from './ironman-sheep-proof';

function save(wool: number, coins: number, quest: number, qp: number, crafting: number, shears = 1): PracticeSave {
    const pack = [{ slot: 0, id: 995, count: coins }, { slot: 1, id: 1933, count: 1 }];
    if (shears) pack.push({ slot: 2, id: 1735, count: shears });
    for (let i = 0; i < wool; i++) pack.push({ slot: i + 3, id: 1759, count: 1 });
    return {
        version: 10,
        position: { x: 3190, z: 3272, level: 0 },
        skills: Array.from({ length: 21 }, (_, index) => ({ index, rawExperience: index === 12 ? crafting : 0, xp: index === 12 ? crafting / 10 : 0, level: 1 })),
        vars: { 179: quest, 101: qp },
        inventories: { 93: pack, 94: [{ slot: 3, id: 1277, count: 1 }], 95: [{ slot: 0, id: 995, count: 25 }] },
    };
}

const before = save(0, 19, 0, 1, 0, 0);
const spun = save(24, 19, 0, 1, 15_000);
const after = save(4, 79, 22, 2, 52_500);

test('accepts a ground-tool run with exact wool debit, reward, and all original assets', () => {
    expect(sheepQuestWitness(before, spun, after, { gathered: 24, spun: 24, shears: 'ground' })).toEqual({
        shears: 'ground', gathered: 24, spun: 24, debited: 20, retained: 4, qp: 1, spinXp: 1500, questXp: 3750, coins: 60, varp: 22,
    });
});

test('refuses seeded wool, a false production count, and a wrong saved reward', () => {
    const production = { gathered: 24, spun: 24, shears: 'ground' } as const;
    expect(() => sheepQuestWitness(save(1, 19, 0, 1, 0, 0), spun, after, production)).toThrow('entry wool');
    expect(() => sheepQuestWitness(before, spun, after, { ...production, gathered: 23 })).toThrow('own wool');
    expect(() => sheepQuestWitness(before, spun, save(4, 79, 22, 2, 52_501), production)).toThrow('quest Crafting XP');
});

test('refuses an altered bank even when the quest reward matches', () => {
    const changedBank = save(4, 79, 22, 2, 52_500);
    changedBank.inventories[95]![0]!.count += 1;
    expect(() => sheepQuestWitness(before, spun, changedBank, { gathered: 24, spun: 24, shears: 'ground' })).toThrow('bank');
});

test('accepts banked starter kit only when the inherited assets are still owned', () => {
    const entry = save(0, 19, 0, 1, 0, 0);
    entry.inventories[93]!.push({ slot: 2, id: 1351, count: 1 });
    const bankedSpun = structuredClone(spun);
    const bankedAfter = structuredClone(after);
    for (const state of [bankedSpun, bankedAfter]) {
        state.inventories[95]!.push({ slot: 1, id: 1351, count: 1 });
    }
    const production = { gathered: 24, spun: 24, shears: 'ground' } as const;
    expect(sheepQuestWitness(entry, bankedSpun, bankedAfter, production, true).retained).toBe(4);
    expect(() => sheepQuestWitness(entry, spun, after, production, true)).toThrow('owned starter kit');
});

test('bank staging refuses lost shears and an extra ball outside the pack', () => {
    const production = { gathered: 24, spun: 24, shears: 'ground' } as const;
    const bankedTool = structuredClone(before);
    bankedTool.inventories[95]!.push({ slot: 1, id: 1735, count: 1 });
    expect(() => sheepQuestWitness(bankedTool, spun, after, production, true)).toThrow('owned shears');

    const bankedSpun = structuredClone(spun);
    const bankedAfter = structuredClone(after);
    for (const state of [bankedSpun, bankedAfter]) {
        state.inventories[95]!.push({ slot: 1, id: 1759, count: 1 });
    }
    expect(() => sheepQuestWitness(before, bankedSpun, bankedAfter, production, true)).toThrow('owned balls');
});

test('the generated worker claims the session offered by the sweep import', async () => {
    const source = `
        globalThis.QUEST_SESSION = { name: 'sheep', sdk: {} };
        globalThis.QUEST_SESSION_TAKEN = () => { console.log('sweep session claimed'); process.exit(0); };
        await import('./scripts/generated/quest-sheep.ts');
        process.exit(1);
    `;
    const child = Bun.spawn([process.execPath, '-e', source], {
        cwd: resolve(import.meta.dir, '../..'),
        windowsHide: true, stdout: 'pipe', stderr: 'inherit',
    });
    const output = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(output).toContain('sweep session claimed');
});
