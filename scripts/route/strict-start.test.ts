// Unit tests for pipelined Tutorial Island skip (skipTutorialFast) and fallback guards.
import { describe, expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { ClientProt } from '../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { skipTutorialFast } from '../fast-skills-lib';

const STARTER_PACK = [
    { id: 1351, count: 1 },
    { id: 590, count: 1 },
    { id: 303, count: 1 },
    { id: 315, count: 1 },
    { id: 1925, count: 1 },
    { id: 1931, count: 1 },
    { id: 2309, count: 1 },
    { id: 1265, count: 1 },
    { id: 1205, count: 1 },
    { id: 1277, count: 1 },
    { id: 1171, count: 1 },
    { id: 841, count: 1 },
    { id: 882, count: 25 },
    { id: 556, count: 25 },
    { id: 558, count: 15 },
    { id: 555, count: 6 },
    { id: 557, count: 4 },
    { id: 559, count: 2 },
];

type RawPacket = { tick: number; opcode: number; arg: number };
type DirectRecord = { tick: number; action: Record<string, unknown> };

interface TutorialSimOpts {
    startPos?: { worldX: number; worldZ: number; level: number };
    rawClient?: boolean;
    mapLive?: boolean;
    guideVisibleFromTick?: number;
    dropRawBurstOnce?: boolean;
    initialChoiceOpen?: boolean;
}

function createTutorialSim(opts: TutorialSimOpts = {}) {
    let tick = 1;
    let pos = opts.startPos ? { ...opts.startPos } : { worldX: 3094, worldZ: 3106, level: 0 };
    const offIsland = () => pos.worldZ > 3140;
    let modalOpen = !offIsland() && !opts.initialChoiceOpen;
    let modalInterface = modalOpen ? 3559 : -1;
    let tutorial = offIsland() ? 1000 : opts.initialChoiceOpen ? 1 : 0;
    let queuedDesignDone = false;
    let pendingNpcInteract: number | null = null;
    let dialogStage: 'none' | 'skip_prompt' | 'skip_choice' | 'live_1' | 'live_2' = opts.initialChoiceOpen ? 'skip_choice' : 'none';
    let chatModalId = opts.initialChoiceOpen ? 2459 : -1;
    let resumedPauseButton = false;
    let resumeButtons: number[] = opts.initialChoiceOpen ? [2461, 2462] : [];
    let recentDialogs: Array<{ tick: number; interfaceId: number; text: string[] }> = opts.initialChoiceOpen
        ? [{ tick: 1, interfaceId: 4882, text: ['RuneScape Guide', 'Do you want to skip the tutorial?'] }]
        : [];
    let inventory: Array<{ id: number; count: number }> = [];
    let dropRawBurst = opts.dropRawBurstOnce ?? false;

    const listeners = new Set<() => void>();
    const rawPackets: RawPacket[] = [];
    const directCalls: DirectRecord[] = [];
    const userEventsByTick = new Map<number, number>();
    const pendingInTick: Array<() => void> = [];
    let pendingOpcode: number | null = null;
    let flushedInTick = false;

    const addUserEvents = (count: number) => {
        const next = (userEventsByTick.get(tick) ?? 0) + count;
        if (next > 5) throw Error(`USER_EVENT limit exceeded on tick ${tick}: ${next}`);
        userEventsByTick.set(tick, next);
    };

    const completeTutorial = () => {
        pos = { worldX: 3222, worldZ: 3222, level: 0 };
        tutorial = 1000;
        dialogStage = 'none';
        chatModalId = -1;
        resumedPauseButton = false;
        resumeButtons = [];
        inventory = STARTER_PACK.map(i => ({ ...i }));
    };

    const openDialogText = (): string[] => {
        if (dialogStage === 'skip_prompt') return ['RuneScape Guide', 'Do you want to skip the tutorial?'];
        if (dialogStage === 'skip_choice') return ['Yes please.', 'No, thank you.'];
        if (dialogStage === 'live_1') return ['RuneScape Guide', 'Greetings! I see you are a new arrival to this land.'];
        if (dialogStage === 'live_2') return ['RuneScape Guide', 'You have already learnt the first thing needed to succeed.'];
        return [];
    };

    const openDialogOptions = () => {
        if (dialogStage === 'skip_prompt' || dialogStage === 'live_1' || dialogStage === 'live_2') {
            return [{ index: 1, text: 'Click here to continue', componentId: 4886, buttonType: 6 }];
        }
        if (dialogStage === 'skip_choice') {
            return [
                { index: 1, text: 'Yes please.', componentId: 2461, buttonType: 1 },
                { index: 2, text: 'No, thank you.', componentId: 2462, buttonType: 1 },
            ];
        }
        return [];
    };

    const handleResume = () => {
        if (resumeButtons.length > 0) return;
        if (dialogStage === 'skip_prompt') {
            dialogStage = 'skip_choice';
            chatModalId = 2459;
            resumedPauseButton = false;
            resumeButtons = [2461, 2462];
            recentDialogs.unshift({ tick, interfaceId: 2459, text: openDialogText() });
        } else if (dialogStage === 'live_1') {
            dialogStage = 'live_2';
            chatModalId = 4887;
            resumedPauseButton = false;
            recentDialogs.unshift({ tick, interfaceId: 4887, text: openDialogText() });
        } else if (dialogStage === 'live_2') {
            // End of map_live=true mock conversation; leave dialog closed.
            dialogStage = 'none';
            chatModalId = -1;
            resumedPauseButton = false;
        }
    };

    const handleIfButton = (comId: number) => {
        if (!resumeButtons.includes(comId)) return;
        resumeButtons = [];
        if (dialogStage === 'skip_choice' && comId === 2461) {
            completeTutorial();
        } else if (dialogStage === 'skip_choice' && comId === 2462) {
            dialogStage = 'live_1';
            chatModalId = 4887;
            resumedPauseButton = false;
            recentDialogs.unshift({ tick, interfaceId: 4887, text: openDialogText() });
        }
    };

    const stepServer = () => {
        // 1. processClientsIn (up to USER_EVENT.limit = 5)
        const batch = pendingInTick.splice(0);
        for (const fn of batch) fn();

        // 2. processQueues BEFORE processInteraction (World.ts:897 vs 913)
        if (queuedDesignDone && !modalOpen) {
            queuedDesignDone = false;
            tutorial = 1;
        }

        // 3. processInteraction
        if (pendingNpcInteract === 12 && !modalOpen) {
            pendingNpcInteract = null;
            if (tutorial === 1) {
                if (opts.mapLive) {
                    dialogStage = 'live_1';
                    chatModalId = 4887;
                } else {
                    dialogStage = 'skip_prompt';
                    chatModalId = 4882;
                }
                resumedPauseButton = false;
                resumeButtons = [];
                recentDialogs.unshift({ tick, interfaceId: chatModalId, text: openDialogText() });
            }
        }

        tick++;
        flushedInTick = false;
        for (const cb of [...listeners]) cb();
    };

    const client = opts.rawClient === false
        ? {}
        : {
              get chatModalId() { return chatModalId; },
              get resumedPauseButton() { return resumedPauseButton; },
              set resumedPauseButton(v: boolean) { resumedPauseButton = v; },
              dialogInputOpen: false,
              getDialogText: () => openDialogText(),
              writeOpcode(opcode: number) {
                  pendingOpcode = opcode;
              },
              out: {
                  p2(arg: number) {
                      const opcode = pendingOpcode;
                      pendingOpcode = null;
                      if (opcode === null) throw Error('out.p2 without writeOpcode');
                      rawPackets.push({ tick, opcode, arg });
                      addUserEvents(1);
                      if (dropRawBurst) return;
                      if (opcode === ClientProt.RESUME_PAUSEBUTTON) pendingInTick.push(handleResume);
                      else if (opcode === ClientProt.IF_BUTTON) pendingInTick.push(() => handleIfButton(arg));
                  },
              },
              flush() {
                  flushedInTick = true;
                  if (dropRawBurst && rawPackets.some(p => p.tick === tick)) {
                      dropRawBurst = false;
                  }
              },
          };

    const session = {
        name: 'testbot',
        client,
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            if (!flushedInTick) queueMicrotask(() => { if (listeners.size > 0) stepServer(); });
            else queueMicrotask(() => { if (listeners.size > 0) stepServer(); });
            return () => listeners.delete(cb);
        },
        sdk: {
            getState: () => ({
                player: { ...pos },
                modalOpen,
                modalInterface,
                dialog: {
                    isOpen: chatModalId !== -1,
                    isWaiting: resumedPauseButton,
                    options: openDialogOptions(),
                },
                recentDialogs: [...recentDialogs],
            }),
            getInventory: () => inventory,
            findNearbyNpc: (re: RegExp) => {
                const visibleFrom = opts.guideVisibleFromTick ?? 1;
                if (tick < visibleFrom || offIsland()) return null;
                return re.test('RuneScape Guide') ? { index: 12, name: 'RuneScape Guide' } : null;
            },
        },
        direct: async (action: Record<string, unknown>) => {
            directCalls.push({ tick, action });
            if (action.type === 'acceptCharacterDesign') {
                // IDK_SAVEDESIGN + IF_BUTTON(player_kit:accept)
                addUserEvents(2);
                pendingInTick.push(() => {
                    if (modalOpen && modalInterface === 3559) {
                        modalOpen = false;
                        modalInterface = -1;
                        queuedDesignDone = true;
                    }
                });
                return { success: true };
            }
            if (action.type === 'interactNpc') {
                // MOVE_OPCLICK + OPNPC1
                addUserEvents(2);
                const npcIndex = Number(action.npcIndex);
                pendingInTick.push(() => {
                    pendingNpcInteract = npcIndex;
                });
                return { success: true };
            }
            if (action.type === 'clickDialogOption') {
                addUserEvents(1);
                const optionIndex = Number(action.optionIndex);
                const currentOptions = openDialogOptions();
                const picked = optionIndex > 0 ? currentOptions[optionIndex - 1] : undefined;
                if (picked && picked.buttonType === 1) {
                    pendingInTick.push(() => handleIfButton(picked.componentId));
                } else {
                    resumedPauseButton = true;
                    pendingInTick.push(handleResume);
                }
                return { success: true };
            }
            return { success: true };
        },
    } as unknown as Session;

    return {
        session,
        rawPackets,
        directCalls,
        userEventsByTick,
        getPos: () => pos,
        getInventory: () => inventory,
        getResumedPauseButton: () => resumedPauseButton,
    };
}

