import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { spinQuestWool } from '../src/gather/foraging';

function spinningWheel({
    loseOutput = false,
    interrupt = false,
    spinOption = false,
    withMake10 = false,
    initialWool = 3,
    craftingLevel = 1,
    craftingXp = 0,
} = {}) {
    const rawItem = { name: 'Wool', count: 1 };
    const ballItem = { name: 'Ball of wool', count: 1 };
    const makeX = { componentId: 8871, index: 4, text: 'Make X' };
    const make10 = { componentId: 8872, index: 3, text: 'Make 10' };
    const wheel = { id: 2644, x: 3209, z: 3213, ...(spinOption ? { optionsWithIndex: [{ text: 'Spin', opIndex: 2 }] } : {}) };
    const sameTick: { close: number; click: number }[] = [];
    const dialogClicks: number[] = [];
    let closedAt = -1;
    let wool = initialWool;
    let balls = 2;
    let pending = 0;
    let tick = 0;
    let menu = false;
    let prompt = false;
    let levelUp = false;
    const submissions: number[] = [];

    const session = {
        tick: () => tick,
        onTick(callback: () => void) {
            let active = true;
            const step = () => {
                if (!active) return;
                tick++;
                if (pending && tick % 2 === 0) {
                    pending--;
                    wool--;
                    if (!loseOutput) balls++;
                    if (interrupt && wool === 2) {
                        pending = 0;
                        levelUp = true;
                    }
                }
                callback();
                queueMicrotask(step);
            };
            queueMicrotask(step);
            return () => { active = false; };
        },
        bot: {
            async interactLoc(target: unknown, option: string) {
                expect(target).toBe(wheel);
                expect(option).toBe('Spin');
                menu = true;
                return { success: true };
            },
        },
        sdk: {
            findNearbyLoc: () => wheel,
            getSkill: (name: string) => name === 'Crafting' ? { name: 'Crafting', level: craftingLevel, baseLevel: craftingLevel, experience: craftingXp } : undefined,
            getState: () => ({ inventory: [
                ...Array.from({ length: wool }, () => rawItem),
                ...Array.from({ length: balls }, () => ballItem),
            ] }),
            getDialog: () => levelUp ? {
                isOpen: true, pageId: 'crafting-level', options: [{ index: 9, text: 'Click here to continue' }],
            } : menu ? {
                isOpen: true, options: [
                    makeX,
                    ...(withMake10 ? [make10] : []),
                    { componentId: 8874, index: 1, text: '\\n\\n\\n\\nWool' },
                    { componentId: 8875, index: 8, text: 'Make X' },
                ],
            } : null,
            async sendClickDialog(index: number) {
                if (levelUp) return { success: false };
                dialogClicks.push(index);
                if (withMake10 && index === make10.index) {
                    menu = false;
                    pending = Math.min(wool, 10);
                    return { success: true };
                }
                expect(index).toBe(makeX.index);
                menu = false;
                prompt = true;
                return { success: true };
            },
            async sendCountDialog(amount: number) {
                expect(prompt).toBe(true);
                submissions.push(amount);
                prompt = false;
                pending = amount;
                return { success: true };
            },
            async sendCloseModal() {
                expect(levelUp).toBe(true);
                levelUp = false;
                closedAt = tick;
                return { success: true };
            },
            async sendInteractLoc(x: number, z: number, id: number, option: number) {
                expect([x, z, id, option]).toEqual([wheel.x, wheel.z, wheel.id, 2]);
                sameTick.push({ close: closedAt, click: tick });
                menu = true;
                return { success: true };
            },
        },
    } as unknown as Session;
    return { session, submissions, dialogClicks, sameTick, supplies: () => ({ wool, balls }) };
}

test('quest wool submits one wool batch and counts only the new balls', async () => {
    const f = spinningWheel();
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    expect(f.submissions).toEqual([3]);
    expect(f.supplies()).toEqual({ wool: 0, balls: 5 });
});

test('quest wool rejects a debit without matching balls', async () => {
    const f = spinningWheel({ loseOutput: true });
    await expect(spinQuestWool(f.session, () => false)).rejects.toThrow('wool conversion unobserved');
});

test('quest wool resumes an interrupted batch with only the remaining wool', async () => {
    const f = spinningWheel({ interrupt: true });
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    expect(f.submissions).toEqual([3, 2]);
});

test('after a level-up the close and the wheel click go out in the same tick', async () => {
    const f = spinningWheel({ interrupt: true, spinOption: true });
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    expect(f.submissions).toEqual([3, 2]);
    expect(f.sameTick).toHaveLength(1);
    expect(f.sameTick[0]!.click).toBe(f.sameTick[0]!.close);
});

test('quest wool uses Make 10 without count dialog when a level-up falls within 10 balls and reopens if 10 finish without leveling', async () => {
    const f = spinningWheel({ withMake10: true, initialWool: 12, craftingLevel: 1, craftingXp: 0 });
    expect(await spinQuestWool(f.session, () => false)).toBe(12);
    expect(f.dialogClicks).toEqual([3, 3]);
    expect(f.submissions).toEqual([]);
    expect(f.supplies()).toEqual({ wool: 0, balls: 14 });
});

test('quest wool falls back to Make X when >10 wool remain and Crafting will not level within 10 balls', async () => {
    const f = spinningWheel({ withMake10: true, initialWool: 12, craftingLevel: 99, craftingXp: 13_034_431 });
    expect(await spinQuestWool(f.session, () => false)).toBe(12);
    expect(f.dialogClicks).toEqual([4]);
    expect(f.submissions).toEqual([12]);
    expect(f.supplies()).toEqual({ wool: 0, balls: 14 });
});
