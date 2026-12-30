import { expect, spyOn, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { registerSessionPrayer } from '../../core/src/prayer-guard/hold';
import * as bankTrip from '../../core/src/bank-trip';
import * as deposits from '../../core/src/deposit';
import * as walking from '../../core/src/walk';
import { woolBridgePlan } from '../src/gather/foraging';

test('the shears bridge crossing applies only to the observed Varrock surface handoff', () => {
    const from = { worldX: 3252, worldZ: 3420, level: 0 };
    const to = { x: 3152, z: 3306, level: 0 };
    expect(woolBridgePlan(from, to)?.plan.legs).toEqual([
        { kind: 'walk', to: { x: 3240, z: 3265, level: 0 } }, { kind: 'walk', to },
    ]);
    expect(woolBridgePlan({ ...from, worldZ: 3421 }, to)).toBeUndefined();
    expect(woolBridgePlan({ ...from, level: 1 }, to)).toBeUndefined();
    expect(woolBridgePlan({ ...from, worldZ: 9420 }, to)).toBeUndefined();
    expect(woolBridgePlan(from, { ...to, x: 3153 })).toBeUndefined();
});
import { levelForXp, xpForLevel } from '../../core/src/xp-curve';
import { ballsToLevel, DUKE_TALISMAN_PLAN, fireKitSlots, inSheepPen, pickWoollySheep, lightFire, runWool, sendDukeTalkPlan, SHEEP_PEN_GATE_ENTRY, spinQuestWool, takeAshes, takeGroundShears } from '../src/gather/foraging';

function spinningWheel({ dropSpins = 0, loseOutput = false, interrupt = false, spinOption = false, make10Option = false, startWool = 3, xpPerBall = 0, startXp = 0, interruptAt = 2, flickEvery = 0 } = {}) {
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
    let holds = 0;
    const submissions: number[] = [];

    const session = {
        tick: () => tick,
        onTick(callback: () => void) {
            let active = true;
            const step = () => {
                if (!active) return;
                tick++;
                if (pending && wool === 0) pending = 0;
                // The flick of a prayer clears the queue on the server.
                if (flickEvery && !holds && tick % flickEvery === 0) pending = 0;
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
                if (dropSpins-- > 0) return { success: true };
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
    registerSessionPrayer(session.sdk, () => { holds++; return { release: () => { holds--; } }; });
    return { session, submissions, sameTick, clicks, make10, makeX, holds: () => holds, supplies: () => ({ wool, balls }) };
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

test('quest wool holds the flicks of a prayer that a fight left on, and gives the guard back', async () => {
    const f = spinningWheel({ flickEvery: 2 });
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    expect(f.submissions).toEqual([3]);
    expect(f.holds()).toBe(0);
    const lost = spinningWheel({ loseOutput: true });
    await expect(spinQuestWool(lost.session, () => false)).rejects.toThrow('wool conversion unobserved');
    expect(lost.holds()).toBe(0);
});

test('quest wool rejects a debit without matching balls', async () => {
    const f = spinningWheel({ loseOutput: true });
    await expect(spinQuestWool(f.session, () => false)).rejects.toThrow('wool conversion unobserved');
});

test('quest wool clicks the wheel again when the server drops a spin, and stops after three more clicks', async () => {
    const f = spinningWheel({ dropSpins: 1 });
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    expect(f.submissions).toEqual([3, 3]);
    const dead = spinningWheel({ dropSpins: 9 });
    await expect(spinQuestWool(dead.session, () => false)).rejects.toThrow('wool conversion unobserved');
    expect(dead.submissions).toHaveLength(4);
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

test('sendDukeTalkPlan encodes DUKE_TALISMAN_PLAN at 5 events/tick and returns 0 on mock clients', async () => {
    const { ClientProt } = await import('../../../vendor/rs-sdk/server/webclient/src/io/ClientProt');
    expect(DUKE_TALISMAN_PLAN).toEqual(['R', 2461, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R']);
    expect(sendDukeTalkPlan(undefined)).toBe(0);
    expect(sendDukeTalkPlan({ chatModalId: 4882 })).toBe(0);
    const packets: [number, number][] = [];
    let flushes = 0;
    const client = {
        chatModalId: 4882,
        writeOpcode: (op: number) => { packets.push([op, -1]); },
        out: { p2: (v: number) => { packets[packets.length - 1]![1] = v; } },
        flush: () => { flushes++; },
    };
    expect(sendDukeTalkPlan(client)).toBe(2);
    expect(flushes).toBe(1);
    expect(packets).toEqual([
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
        [ClientProt.IF_BUTTON, 2461],
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
        [ClientProt.IF_BUTTON, 2461],
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
        [ClientProt.RESUME_PAUSEBUTTON, 4882],
    ]);
});

test('runWool with dukeTalisman talks to Duke on L1, descends North stairs (3204,3229), opens (3215,3225), and requires slot 28', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    const locInteracts: { x: number; z: number; id: number; op: number; level: number }[] = [];
    const talks: number[] = [];
    const packets: number[] = [];
    const client: any = {
        chatModalId: -1,
        var: { 173: 1 },
        writeOpcode: (op: number) => { packets.push(op); },
        out: { p2: () => {} },
        flush: () => {
            if (packets.length === 10) {
                state.inventory.push({ id: 1438, name: 'Air talisman', count: 1, slot: 27 });
                client.chatModalId = -1;
            }
        },
    };
    const state: any = {
        player: { worldX: 3209, worldZ: 3213, level: 0, lifeId: 0, respawnCount: 0, runEnergy: 100 },
        inventory: [
            { id: 1735, name: 'Shears', count: 1, slot: 0 },
            { id: 2309, name: 'Bread', count: 1, slot: 1 },
            { id: 315, name: 'Shrimps', count: 1, slot: 2 },
        ],
        nearbyNpcs: [
            { id: 43, index: 5, name: 'Sheep', x: 3205, z: 3266, distance: 1, reachable: true },
            { id: 741, index: 77, name: 'Duke Horacio', x: 3210, z: 3220, distance: 5, reachable: true },
        ],
        nearbyLocs: [
            { id: 1738, x: 3204, z: 3207, level: 0, distance: 2, reachable: true, name: 'Staircase', optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
            { id: 2644, x: 3209, z: 3212, level: 1, distance: 1, reachable: true, name: 'Spinning wheel', optionsWithIndex: [{ text: 'Spin', opIndex: 2 }] },
            { id: 1536, x: 3207, z: 3222, level: 1, distance: 9, name: 'Door', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
            { id: 1739, x: 3204, z: 3207, level: 1, distance: 14, name: 'Staircase', optionsWithIndex: [{ text: 'Climb-down', opIndex: 3 }] },
            { id: 1739, x: 3204, z: 3229, level: 1, distance: 8, name: 'Staircase', optionsWithIndex: [{ text: 'Climb-down', opIndex: 3 }] },
            { id: 1536, x: 3215, z: 3225, level: 0, distance: 10, name: 'Door', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
        ],
        gameMessages: [],
    };
    let pumping = false;
    const pump = () => {
        if (pumping || listeners.size === 0) return;
        pumping = true;
        queueMicrotask(() => {
            pumping = false;
            if (listeners.size === 0) return;
            tick++;
            for (const cb of [...listeners]) cb();
            if (listeners.size > 0) pump();
        });
    };
    const s: any = {
        name: 'aiob1',
        client,
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            pump();
            return () => listeners.delete(cb);
        },
        ended: new Promise(() => {}),
        direct: async () => ({ success: true }),
        sdk: {
            getState: () => state,
            getInventory: () => state.inventory,
            getSkill: () => undefined,
            getDialog: () => ({ isOpen: client.chatModalId !== -1, isWaiting: false, options: [] }),
            findNearbyLoc: (re: RegExp) => state.nearbyLocs.find((l: any) => re.test(l.name) && l.level === state.player.level) ?? null,
            sendUseItemOnNpc: async () => {
                state.inventory.push({ id: 1737, name: 'Wool', count: 1, slot: 3 });
                return { success: true };
            },
            sendUseItemOnLoc: async (slot: number) => {
                state.inventory = state.inventory.map((i: any) => (i.slot === slot ? { id: 1759, name: 'Ball of wool', count: 1, slot } : i));
                return { success: true };
            },
            sendInteractLoc: async (x: number, z: number, id: number, op: number) => {
                locInteracts.push({ x, z, id, op, level: state.player.level });
                if (id === 1738 && x === 3204 && z === 3207) {
                    Object.assign(state.player, { worldX: 3205, worldZ: 3209, level: 1 });
                } else if (id === 1739 && x === 3204 && z === 3229) {
                    Object.assign(state.player, { worldX: 3205, worldZ: 3228, level: 0 });
                } else if (id === 1536) {
                    state.nearbyLocs = state.nearbyLocs.filter((l: any) => !(l.x === x && l.z === z && l.level === state.player.level));
                }
                return { success: true };
            },
            sendTalkToNpc: async (idx: number) => {
                talks.push(idx);
                packets.length = 0;
                client.chatModalId = 4882;
                return { success: true };
            },
            sendClickDialog: async () => ({ success: true }),
            sendCloseModal: async () => ({ success: true }),
        },
        bot: {
            talkTo: async () => { throw Error('direct sendTalkToNpc expected for Duke'); },
            interactLoc: async () => ({ success: true }),
        },
    };
    const walker = spyOn(walking, 'sessionWalker').mockResolvedValue({} as any);
    const walk = spyOn(walking, 'walkPath').mockImplementation(async (_w, pts: any) => {
        const to = pts.at(-1);
        Object.assign(state.player, { worldX: to.x, worldZ: to.z });
        return { ok: true, ticks: 1, detail: 'arrived' } as any;
    });
    const go = spyOn(walking, 'goTo').mockImplementation(async (_s, _w, to: any) => {
        Object.assign(state.player, { worldX: to.x, worldZ: to.z, level: to.level });
        return { ok: true, ticks: 1, detail: 'arrived' } as any;
    });
    try {
        // Pack at 27/28 leaves room for 1 wool (28/28) but no 28th slot for Air talisman.
        const fullState = { ...state, inventory: [...state.inventory, ...Array.from({ length: 24 }, (_, i) => ({ id: 1351, name: 'Bronze axe', count: 1, slot: 3 + i }))] };
        const fullSession = { ...s, sdk: { ...s.sdk, getState: () => fullState, getInventory: () => fullState.inventory } };
        await expect(runWool(fullSession, { cap: 200, questBalls: 1, dukeTalisman: true })).rejects.toThrow('finite wool target will not fit');

        const res = await runWool(s, { cap: 200, questBalls: 1, dukeTalisman: true });
        expect(res.ok).toBe(true);
        expect(talks).toEqual([77]);
        expect(state.inventory.some((i: any) => i.id === 1438)).toBe(true);
        // Opened Duke's L1 door (3207,3222), descended North stairs (3204,3229) rather than South stairs (3204,3207), opened ground door (3215,3225).
        expect(locInteracts).toContainEqual({ x: 3207, z: 3222, id: 1536, op: 1, level: 1 });
        expect(locInteracts).toContainEqual({ x: 3204, z: 3229, id: 1739, op: 3, level: 1 });
        expect(locInteracts).not.toContainEqual({ x: 3204, z: 3207, id: 1739, op: 3, level: 1 });
        expect(locInteracts).toContainEqual({ x: 3215, z: 3225, id: 1536, op: 1, level: 0 });
    } finally {
        listeners.clear();
        walker.mockRestore();
        walk.mockRestore();
        go.mockRestore();
    }
});

/** Fred's pen and the Lumbridge Castle wheel for a finite wool order. `sheared` counts the wool cut in this run. */
function finiteWool(o: { inventory: { id: number; name: string }[]; at?: { worldX: number; worldZ: number; level: number } }) {
    let tick = 0;
    const listeners = new Set<() => void>();
    const walks: Array<{ x: number; z: number }> = [];
    const seen = { sheared: 0, spun: 0 };
    const state: any = {
        player: { ...(o.at ?? { worldX: 3197, worldZ: 3274, level: 0 }), lifeId: 0, respawnCount: 0, runEnergy: 100 },
        inventory: o.inventory.map((i, slot) => ({ ...i, count: 1, slot })),
        nearbyNpcs: [{ id: 43, index: 5, name: 'Sheep', x: 3200, z: 3266, distance: 1, reachable: true }],
        nearbyLocs: [
            { id: 1738, x: 3204, z: 3207, level: 0, distance: 2, reachable: true, name: 'Staircase', optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
            { id: 2644, x: 3209, z: 3212, level: 1, distance: 1, reachable: true, name: 'Spinning wheel', optionsWithIndex: [{ text: 'Spin', opIndex: 2 }] },
            { id: 1739, x: 3204, z: 3207, level: 1, distance: 3, reachable: true, name: 'Staircase', optionsWithIndex: [{ text: 'Climb-down', opIndex: 3 }] },
        ],
        gameMessages: [],
    };
    // One wool goes on the wheel by use; more open the Make X menu.
    let menu = false, pumping = false;
    const spin = (slots: number[]) => {
        seen.spun += slots.length;
        state.inventory = state.inventory.map((i: any) => (slots.includes(i.slot) ? { ...i, id: 1759, name: 'Ball of wool' } : i));
    };
    const pump = () => {
        if (pumping || listeners.size === 0) return;
        pumping = true;
        queueMicrotask(() => {
            pumping = false;
            if (listeners.size === 0) return;
            tick++;
            for (const cb of [...listeners]) cb();
            if (listeners.size > 0) pump();
        });
    };
    const s: any = {
        name: 'aiob1',
        client: { chatModalId: -1, var: { 173: 1 } },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); pump(); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        direct: async () => ({ success: true }),
        sdk: {
            getState: () => state,
            getInventory: () => state.inventory,
            getSkill: () => undefined,
            getDialog: () => ({ isOpen: menu, isWaiting: false, options: menu ? [{ index: 1, componentId: 8874, text: 'Ball of wool' }, { index: 4, componentId: 8871, text: 'Make X' }] : [] }),
            sendClickDialog: async () => ({ success: true }),
            sendCountDialog: async (n: number) => { menu = false; spin(state.inventory.filter((i: any) => i.id === 1737).slice(0, n).map((i: any) => i.slot)); return { success: true }; },
            findNearbyLoc: (re: RegExp) => state.nearbyLocs.find((l: any) => re.test(l.name) && l.level === state.player.level) ?? null,
            sendUseItemOnNpc: async () => { seen.sheared++; state.inventory.push({ id: 1737, name: 'Wool', count: 1, slot: state.inventory.length }); return { success: true }; },
            sendUseItemOnLoc: async (slot: number) => { spin([slot]); return { success: true }; },
            sendInteractLoc: async (x: number, _z: number, id: number) => {
                if (id === 1738 && x === 3204) Object.assign(state.player, { worldX: 3205, worldZ: 3209, level: 1 });
                else if (id === 1739 && x === 3204) Object.assign(state.player, { worldX: 3205, worldZ: 3209, level: 0 });
                return { success: true };
            },
        },
        bot: { interactLoc: async () => { menu = true; return { success: true }; } },
    };
    const walker = spyOn(walking, 'sessionWalker').mockResolvedValue({} as any);
    const walk = spyOn(walking, 'walkPath').mockImplementation(async (_w, pts: any) => {
        const to = pts.at(-1);
        walks.push({ x: to.x, z: to.z });
        Object.assign(state.player, { worldX: to.x, worldZ: to.z });
        return { ok: true, ticks: 1, detail: 'arrived' } as any;
    });
    const go = spyOn(walking, 'goTo').mockImplementation(async (_s, _w, to: any) => {
        walks.push({ x: to.x, z: to.z });
        Object.assign(state.player, { worldX: to.x, worldZ: to.z, level: to.level });
        return { ok: true, ticks: 1, detail: 'arrived' } as any;
    });
    const held = (id: number) => state.inventory.filter((i: any) => i.id === id).length;
    return { s, state, walks, seen, held, restore: () => { listeners.clear(); walker.mockRestore(); walk.mockRestore(); go.mockRestore(); } };
}

test('runWool with returnToFred=false descends South stairs and skips the return walk to Fred', async () => {
    const f = finiteWool({ inventory: [{ id: 1735, name: 'Shears' }] });
    try {
        const res = await runWool(f.s, { cap: 200, questBalls: 1, returnToFred: false });
        expect(res.ok).toBe(true);
        expect(f.state.player.level).toBe(0);
        expect(f.walks.some((p) => p.x === 3190 && p.z === 3272)).toBe(false);
        expect(f.walks.some((p) => p.x === 3197 && p.z === 3275)).toBe(false);
    } finally {
        f.restore();
    }
});

// A stop leaves the wool of the order in the pack. The next entry shears and spins only the rest.
const SHEARS = { id: 1735, name: 'Shears' }, WOOL = { id: 1737, name: 'Wool' }, BALL = { id: 1759, name: 'Ball of wool' };
for (const [label, pack, balls, sheared, spun] of [
    ['all the raw wool held needs only the wheel', [SHEARS, WOOL], 1, 0, 1],
    ['a part of the raw wool held shears the rest', [SHEARS, WOOL], 3, 2, 3],
    ['a ball held counts for the order', [SHEARS, BALL, WOOL], 3, 1, 2],
    ['raw wool held with no shears needs no shears', [WOOL], 1, 0, 1],
    ['all the balls held need nothing', [SHEARS, BALL], 1, 0, 0],
] as const) {
    test(`runWool finite order after a stop: ${label}`, async () => {
        const f = finiteWool({ inventory: [...pack], at: { worldX: 3215, worldZ: 3212, level: 0 } });
        try {
            const res = await runWool(f.s, { cap: 200, questBalls: balls, returnToFred: false });
            expect(res).toMatchObject({ ok: true, gathered: balls, spun: balls });
            expect(f.seen).toEqual({ sheared, spun });
            expect(f.held(1759)).toBe(balls);
            expect(f.held(1737)).toBe(0);
            // No walk back to the pen when no sheep is left to shear.
            if (sheared === 0) expect(f.walks.some(p => inSheepPen({ worldX: p.x, worldZ: p.z, level: 0 }))).toBe(false);
        } finally {
            f.restore();
        }
    });
}

// A coin farm after a death leaves 24 fish in a pack of 27 items (route 52799224842 seed 7).
test('runWool banks the meals of a coin farm for the wool and the shears, and keeps the quest goods', async () => {
    const TROUT = { id: 333, name: 'Trout' }, GOODS = [{ id: 4006, name: 'Gold bar' }, { id: 995, name: 'Coins' }, { id: 1963, name: 'Banana' }];
    const f = finiteWool({ inventory: [SHEARS, ...GOODS, ...Array.from({ length: 24 }, () => TROUT)] });
    const banked: number[] = [];
    let generation = 1;
    f.s.bankObservation = () => ({ generation, items: [] });
    f.s.bot.openBank = async () => { generation++; f.state.bank = { isOpen: true, items: [] }; return { success: true }; };
    f.s.bot.closeBank = async () => { delete f.state.bank; return { success: true }; };
    const open = spyOn(bankTrip, 'openBankOrChest').mockImplementation(async () => f.s.bot.openBank());
    const drop = spyOn(deposits, 'depositPack').mockImplementation(async (_s, keep: any) => {
        for (const i of f.state.inventory) if (!keep(i)) banked.push(i.id);
        f.state.inventory = f.state.inventory.filter((i: any) => keep(i));
        return 1;
    });
    try {
        const res = await runWool(f.s, { cap: 400, questBalls: 1, returnToFred: false });
        expect(res).toMatchObject({ ok: true, spun: 1 });
        expect(new Set(banked)).toEqual(new Set([333]));
        for (const i of GOODS) expect(f.held(i.id)).toBe(1);
        expect(f.state.bank).toBeUndefined();
    } finally {
        open.mockRestore();
        drop.mockRestore();
        f.restore();
    }
});

test('runWool stops when the pack has no meal to bank for the wool', async () => {
    const f = finiteWool({ inventory: [SHEARS, ...Array.from({ length: 27 }, () => ({ id: 1351, name: 'Bronze axe' }))] });
    try {
        await expect(runWool(f.s, { cap: 200, questBalls: 1 })).rejects.toThrow('finite wool target will not fit');
        expect(f.walks).toEqual([]);
    } finally {
        f.restore();
    }
});

test('runWool starting underground routes via goTo instead of raw walkPath', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    const goTargets: Array<{ x: number; z: number; level: number }> = [];
    const walkPathTargets: Array<{ x: number; z: number }> = [];
    const state: any = {
        player: { worldX: 2464, worldZ: 9897, level: 0, lifeId: 0, respawnCount: 0, runEnergy: 100 },
        inventory: [],
        groundItems: [{ id: 1735, x: 3152, z: 3306 }],
        nearbyNpcs: [{ id: 43, index: 5, name: 'Sheep', x: 3200, z: 3266, distance: 1, reachable: true }],
        nearbyLocs: [
            { id: 1738, x: 3204, z: 3207, level: 0, distance: 2, reachable: true, name: 'Staircase', optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
            { id: 2644, x: 3209, z: 3212, level: 1, distance: 1, reachable: true, name: 'Spinning wheel', optionsWithIndex: [{ text: 'Spin', opIndex: 2 }] },
            { id: 1739, x: 3204, z: 3207, level: 1, distance: 3, reachable: true, name: 'Staircase', optionsWithIndex: [{ text: 'Climb-down', opIndex: 3 }] },
        ],
        gameMessages: [],
    };
    let pumping = false;
    const pump = () => {
        if (pumping || listeners.size === 0) return;
        pumping = true;
        queueMicrotask(() => {
            pumping = false;
            if (listeners.size === 0) return;
            tick++;
            for (const cb of [...listeners]) cb();
            if (listeners.size > 0) pump();
        });
    };
    const s: any = {
        name: 'aiob1',
        client: { chatModalId: -1, var: { 173: 1 } },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); pump(); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        direct: async (cmd: any) => {
            if (cmd?.type === 'pickupItem' && cmd.itemId === 1735) {
                state.inventory.push({ id: 1735, name: 'Shears', count: 1, slot: 0 });
            }
            return { success: true };
        },
        sdk: {
            getState: () => state,
            getInventory: () => state.inventory,
            getSkill: () => undefined,
            getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
            findNearbyLoc: (re: RegExp) => state.nearbyLocs.find((l: any) => re.test(l.name) && l.level === state.player.level) ?? null,
            sendUseItemOnNpc: async () => { state.inventory.push({ id: 1737, name: 'Wool', count: 1, slot: 1 }); return { success: true }; },
            sendUseItemOnLoc: async (slot: number) => { state.inventory = state.inventory.map((i: any) => (i.slot === slot ? { id: 1759, name: 'Ball of wool', count: 1, slot } : i)); return { success: true }; },
            sendInteractLoc: async (x: number, _z: number, id: number) => {
                if (id === 1738 && x === 3204) Object.assign(state.player, { worldX: 3205, worldZ: 3209, level: 1 });
                else if (id === 1739 && x === 3204) Object.assign(state.player, { worldX: 3205, worldZ: 3209, level: 0 });
                return { success: true };
            },
        },
        bot: { interactLoc: async () => ({ success: true }) },
    };
    const walker = spyOn(walking, 'sessionWalker').mockResolvedValue({} as any);
    const walk = spyOn(walking, 'walkPath').mockImplementation(async (_w, pts: any) => {
        const to = pts.at(-1);
        walkPathTargets.push({ x: to.x, z: to.z });
        if ((state.player.worldZ ?? 0) >= 6400) throw new Error('walkPath cannot exit underground');
        Object.assign(state.player, { worldX: to.x, worldZ: to.z });
        return { ok: true, ticks: 1, detail: 'arrived' } as any;
    });
    const go = spyOn(walking, 'goTo').mockImplementation(async (_s, _w, to: any) => {
        goTargets.push({ x: to.x, z: to.z, level: to.level });
        Object.assign(state.player, { worldX: to.x, worldZ: to.z, level: to.level });
        return { ok: true, ticks: 1, detail: 'arrived' } as any;
    });
    try {
        const res = await runWool(s, { cap: 200, questBalls: 1, returnToFred: false });
        expect(res.ok).toBe(true);
        expect(goTargets[0]).toEqual({ x: 3152, z: 3306, level: 0 });
        expect(walkPathTargets.some((p) => p.x === 3152 && p.z === 3306)).toBe(false);
    } finally {
        listeners.clear();
        walker.mockRestore();
        walk.mockRestore();
        go.mockRestore();
    }
});

test('a fire in the pen gives its own ashes, and no fire lights without a tinderbox', async () => {
    let tick = 0, litAt = Infinity;
    const listeners = new Set<() => void>();
    const state = {
        player: { worldX: 3200, worldZ: 3265, level: 0 }, nearbyLocs: [] as { name: string; x: number; z: number }[],
        groundItems: [{ id: 592, x: 3204, z: 3265 }], inventory: [{ id: 590, slot: 0, count: 1 }, { id: 1511, slot: 1, count: 1 }, { id: 1511, slot: 2, count: 1 }],
    };
    const sent: any[] = [];
    const timer = setInterval(() => {
        tick++;
        if (tick === litAt + 4) state.nearbyLocs = [{ name: 'Fire', x: 3200, z: 3265 }];
        if (tick === litAt + 120) { state.nearbyLocs = []; state.groundItems.push({ id: 592, x: 3200, z: 3265 }); }
        for (const l of [...listeners]) l();
    }, 0);
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        sdk: { getState: () => state, getInventory: () => state.inventory },
        direct: async (m: any) => {
            sent.push(m);
            if (m.type === 'useItemOnItem') { litAt = tick; state.inventory = state.inventory.filter(i => i.slot !== m.targetSlot); }
            else { state.groundItems = state.groundItems.filter(i => i.x !== m.x); state.inventory.push({ id: 592, slot: 1, count: 1 }); }
            return { success: true };
        },
    } as unknown as Session;
    try {
        const fire = await lightFire(s, () => false);
        expect(fire).toMatchObject({ x: 3200, z: 3265 });
        expect(await takeAshes(s, fire!, () => false)).toBe(true);
        expect(sent.map(m => m.type)).toEqual(['useItemOnItem', 'pickupItem']);
        expect(sent[1]).toMatchObject({ x: 3200, z: 3265, itemId: 592 });
        // The second log stays for Monk's Friend.
        expect(state.inventory.filter(i => i.id === 1511)).toHaveLength(1);
        state.inventory = state.inventory.filter(i => i.id !== 590);
        expect(await lightFire(s, () => false)).toBeUndefined();
    } finally { clearInterval(timer); }
});

test('the wait for the ashes stands beside the fire, inside the sight of 15 tiles', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => { tick++; for (const l of [...listeners]) l(); }, 0);
    const state = { player: { worldX: 3203, worldZ: 3258, level: 0 }, inventory: [] as { id: number; count: number }[], groundItems: [] as { id: number; x: number; z: number }[] };
    const s = {
        tick: () => tick, onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); }, ended: new Promise(() => {}),
        sdk: { getState: () => state },
        direct: async () => { state.groundItems = []; state.inventory.push({ id: 592, count: 1 }); return { success: true }; },
    } as unknown as Session;
    const walker = spyOn(walking, 'sessionWalker').mockResolvedValue({} as any);
    const to: any[] = [];
    const walk = spyOn(walking, 'walkPath').mockImplementation(async (_w, pts: any) => {
        to.push(pts.at(-1));
        Object.assign(state.player, { worldX: pts.at(-1).x, worldZ: pts.at(-1).z });
        state.groundItems = [{ id: 592, x: 3197, z: 3274 }];
        return { ok: true, ticks: 8, detail: 'arrived' } as any;
    });
    try {
        expect(await takeAshes(s, { x: 3197, z: 3274, tick: 0 }, () => false)).toBe(true);
        expect(to).toEqual([{ x: 3197, z: 3274, tol: 2 }]);
        // In sight already: no walk, only the pickup.
        state.groundItems = [{ id: 592, x: 3190, z: 3270 }];
        expect(await takeAshes(s, { x: 3190, z: 3270, tick: 0 }, () => false)).toBe(true);
        expect(to).toHaveLength(1);
    } finally { clearInterval(timer); walker.mockRestore(); walk.mockRestore(); }
});

test('the ground shears are clicked again when the server drops a click', async () => {
    const take = async (dropped: number, stock = true) => {
        let tick = 0, clicks = 0;
        const listeners = new Set<() => void>();
        const state = { player: { worldX: 3151, worldZ: 3305, level: 0 }, inventory: [] as { id: number; count: number }[], groundItems: stock ? [{ id: 1735, x: 3152, z: 3306 }] : [] };
        const timer = setInterval(() => { tick++; for (const l of [...listeners]) l(); }, 0);
        const s = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            sdk: { getState: () => state },
            direct: async () => {
                if (++clicks > dropped) { state.groundItems = []; state.inventory.push({ id: 1735, count: 1 }); }
                return { success: true };
            },
        } as unknown as Session;
        const error = await takeGroundShears(s, () => false).then(() => '', e => String(e));
        clearInterval(timer);
        return { clicks, tick, error, held: state.inventory.length };
    };
    expect(await take(0)).toMatchObject({ clicks: 1, error: '', held: 1 });
    const again = await take(1);
    expect(again).toMatchObject({ clicks: 2, error: '', held: 1 });
    expect(again.tick).toBeLessThan(12);
    expect(await take(9)).toMatchObject({ clicks: 4, error: 'Error: ground shears pickup unobserved (stuck)', held: 0 });
    expect(await take(0, false)).toMatchObject({ clicks: 0, error: 'Error: ground shears unavailable' });
});

test('the fire kit counts only the slots of what the pack lacks', () => {
    expect(fireKitSlots([])).toBe(3);
    expect(fireKitSlots([{ id: 590, count: 1 }, { id: 1511, count: 1 }])).toBe(1);
    expect(fireKitSlots([{ id: 590, count: 1 }, { id: 1511, count: 1 }, { id: 1511, count: 1 }])).toBe(0);
});

test('a pack with room for the wool but not for the fire kit takes no log and does not stop', async () => {
    const inventory = Array.from({ length: 4 }, (_, slot) => ({ id: 329, name: 'Salmon', count: 1, slot }));
    const state = { tick: 1, player: { worldX: 3092, worldZ: 3245, level: 0 }, inventory, groundItems: [], nearbyLocs: [], nearbyNpcs: [] };
    const opened: string[] = [];
    const s = {
        tick: () => 1, ended: new Promise(() => {}), onTick: () => () => {}, transport: { onMessage: () => () => {} }, onMessage: () => () => {},
        sdk: { getState: () => state, getInventory: () => inventory, getSkill: () => ({ level: 99, baseLevel: 99 }) },
        bot: { openBank: async () => { opened.push('bank'); return { success: true }; } },
    } as any;
    const walker = spyOn(walking, 'sessionWalker').mockResolvedValue({} as any);
    const stop = Error('walks to the shears');
    const walk = spyOn(walking, 'walkPath').mockRejectedValue(stop), go = spyOn(walking, 'goTo').mockRejectedValue(stop);
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
        await expect(runWool(s, { cap: 200, questBalls: 23, ashes: true })).rejects.toThrow('walks to the shears');
        expect(opened).toEqual([]);
        expect(log.mock.calls.flat().join(' ')).toContain('WOOL_FIRE_KIT {"fits":false,"ok":false');
    } finally { walker.mockRestore(); walk.mockRestore(); go.mockRestore(); log.mockRestore(); }
});
