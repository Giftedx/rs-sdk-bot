import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { levelForXp, xpForLevel } from '../../core/src/xp-curve';
import { ballsToLevel, inSheepPen, pickWoollySheep, SHEEP_PEN_GATE_ENTRY, spinQuestWool } from '../src/gather/foraging';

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

// Tick-accurate double of spinning.rs2: OPLOCU converts immediately on tick T and sets p_delay(2) (delayedUntil = T + 3,
// blocking packets until T + 4 and firing any advancestat level-up modal on T + 3); Make 10 converts after 3 then 2 ticks.
function timedSpinningWheel({ startWool = 24, xpPerBall = 62.5, startXp = 0 } = {}) {
    const makeX = { componentId: 8871, index: 4, text: 'Make X' };
    const make10 = { componentId: 8872, index: 3, text: 'Make 10' };
    const wheel = { id: 2644, x: 3209, z: 3212, distance: 1, optionsWithIndex: [{ text: 'Spin', opIndex: 2 }] };
    let wool = startWool;
    let balls = 0;
    let xp = startXp;
    let level = levelForXp(startXp);
    let tick = 0;
    let delayed = false;
    let delayedUntil = -1;
    let pendingLevelUp = false;
    let levelUp = false;
    let menu = false;
    let prompt = false;
    let weakLeft = 0;
    let weakDue = -1;
    let queuedOp: null | { kind: 'locU'; slot: number } | { kind: 'spin' } | { kind: 'click'; index: number } | { kind: 'count'; amount: number } = null;
    let queuedClose = false;
    const events: { tick: number; kind: string }[] = [];
    const refused: { tick: number; kind: string }[] = [];
    const clicks: number[] = [];
    const submissions: number[] = [];

    const invItems = () => [
        ...Array.from({ length: wool }, (_, i) => ({ name: 'Wool', count: 1, slot: i })),
        ...Array.from({ length: balls }, (_, i) => ({ name: 'Ball of wool', count: 1, slot: wool + i })),
    ];

    const grantBall = () => {
        wool--;
        balls++;
        xp += xpPerBall;
        const nextLevel = levelForXp(xp);
        if (nextLevel > level) {
            level = nextLevel;
            pendingLevelUp = true;
        }
    };

    const session = {
        tick: () => tick,
        onTick(callback: () => void) {
            let active = true;
            const step = () => {
                if (!active) return;
                tick++;
                // processClientsIn: packets sent in response to tick - 1 land before processPlayers clears delayed.
                let interaction: null | 'locU' | 'spin' = null;
                const op = queuedOp;
                queuedOp = null;
                const reqClose = queuedClose;
                queuedClose = false;
                if (op?.kind === 'locU') {
                    if (delayed) refused.push({ tick, kind: 'locU' });
                    else interaction = 'locU';
                } else if (op?.kind === 'spin') {
                    if (delayed) refused.push({ tick, kind: 'spin' });
                    else interaction = 'spin';
                } else if (op?.kind === 'click') {
                    clicks.push(op.index);
                    menu = false;
                    if (op.index === make10.index) {
                        weakLeft = 10;
                        weakDue = tick + 3;
                    } else {
                        prompt = true;
                    }
                } else if (op?.kind === 'count') {
                    submissions.push(op.amount);
                    prompt = false;
                    weakLeft = op.amount;
                    weakDue = tick + 3;
                }

                // processPlayers: clear p_delay at delayedUntil, close modal, run weakqueue, engineQueue, then interaction.
                if (delayed && tick >= delayedUntil) delayed = false;
                if (reqClose) {
                    levelUp = false;
                    weakLeft = 0;
                }
                if (!delayed && !levelUp && weakLeft > 0 && tick >= weakDue) {
                    grantBall();
                    weakLeft--;
                    weakDue = weakLeft > 0 && wool > 0 ? tick + 3 : -1;
                }
                if (!delayed && !levelUp && pendingLevelUp) {
                    pendingLevelUp = false;
                    levelUp = true;
                    weakLeft = 0;
                }
                if (!delayed && !levelUp && interaction === 'locU' && wool > 0) {
                    events.push({ tick, kind: 'locU' });
                    grantBall();
                    delayed = true;
                    delayedUntil = tick + 3;
                } else if (!delayed && !levelUp && interaction === 'spin') {
                    events.push({ tick, kind: 'spin' });
                    menu = true;
                }

                callback();
                queueMicrotask(step);
            };
            queueMicrotask(step);
            return () => { active = false; };
        },
        bot: {
            async interactLoc() {
                queuedOp = { kind: 'spin' };
                return { success: true };
            },
        },
        sdk: {
            findNearbyLoc: () => wheel,
            getInventory: invItems,
            getSkill: (name: string) => name === 'Crafting' ? { name, level, baseLevel: level, experience: xp } : undefined,
            getState: () => ({ inventory: invItems() }),
            getDialog: () => levelUp ? {
                isOpen: true, pageId: 'crafting-level', options: [{ index: 9, text: 'Click here to continue' }],
            } : menu ? {
                isOpen: true, options: [makeX, make10, { componentId: 8874, index: 1, text: '\\n\\n\\n\\nWool' }],
            } : null,
            async sendUseItemOnLoc(slot: number, x: number, z: number, id: number) {
                expect([x, z, id]).toEqual([wheel.x, wheel.z, wheel.id]);
                queuedOp = { kind: 'locU', slot };
                return { success: true };
            },
            async sendInteractLoc(x: number, z: number, id: number, option: number) {
                expect([x, z, id, option]).toEqual([wheel.x, wheel.z, wheel.id, 2]);
                queuedOp = { kind: 'spin' };
                return { success: true };
            },
            async sendClickDialog(index: number) {
                if (levelUp) return { success: false };
                queuedOp = { kind: 'click', index };
                return { success: true };
            },
            async sendCountDialog(amount: number) {
                expect(prompt).toBe(true);
                queuedOp = { kind: 'count', amount };
                return { success: true };
            },
            async sendCloseModal() {
                expect(levelUp).toBe(true);
                queuedClose = true;
                events.push({ tick: tick + 1, kind: 'close' });
                return { success: true };
            },
        },
    } as unknown as Session;
    return {
        session, events, refused, clicks, submissions, make10, makeX,
        state: () => ({ wool, balls, xp, level, tick, delayed, levelUp, pendingLevelUp }),
    };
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

test('the sheep pen holds the stile landing and SE-gate entry and not the ground outside its fences', () => {
    expect(SHEEP_PEN_GATE_ENTRY).toEqual({ x: 3211, z: 3262 });
    expect(inSheepPen({ worldX: SHEEP_PEN_GATE_ENTRY.x, worldZ: SHEEP_PEN_GATE_ENTRY.z, level: 0 })).toBe(true);
    expect(inSheepPen({ worldX: 3197, worldZ: 3275, level: 0 })).toBe(true);
    expect(inSheepPen({ worldX: 3197, worldZ: 3278, level: 0 })).toBe(false);
    expect(inSheepPen({ worldX: 3213, worldZ: 3262, level: 0 })).toBe(false);
    expect(inSheepPen({ worldX: 3213, worldZ: 3266, level: 0 })).toBe(false);
    expect(inSheepPen({ worldX: 3200, worldZ: 3270, level: 1 })).toBe(false);
});

test('pickWoollySheep skips recently escaped sheep when another woolly sheep is nearby and never idles on the sole sheep', () => {
    const escapedAt = new Map([[10, 100]]);
    const npcs = [
        { id: 42, index: 9, distance: 1, reachable: true },
        { id: 43, index: 10, distance: 1, reachable: true },
        { id: 43, index: 11, distance: 3, reachable: true },
    ];
    // Within 5 ticks of escape, sheep 10 carries a +4 distance penalty (1 + 4 = 5 > 3), so sheep 11 wins.
    expect(pickWoollySheep(npcs, escapedAt, 102)?.index).toBe(11);
    expect(pickWoollySheep(npcs, escapedAt, 105)?.index).toBe(11);
    // After 5 ticks the escape penalty expires and the closer sheep wins again.
    expect(pickWoollySheep(npcs, escapedAt, 106)?.index).toBe(10);
    // When the escaped sheep is the sole woolly sheep, return it rather than idling.
    expect(pickWoollySheep([npcs[0]!, npcs[1]!], escapedAt, 101)?.index).toBe(10);
});

test('pickWoollySheep filters unreachable sheep and falls back when none report reachable', () => {
    const escapedAt = new Map<number, number>();
    const mixed = [
        { id: 43, index: 1, distance: 1, reachable: false },
        { id: 43, index: 2, distance: 6, reachable: true },
    ];
    expect(pickWoollySheep(mixed, escapedAt, 50)?.index).toBe(2);
    const allBlocked = [
        { id: 43, index: 1, distance: 4, reachable: false },
        { id: 43, index: 2, distance: 2, reachable: false },
    ];
    expect(pickWoollySheep(allBlocked, escapedAt, 50)?.index).toBe(2);
});

test('pickWoollySheep prefers woolly sheep inside Fred pen over wanderers outside the gate', () => {
    const escapedAt = new Map<number, number>();
    const mixed = [
        { id: 43, index: 1, distance: 2, x: 3214, z: 3259, reachable: true },
        { id: 43, index: 2, distance: 5, x: 3209, z: 3262, reachable: true },
    ];
    expect(pickWoollySheep(mixed, escapedAt, 150)?.index).toBe(2);
    expect(pickWoollySheep([mixed[0]!], escapedAt, 150)?.index).toBe(1);
    expect(pickWoollySheep([mixed[0]!], escapedAt, 150, { insideOnly: true })).toBeUndefined();
    expect(pickWoollySheep(mixed, escapedAt, 150, { insideOnly: true })?.index).toBe(2);
});

test('spinQuestWool uses OPLOCU on a single wool and waits through p_delay(2) so level-up closes cleanly', async () => {
    const f = timedSpinningWheel({ startWool: 1, xpPerBall: 62.5, startXp: xpForLevel(2) - 50 });
    expect(await spinQuestWool(f.session, () => false)).toBe(1);
    expect(f.refused).toEqual([]);
    expect(f.clicks).toEqual([]);
    expect(f.submissions).toEqual([]);
    expect(f.events).toEqual([
        { tick: 1, kind: 'locU' },
        { tick: 5, kind: 'close' },
    ]);
    expect(f.state()).toMatchObject({ wool: 0, balls: 1, level: 2, tick: 4, delayed: false });
});

test('spinQuestWool hybridizes OPLOCU for first-ball measurement and 1-ball level-ups with Make 10 for 2+ ball batches', async () => {
    const f = timedSpinningWheel({ startWool: 24, xpPerBall: 62.5, startXp: 0 });
    expect(await spinQuestWool(f.session, () => false)).toBe(24);
    expect(f.refused).toEqual([]);
    expect(f.submissions).toEqual([]);
    // Balls 1, 2 (lvl 2), 3 (lvl 3), and 6 (lvl 5) use OPLOCU at 4-tick cadence; all 9 multi-ball batches use Make 10.
    const locUTicks = f.events.filter(e => e.kind === 'locU').map(e => e.tick);
    const spinTicks = f.events.filter(e => e.kind === 'spin').map(e => e.tick);
    expect(locUTicks).toEqual([1, 5, 9, 21]);
    expect(spinTicks[0]).toBe(13); // 4 ticks after ball 3 OPLOCU at tick 9
    expect(spinTicks[1]).toBe(25); // 4 ticks after ball 6 OPLOCU at tick 21
    expect(f.clicks).toHaveLength(9);
    expect(f.clicks.every(c => c === f.make10.index)).toBe(true);
    // 4 OPLOCU balls (16t) + 7 x 2-ball Make 10 (56t) + 2 x 3-ball Make 10 (22t) = 94t from tick 1 -> tick 94.
    expect(f.state()).toMatchObject({ wool: 0, balls: 24, xp: 1500, level: 13, tick: 94, delayed: false });
});