describe('skipTutorialFast', () => {
    test('pipelines acceptCharacterDesign + interactNpc on tick 1 and bursts RESUME + IF_BUTTON(2461) on tick 2 to reach Lumbridge in 2 active ticks', async () => {
        const sim = createTutorialSim();
        const t0 = sim.session.tick();
        await skipTutorialFast(sim.session, t0 + 20);

        expect(sim.session.tick() - t0).toBe(2);
        expect(sim.getPos()).toEqual({ worldX: 3222, worldZ: 3222, level: 0 });
        expect(sim.getInventory()).toHaveLength(18);
        expect(sim.getResumedPauseButton()).toBe(false);

        // Tick 1 pipelines acceptCharacterDesign + interactNpc (<= 4 USER_EVENTs).
        expect(sim.directCalls).toEqual([
            { tick: 1, action: { type: 'acceptCharacterDesign', reason: 'SDK' } },
            { tick: 1, action: { type: 'interactNpc', npcIndex: 12, optionIndex: 1, reason: 'SDK' } },
        ]);

        // Tick 2 bursts RESUME_PAUSEBUTTON + IF_BUTTON(2461) in one tick (2 USER_EVENTs).
        expect(sim.rawPackets).toEqual([
            { tick: 2, opcode: ClientProt.RESUME_PAUSEBUTTON, arg: 4882 },
            { tick: 2, opcode: ClientProt.IF_BUTTON, arg: 2461 },
        ]);
        for (const count of sim.userEventsByTick.values()) {
            expect(count).toBeLessThanOrEqual(5);
        }
    });

    test('falls back to single-step clickDialogOption when client lacks writeOpcode', async () => {
        const sim = createTutorialSim({ rawClient: false });
        const t0 = sim.session.tick();
        await skipTutorialFast(sim.session, t0 + 20);

        expect(sim.session.tick() - t0).toBe(3);
        expect(sim.getPos()).toEqual({ worldX: 3222, worldZ: 3222, level: 0 });
        expect(sim.getInventory()).toHaveLength(18);
        expect(sim.rawPackets).toHaveLength(0);
        expect(sim.directCalls.map(c => c.action.type)).toEqual([
            'acceptCharacterDesign',
            'interactNpc',
            'clickDialogOption',
            'clickDialogOption',
        ]);
    });

    test('does not burst IF_BUTTON(2461) when dialog text does not match skip-tutorial prompt', async () => {
        const sim = createTutorialSim({ mapLive: true });
        const t0 = sim.session.tick();
        await expect(skipTutorialFast(sim.session, t0 + 5)).rejects.toThrow('tutorial skip exceeded cap');

        expect(sim.rawPackets).toHaveLength(0);
        expect(sim.directCalls.some(c => c.action.type === 'clickDialogOption')).toBe(true);
    });

    test('recovers cleanly when RuneScape Guide is unavailable on tick 1', async () => {
        const sim = createTutorialSim({ guideVisibleFromTick: 2 });
        const t0 = sim.session.tick();
        await skipTutorialFast(sim.session, t0 + 20);

        expect(sim.session.tick() - t0).toBe(3);
        expect(sim.getPos()).toEqual({ worldX: 3222, worldZ: 3222, level: 0 });
        expect(sim.directCalls).toEqual([
            { tick: 1, action: { type: 'acceptCharacterDesign', reason: 'SDK' } },
            { tick: 2, action: { type: 'interactNpc', npcIndex: 12, optionIndex: 1, reason: 'SDK' } },
        ]);
        expect(sim.rawPackets).toEqual([
            { tick: 3, opcode: ClientProt.RESUME_PAUSEBUTTON, arg: 4882 },
            { tick: 3, opcode: ClientProt.IF_BUTTON, arg: 2461 },
        ]);
    });

    test('returns immediately as a no-op when already off Tutorial Island', async () => {
        const sim = createTutorialSim({ startPos: { worldX: 3222, worldZ: 3222, level: 0 } });
        const t0 = sim.session.tick();
        await skipTutorialFast(sim.session, t0 + 20);

        expect(sim.session.tick() - t0).toBe(0);
        expect(sim.directCalls).toHaveLength(0);
        expect(sim.rawPackets).toHaveLength(0);
    });

    test('clicks Yes please directly without bursting when choice dialog is already open with stale skip text', async () => {
        const sim = createTutorialSim({ initialChoiceOpen: true });
        const t0 = sim.session.tick();
        await skipTutorialFast(sim.session, t0 + 20);

        expect(sim.session.tick() - t0).toBe(1);
        expect(sim.getPos()).toEqual({ worldX: 3222, worldZ: 3222, level: 0 });
        expect(sim.rawPackets).toHaveLength(0);
        expect(sim.directCalls).toEqual([
            { tick: 1, action: { type: 'clickDialogOption', optionIndex: 1, reason: 'SDK' } },
        ]);
    });

    test('returns at once on the mainland west of Lumbridge, where a skipped account can stand', async () => {
        // Live HaggisAgain logged in beside Draynor with the tutorial done and stood until the 200-tick cap.
        const sim = createTutorialSim({ startPos: { worldX: 3100, worldZ: 3255, level: 0 } });
        const t0 = sim.session.tick();
        await skipTutorialFast(sim.session, t0 + 20);

        expect(sim.session.tick() - t0).toBe(0);
        expect(sim.directCalls).toHaveLength(0);
        expect(sim.rawPackets).toHaveLength(0);
    });

    test('clears latched resumedPauseButton and falls back to single-step if burst packets are dropped', async () => {
        const sim = createTutorialSim({ dropRawBurstOnce: true });
        const t0 = sim.session.tick();
        await skipTutorialFast(sim.session, t0 + 20);

        expect(sim.getPos()).toEqual({ worldX: 3222, worldZ: 3222, level: 0 });
        expect(sim.getInventory()).toHaveLength(18);
        // Only one raw burst attempt, then single-step recovery.
        expect(sim.rawPackets).toEqual([
            { tick: 2, opcode: ClientProt.RESUME_PAUSEBUTTON, arg: 4882 },
            { tick: 2, opcode: ClientProt.IF_BUTTON, arg: 2461 },
        ]);
        expect(sim.directCalls.filter(c => c.action.type === 'clickDialogOption')).toHaveLength(2);
    });
});
