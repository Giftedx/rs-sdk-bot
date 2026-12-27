import { describe, expect, test } from 'bun:test';
import { componentId } from '../src/logout';
import { PROTECT, startPrayerGuard } from '../src/prayer-guard';
import { journalText, readQuestJournalStage, type JournalQuestReader } from '../src/quest-journal';

// Minimal tick-accurate RS2 server model for the quest journal + prayer-guard same-tick if_close race
// (skill_prayer/scripts/prayers/*.rs2:2 calls if_close on any prayer toggle, closing interface 8134).
function createJournalSession(opts: {
    questKey: string;
    title: string;
    bodyLine: string;
    activePrayers?: number[];
    dropFirstOpen?: boolean;
    failClose?: boolean;
    dialogOpen?: boolean;
    /** An attacker hits in the tick that opens the journal, and the hit closes it (npc_combat_melee.rs2 if_close). */
    hitOnOpen?: boolean;
    /** The window reaches the client after the tick that shows the texts. */
    lateWindow?: boolean;
    /** The body that an earlier read of the same journal left in the client. */
    oldBody?: string;
}) {
    const active = Array(15).fill(false);
    for (const p of opts.activePrayers ?? []) active[p] = true;
    const questComp = componentId(`questlist:${opts.questKey}`);
    let tick = 0;
    let mainModalId = -1;
    let droppedOnce = false;
    let npcs: any[] = [];
    const inbox: any[] = [];
    const listeners = new Set<() => void>();
    const sent: any[] = [];
    let togglesDuringJournal = 0;
    let journalActive = false;
    let windowComes = false;
    const texts: Record<number, { text: string }> = { 8144: { text: opts.title }, 8145: { text: opts.oldBody ?? opts.bodyLine } };

    const client: any = {
        selfSlot: 7,
        get mainModalId() { return mainModalId; },
        ifType: (id: number) => texts[id] ?? { text: '' },
        ifMutable: (id: number) => texts[id],
        executeBotAction(a: any) {
            sent.push({ tick, ...a });
            inbox.push(a);
            if (journalActive && a.type === 'togglePrayer') togglesDuringJournal++;
            return { success: true };
        },
    };

    const makeState = () => ({
        tick,
        player: {
            worldX: 2567, worldZ: 3197, level: 0, animId: -1, isDead: false, combatLevel: 50,
            combat: { inCombat: false, targetType: 'none', targetIndex: -1 },
        },
        prayers: { activePrayers: [...active], prayerPoints: 50, prayerLevel: 50 },
        nearbyNpcs: npcs, nearbyPlayers: [], gameMessages: [], nearbyLocs: [],
        inventory: [], equipment: [], combatEvents: [],
        modalOpen: mainModalId !== -1,
        skills: [],
        dialog: { isOpen: !!opts.dialogOpen },
        recentDialogs: [],
        interface: { isOpen: mainModalId !== -1 },
        bank: { isOpen: false },
        shop: { isOpen: false },
    });
    let published = makeState();

    const sdk = {
        getState: () => published,
        getDialog: () => published.dialog,
    };

    const s = {
        sdk,
        tick: () => tick,
        client,
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => client.executeBotAction(a),
    };

    const advance = () => {
        // Model the exact client->server tick drain (50755098657 s9 t=4329): onTick listeners (PRAYER_GUARD)
        // enqueue into the same tick's outbound buffer after the script's clickComponent, then the server
        // processes the tick's FIFO packets (clickComponent opens 8134, same-tick togglePrayer calls if_close).
        tick++;
        if (windowComes) { windowComes = false; mainModalId = 8134; }
        published = makeState();
        for (const cb of [...listeners]) cb();
        for (const a of inbox.splice(0, 5)) {
            if (a.type === 'togglePrayer') {
                active[a.prayerIndex] = !active[a.prayerIndex];
                if (mainModalId !== -1) mainModalId = -1;
            } else if (a.type === 'closeModal') {
                if (!opts.failClose) mainModalId = -1;
            } else if (a.type === 'clickComponent' && a.componentId === questComp) {
                if (opts.dropFirstOpen && !droppedOnce) {
                    droppedOnce = true;
                } else {
                    texts[8144]!.text = opts.title;
                    texts[8145]!.text = opts.bodyLine;
                    windowComes = !!opts.lateWindow;
                    mainModalId = opts.hitOnOpen || opts.lateWindow ? -1 : 8134;
                }
            }
        }
        published = makeState();
    };

    const q: JournalQuestReader = {
        s,
        waitUntil: async (f, ticks) => {
            if (f()) return true;
            for (let i = 0; i < ticks; i++) {
                advance();
                if (f()) return true;
            }
            return false;
        },
    };

    return {
        q, s, advance, sent,
        get active() { return active; },
        get mainModalId() { return mainModalId; },
        get toggles() { return sent.filter(a => a.type === 'togglePrayer').length; },
        get togglesDuringJournal() { return togglesDuringJournal; },
        setJournalActive(v: boolean) { journalActive = v; },
        setNpcs(next: any[]) { npcs = next; },
    };
}

