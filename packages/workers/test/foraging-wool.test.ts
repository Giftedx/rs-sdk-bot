import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { xpForLevel } from '../../core/src/xp-curve';
import { ballsToLevel, inSheepPen, spinQuestWool } from '../src/gather/foraging';

function spinningWheel({ loseOutput = false, interrupt = false, spinOption = false, make10Option = false, startWool = 3, xpPerBall = 0, startXp = 0, interruptAt = 2 } = {}) {
    const rawItem = { name: 'Wool', count: 1 };
    const ballItem = { name: 'Ball of wool', count: 1 };
    const makeX = { componentId: 8871, index: 4, text: 'Make X' };
    const make10 = { componentId: 8872, index: 3, text: 'Make 10' };
    const clicks: number[] = [];
    const wheel = { id: 2644, x: 3209, z: 3213, ...(spinOption ? { optionsWithIndex: [{ text: 'Spin', opIndex: 2 }] } : {}) };
    const sameTick: { close: number; click: number }[] = [];
    let closedAt = -1;
    let wool = startWool;
    let balls = 2;
    let xp = startXp;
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
                if (pending && wool === 0) pending = 0;
                if (pending && tick % 2 === 0) {
                    pending--;
                    wool--;
                    xp += xpPerBall;
                    if (!loseOutput) balls++;
                    if (interrupt && wool === interruptAt) {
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
            getSkill: (name: string) => name === 'Crafting' && xpPerBall ? { name, level: 1, baseLevel: 1, experience: xp } : undefined,
            getState: () => ({ inventory: [
                ...Array.from({ length: wool }, () => rawItem),
                ...Array.from({ length: balls }, () => ballItem),
            ] }),
            getDialog: () => levelUp ? {
                isOpen: true, pageId: 'crafting-level', options: [{ index: 9, text: 'Click here to continue' }],
            } : menu ? {
                isOpen: true, options: [makeX, ...(make10Option ? [make10] : []), { componentId: 8874, index: 1, text: '\\n\\n\\n\\nWool' }, { componentId: 8875, index: 8, text: 'Make X' }],
            } : null,
            async sendClickDialog(index: number) {
                if (levelUp) return { success: false };
                clicks.push(index);
                menu = false;
                if (index === make10.index && make10Option) {
                    pending = 10;
                    return { success: true };
                }
                expect(index).toBe(makeX.index);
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
    return { session, submissions, sameTick, clicks, make10, makeX, supplies: () => ({ wool, balls }) };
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

test('ten wool or fewer start with Make 10 and no count prompt', async () => {
    const f = spinningWheel({ make10Option: true });
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    expect(f.clicks).toEqual([f.make10.index]);
    expect(f.submissions).toEqual([]);
});

test('more than ten wool with no level-up in view keeps one Make X batch', async () => {
    const f = spinningWheel({ make10Option: true, startWool: 24 });
    expect(await spinQuestWool(f.session, () => false)).toBe(24);
    expect(f.clicks).toEqual([f.makeX.index]);
    expect(f.submissions).toEqual([24]);
});

test('a level-up due within nine balls restarts with Make 10', async () => {
    const f = spinningWheel({ make10Option: true, startWool: 24, interrupt: true, interruptAt: 20, xpPerBall: 62.5, startXp: xpForLevel(51) - 750, spinOption: true });
    expect(await spinQuestWool(f.session, () => false)).toBe(24);
    // 4 balls give 250 XP, so 8 balls remain to level 51: Make 10. Ten more balls leave 10 wool: Make 10 again.
    expect(f.clicks).toEqual([f.makeX.index, f.make10.index, f.make10.index]);
    expect(f.submissions).toEqual([24]);
    expect(f.supplies()).toEqual({ wool: 0, balls: 26 });
});

test('balls to the next level use the server curve', () => {
    expect(ballsToLevel(undefined, 62.5)).toBe(Infinity);
    expect(ballsToLevel(1000, undefined)).toBe(Infinity);
    expect(ballsToLevel(xpForLevel(51) - 500, 62.5)).toBe(8);
    expect(ballsToLevel(xpForLevel(51) - 501, 62.5)).toBe(9);
    expect(ballsToLevel(xpForLevel(99), 62.5)).toBe(Infinity);
});

test('the sheep pen holds the stile landing and not the ground outside its fences', () => {
    expect(inSheepPen({ worldX: 3197, worldZ: 3275, level: 0 })).toBe(true);
    expect(inSheepPen({ worldX: 3197, worldZ: 3278, level: 0 })).toBe(false);
    expect(inSheepPen({ worldX: 3213, worldZ: 3266, level: 0 })).toBe(false);
    expect(inSheepPen({ worldX: 3200, worldZ: 3270, level: 1 })).toBe(false);
});
