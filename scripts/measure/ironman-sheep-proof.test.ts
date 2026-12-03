import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { FRED_COMPLETE_PLAN, runSheepShearer } from '../generated/quest-sheep';
import { requireKitchenEntry, sheepQuestWitness, withQuestScriptId } from './ironman-sheep-proof';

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

test('kit-banked entry needs the kitchen checkpoint, held shears, room for the wool and a banked kit', () => {
    const entry = (): PracticeSave => ({
        version: 10,
        position: { x: 3208, z: 3214, level: 0 },
        skills: [],
        vars: { 29: 2 },
        inventories: { 93: [{ slot: 0, id: 1351, count: 1 }, { slot: 1, id: 315, count: 1 }, { slot: 2, id: 2309, count: 1 }, { slot: 3, id: 1735, count: 1 }], 94: [], 95: [{ slot: 0, id: 590, count: 1 }] },
    });
    expect(() => requireKitchenEntry(entry())).not.toThrow();
    const draynor = entry();
    draynor.position = { x: 3092, z: 3243, level: 0 };
    expect(() => requireKitchenEntry(draynor)).toThrow('Lumbridge kitchen');
    const noShears = entry();
    noShears.inventories[93] = noShears.inventories[93]!.filter(i => i.id !== 1735);
    expect(() => requireKitchenEntry(noShears)).toThrow('shears held');
    const kitHeld = entry();
    kitHeld.inventories[93]!.push({ slot: 4, id: 590, count: 1 });
    expect(() => requireKitchenEntry(kitHeld)).toThrow('only shears');
    const shorn = entry();
    shorn.inventories[93]!.push(...[4, 5, 6, 7, 8, 9, 10, 11].map(slot => ({ slot, id: 1737, count: 1 })));
    expect(() => requireKitchenEntry(shorn)).not.toThrow();
    shorn.inventories[93]!.push(...Array.from({ length: 16 }, (_, i) => ({ slot: 12 + i, id: 1737, count: 1 })));
    expect(() => requireKitchenEntry(shorn)).toThrow('held wool below the order');
    const emptyBank = entry();
    emptyBank.inventories[95] = [];
    expect(() => requireKitchenEntry(emptyBank)).toThrow('starter kit banked');
    const noCook = entry();
    noCook.vars[29] = 1;
    expect(() => requireKitchenEntry(noCook)).toThrow('Cook quest completion');
});

function mockSheepQuest(startWool: number) {
    let wool = startWool;
    let completeMsgs = 0;
    let tickCb: (() => void) | undefined;
    let waitCalls = 0;
    let fred2FirstDebitOk = false;
    const converseCalls: { maxTicks: number; allowBurst: unknown; plan: unknown }[] = [];

    const q = {
        s: {
            onTick(cb: () => void) {
                tickCb = cb;
                return () => { tickCb = undefined; };
            },
        },
        cnt: (id: number) => (id === 1759 ? wool : 0),
        has: (id: number) => (id === 1759 ? wool > 0 : false),
        msgCount: (re: RegExp) => (re.test('quest complete') ? completeMsgs : 0),
        sawText: () => true,
        milestone: () => {},
        async talk(label: string, _re: RegExp, _pats: RegExp[], ok: () => boolean) {
            if (label === 'fred 2') {
                expect(ok()).toBe(false);
                wool -= 1;
                fred2FirstDebitOk = ok();
                expect(fred2FirstDebitOk).toBe(true);
            }
        },
        async converse(_pats: RegExp[], ok: () => boolean, maxTicks: number, allowBurst?: unknown, plan?: unknown) {
            converseCalls.push({ maxTicks, allowBurst, plan });
            wool -= 19;
            completeMsgs = 1;
            tickCb?.();
            expect(ok()).toBe(true);
            return true;
        },
        async waitUntil() {
            waitCalls++;
            return true;
        },
    };
    return {
        q: q as unknown as Parameters<typeof runSheepShearer>[0],
        stats: () => ({ waitCalls, fred2FirstDebitOk, converseCalls }),
    };
}

test('runSheepShearer exits fred 2 on the first debited ball and bursts the final two Fred pages with no post-completion wait', async () => {
    expect(FRED_COMPLETE_PLAN).toEqual(['R', 'R']);

    const f24 = mockSheepQuest(24);
    expect(await runSheepShearer(f24.q)).toEqual({ ok: true, woolLeft: 4 });
    expect(f24.stats()).toEqual({
        waitCalls: 0,
        fred2FirstDebitOk: true,
        converseCalls: [{ maxTicks: 60, allowBurst: true, plan: FRED_COMPLETE_PLAN }],
    });

    const f20 = mockSheepQuest(20);
    expect(await runSheepShearer(f20.q)).toEqual({ ok: true, woolLeft: 0 });
    expect(f20.stats()).toEqual({
        waitCalls: 0,
        fred2FirstDebitOk: true,
        converseCalls: [{ maxTicks: 60, allowBurst: true, plan: FRED_COMPLETE_PLAN }],
    });
});