describe('quest-journal', () => {
    test('journalText strips colour tags, markup, and line breaks', () => {
        expect(journalText('@dbl@Talk to <col=800000>King Bolren</col>|in the   village.')).toBe('Talk to King Bolren in the village.');
    });

    test('holds PRAYER_GUARD across readQuestJournalStage so same-tick flick if_close cannot slam modal 8134 shut, then releases', async () => {
        const sim = createJournalSession({
            questKey: 'tree',
            title: 'Tree Gnome Village',
            bodyLine: 'King Bolren wants me to find the orbs.',
            activePrayers: [PROTECT.melee, 10],
        });
        const guard = startPrayerGuard(sim.s as any, { every: 4 });
        try {
            // Align exactly 1 tick before PRAYER_GUARD's next 4-packet flick (matching 50755098657 s9 t=4329).
            while (sim.toggles === 0) sim.advance();
            for (let i = 0; i < 3; i++) sim.advance();

            sim.setJournalActive(true);
            const stage = await readQuestJournalStage(
                sim.q,
                'tree',
                /Tree Gnome Village/i,
                body => (journalText(body).includes('King Bolren') ? 2 : undefined),
            );
            sim.setJournalActive(false);

            expect(stage).toBe(2);
            expect(sim.mainModalId).toBe(-1);
            expect(sim.togglesDuringJournal).toBe(0);
            expect(sim.sent.filter(a => a.type === 'clickComponent' && a.componentId === componentId('questlist:tree'))).toHaveLength(1);

            // Verify hold was released in finally: PRAYER_GUARD resumes flicking on subsequent ticks.
            const togglesBefore = sim.sent.filter(a => a.type === 'togglePrayer').length;
            for (let i = 0; i < 6; i++) sim.advance();
            const togglesAfter = sim.sent.filter(a => a.type === 'togglePrayer').length;
            expect(togglesAfter).toBeGreaterThan(togglesBefore);
        } finally {
            guard.stop();
        }
    });

    test('retries clickComponent once if modal 8134 does not open on attempt 1', async () => {
        const sim = createJournalSession({
            questKey: 'tree',
            title: 'Tree Gnome Village',
            bodyLine: 'King Bolren wants me to find the orbs.',
            dropFirstOpen: true,
        });
        const stage = await readQuestJournalStage(
            sim.q,
            'tree',
            /Tree Gnome Village/i,
            body => (journalText(body).includes('King Bolren') ? 3 : undefined),
        );
        expect(stage).toBe(3);
        expect(sim.mainModalId).toBe(-1);
        expect(sim.sent.filter(a => a.type === 'clickComponent' && a.componentId === componentId('questlist:tree'))).toHaveLength(2);
    });

    test('reads the journal that a hit closes in the tick that opens it, and not the text of an earlier read', async () => {
        const sim = createJournalSession({
            questKey: 'tree', title: 'Tree Gnome Village', bodyLine: 'King Bolren wants me to find the orbs.', oldBody: 'I can start this quest.', hitOnOpen: true,
        });
        const stage = await readQuestJournalStage(sim.q, 'tree', /Tree Gnome Village/i,
            body => (journalText(body).includes('King Bolren') ? 2 : journalText(body).includes('start this quest') ? 0 : undefined));
        expect(stage).toBe(2);
        expect(sim.sent.filter(a => a.type === 'clickComponent')).toHaveLength(1);
    });

    test('closes a journal window that comes after the texts', async () => {
        const sim = createJournalSession({
            questKey: 'tree', title: 'Tree Gnome Village', bodyLine: 'King Bolren wants me to find the orbs.', oldBody: 'I can start this quest.', lateWindow: true,
        });
        expect(await readQuestJournalStage(sim.q, 'tree', /Tree Gnome Village/i, body => (journalText(body).includes('King Bolren') ? 2 : undefined))).toBe(2);
        sim.advance();
        expect(sim.mainModalId).toBe(-1);
        expect(sim.sent.filter(a => a.type === 'clickComponent')).toHaveLength(1);
    });

    test('releases PRAYER_GUARD hold in finally even when readQuestJournalStage throws', async () => {
        const sim = createJournalSession({
            questKey: 'tree',
            title: 'Tree Gnome Village',
            bodyLine: 'Unmatched text',
            activePrayers: [PROTECT.melee],
        });
        const guard = startPrayerGuard(sim.s as any);
        try {
            await expect(readQuestJournalStage(
                sim.q,
                'tree',
                /Tree Gnome Village/i,
                () => { throw Error('parse boom'); },
            )).rejects.toThrow('parse boom');

            // Close the modal left open by the throwing parser so guard is not blocked by modalOpen,
            // then verify hold.release() ran so PRAYER_GUARD resumes flicking.
            await sim.s.direct({ type: 'closeModal', reason: 'SDK' });
            sim.advance();
            expect(sim.mainModalId).toBe(-1);
            const togglesBefore = sim.sent.filter(a => a.type === 'togglePrayer').length;
            for (let i = 0; i < 6; i++) sim.advance();
            const togglesAfter = sim.sent.filter(a => a.type === 'togglePrayer').length;
            expect(togglesAfter).toBeGreaterThan(togglesBefore);
        } finally {
            guard.stop();
        }
    });

    test('preserves auto-owned protection across readQuestJournalStage so PRAYER_GUARD turns it off when safe', async () => {
        const sim = createJournalSession({
            questKey: 'tree',
            title: 'Tree Gnome Village',
            bodyLine: 'King Bolren wants me to find the orbs.',
            activePrayers: [],
        });
        const guard = startPrayerGuard(sim.s as any);
        try {
            // A hostile melee attacker makes PRAYER_GUARD auto-enable Protect from Melee into `owned` (no forcedProtects).
            sim.setNpcs([{
                index: 1, id: 25, name: 'General Khazard', combatLevel: 112,
                x: 2568, z: 3197, distance: 1, hp: 100, maxHp: 100,
                inCombat: true, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
            }]);
            for (let i = 0; i < 5; i++) sim.advance();
            expect(sim.active[PROTECT.melee]).toBe(true);

            // Reading the quest journal holds PRAYER_GUARD (0 toggles during open/read/close) without losing ownership.
            sim.setJournalActive(true);
            const stage = await readQuestJournalStage(
                sim.q,
                'tree',
                /Tree Gnome Village/i,
                body => (journalText(body).includes('King Bolren') ? 2 : undefined),
            );
            sim.setJournalActive(false);
            expect(stage).toBe(2);
            expect(sim.mainModalId).toBe(-1);
            expect(sim.togglesDuringJournal).toBe(0);

            // Once the threat leaves, PRAYER_GUARD still owns Protect from Melee and turns it off after calm ticks.
            sim.setNpcs([]);
            for (let i = 0; i < 25; i++) sim.advance();
            expect(sim.active[PROTECT.melee]).toBe(false);
            expect(guard.stats()).toMatchObject({ manual: false, yielded: false });
        } finally {
            guard.stop();
        }
    });

    test('rejects when dialogue is open without clicking questlist', async () => {
        const sim = createJournalSession({
            questKey: 'tree',
            title: 'Tree Gnome Village',
            bodyLine: 'King Bolren',
            dialogOpen: true,
        });
        await expect(readQuestJournalStage(sim.q, 'tree', /Tree Gnome Village/i, () => 1)).rejects.toThrow('blocked by dialogue');
        expect(sim.sent).toHaveLength(0);
    });
});
