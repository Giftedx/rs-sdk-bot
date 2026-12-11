import { expect, test } from 'bun:test';
import { applyOpenBoardStyle, openBoardStyle } from '../src/open-board-style';

const sword = (currentStyle: number) => ({
    known: true,
    currentStyle,
    styles: [
        { index: 0, trainsSkills: ['Attack'] },
        { index: 1, trainsSkills: ['Strength'] },
        { index: 2, trainsSkills: ['Attack', 'Strength', 'Defence'] },
        { index: 3, trainsSkills: ['Defence'] },
    ],
});
const levels = (l: Record<string, number>) => (skill: string) => l[skill] ?? 1;

test('Accurate after Attack 99 switches to the open melee board with the lowest level', () => {
    expect(openBoardStyle(sword(0), levels({ Attack: 99, Strength: 90, Defence: 70 }))).toBe(3);
    expect(openBoardStyle(sword(0), levels({ Attack: 99, Strength: 80, Defence: 99 }))).toBe(1);
});

test('a style that trains an open board stays', () => {
    expect(openBoardStyle(sword(1), levels({ Attack: 99, Strength: 90, Defence: 70 }))).toBeUndefined();
    expect(openBoardStyle(sword(2), levels({ Attack: 99, Strength: 99, Defence: 70 }))).toBeUndefined();
});

test('no open melee board, or an unknown tab, keeps the style', () => {
    expect(openBoardStyle(sword(0), levels({ Attack: 99, Strength: 99, Defence: 99, Hitpoints: 80 }))).toBeUndefined();
    expect(openBoardStyle({ ...sword(0), known: false }, levels({ Attack: 99 }))).toBeUndefined();
    expect(openBoardStyle(undefined, levels({}))).toBeUndefined();
});

test('applyOpenBoardStyle sends the style once and reports it', async () => {
    const sent: number[] = [];
    const sdk = {
        getState: () => ({ combatStyle: sword(0) }),
        getSkill: (n: string) => ({ baseLevel: ({ Attack: 99, Strength: 99, Defence: 60 } as Record<string, number>)[n] ?? 1 }),
        sendSetCombatStyle: async (i: number) => void sent.push(i),
    };
    expect(await applyOpenBoardStyle(sdk, 'test')).toBe(3);
    expect(sent).toEqual([3]);
});