test('withQuestScriptId binds quest-sheep talk plans and restores prior state on return or throw', async () => {
    const scope = globalThis as { QUEST_SCRIPT_ID?: string };
    const plans = JSON.parse(readFileSync(resolve(import.meta.dir, '../generated/talk-plans.json'), 'utf8')) as Record<string, Record<string, unknown[]>>;
    expect(plans['quest-sheep']?.['fred 1']).toHaveLength(9);
    expect(plans['quest-sheep']?.['fred 2']).toHaveLength(3);

    delete scope.QUEST_SCRIPT_ID;
    expect(await withQuestScriptId('quest-sheep', async () => scope.QUEST_SCRIPT_ID)).toBe('quest-sheep');
    expect('QUEST_SCRIPT_ID' in scope).toBe(false);

    scope.QUEST_SCRIPT_ID = 'prior-quest';
    await expect(withQuestScriptId('quest-sheep', async () => {
        expect(scope.QUEST_SCRIPT_ID).toBe('quest-sheep');
        throw Error('boom');
    })).rejects.toThrow('boom');
    expect(scope.QUEST_SCRIPT_ID).toBe('prior-quest');
    delete scope.QUEST_SCRIPT_ID;
});

test('dukeTalisman mode requires slot 28 at kitchen entry and verifies varp[63] 0->1 plus Air talisman (1438)', () => {
    const kitchenWith8Wool = (includeAxe: boolean): PracticeSave => ({
        version: 10,
        position: { x: 3208, z: 3214, level: 0 },
        skills: Array.from({ length: 21 }, (_, index) => ({ index, rawExperience: 0, xp: 0, level: 1 })),
        vars: { 29: 2, 63: 0, 179: 0, 101: 1 },
        inventories: {
            93: [
                { slot: 0, id: 315, count: 1 },
                { slot: 1, id: 2309, count: 1 },
                { slot: 2, id: 1735, count: 1 },
                ...(includeAxe ? [{ slot: 3, id: 1351, count: 1 }] : []),
                ...Array.from({ length: 8 }, (_, i) => ({ slot: 4 + i, id: 1737, count: 1 })),
            ],
            94: [{ slot: 2, id: 552, count: 1 }, { slot: 3, id: 1265, count: 1 }],
            95: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }],
        },
    });
    expect(() => requireKitchenEntry(kitchenWith8Wool(false), true)).not.toThrow();
    expect(() => requireKitchenEntry(kitchenWith8Wool(true), true)).toThrow('pack room for the wool');

    const entry = kitchenWith8Wool(false);
    const spunDuke: PracticeSave = {
        ...structuredClone(entry),
        skills: Array.from({ length: 21 }, (_, index) => ({ index, rawExperience: index === 12 ? 15_000 : 0, xp: index === 12 ? 1500 : 0, level: 1 })),
        vars: { 29: 2, 63: 1, 179: 0, 101: 1 },
        inventories: {
            ...structuredClone(entry.inventories),
            93: [
                { slot: 0, id: 315, count: 1 },
                { slot: 1, id: 2309, count: 1 },
                { slot: 2, id: 1735, count: 1 },
                ...Array.from({ length: 24 }, (_, i) => ({ slot: 3 + i, id: 1759, count: 1 })),
                { slot: 27, id: 1438, count: 1 },
            ],
        },
    };
    const afterDuke: PracticeSave = {
        ...structuredClone(spunDuke),
        skills: Array.from({ length: 21 }, (_, index) => ({ index, rawExperience: index === 12 ? 52_500 : 0, xp: index === 12 ? 5250 : 0, level: 1 })),
        vars: { 29: 2, 63: 1, 179: 22, 101: 2 },
        inventories: {
            ...structuredClone(spunDuke.inventories),
            93: [
                { slot: 0, id: 315, count: 1 },
                { slot: 1, id: 2309, count: 1 },
                { slot: 2, id: 1735, count: 1 },
                ...Array.from({ length: 4 }, (_, i) => ({ slot: 3 + i, id: 1759, count: 1 })),
                { slot: 7, id: 995, count: 60 },
                { slot: 27, id: 1438, count: 1 },
            ],
        },
    };
    const prod = { gathered: 24, spun: 24, shears: 'held' } as const;
    expect(sheepQuestWitness(entry, spunDuke, afterDuke, prod, false, 8, true)).toEqual({
        shears: 'held', gathered: 24, spun: 24, debited: 20, retained: 4, qp: 1, spinXp: 1500, questXp: 3750, coins: 60, varp: 22, dukeVarp: 1, talisman: 1,
    });
    // Non-duke mode rejects unexpected Air talisman.
    expect(() => sheepQuestWitness(entry, spunDuke, afterDuke, prod, false, 8, false)).toThrow('other pack assets');
    // Rejects started Rune Mysteries at entry, missing varp[63]=1, or missing Air talisman.
    const started = structuredClone(entry); started.vars[63] = 1;
    expect(() => sheepQuestWitness(started, spunDuke, afterDuke, prod, false, 8, true)).toThrow('Rune Mysteries');
    const noVarp = structuredClone(spunDuke); noVarp.vars[63] = 0;
    expect(() => sheepQuestWitness(entry, noVarp, afterDuke, prod, false, 8, true)).toThrow('Duke Rune Mysteries stage');
    const noTalisman = structuredClone(afterDuke); noTalisman.inventories[93] = noTalisman.inventories[93]!.filter(i => i.id !== 1438);
    expect(() => sheepQuestWitness(entry, spunDuke, noTalisman, prod, false, 8, true)).toThrow('Air talisman');
});

