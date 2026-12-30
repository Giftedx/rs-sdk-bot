import {
    activeProtectionIndex,
    backFirst,
    believedPrayers,
    chooseWantedPrayers,
    letsThrough,
    isOffencePrayer,
    intendToggle,
    MAX_FLICKED,
    planPrayerTransition,
    prayerKeepExpiry,
    PROTECT,
    regenOn,
    shouldDropOwned,
    STATE_LAG,
    TICK_INPUTS,
} from './choice';
import {
    actionClosesChatModal,
    actionInputCost,
    createFishingSync,
    held,
    IDLE_TICKS,
    isDyingAttackClick,
    isPickpocketAction,
    isSpecialAttackToggle,
    levelUpDialog,
    LOCAL_NEUTRAL,
    NEUTRAL,
    PICKUP_IDLE_TICKS,
    PICKUP_IN_VIEW_IDLE_TICKS,
    itemInView,
    skillTarget,
    targetDistance,
    windowOpen,
} from './interactions';
import { isGameText } from '../game-messages';
import { clientHasNpcMatch, npcsInView, splatReader } from '../own-hitsplats';
import { isInputDelayed, opHeldActionInputDelay, postDelayActionInTick, postDelayActionPending, recordOpHeldInputDelay } from '../sustain';
import { boostReserve, markGuardAttackSent, markPulseCover, type ProtectMode, registerSessionPrayer, unregisterSessionPrayer } from './hold';
import { HARD_HIT, LOST_COVER_TICKS, protectPulse, swingPulse } from './pulse';
import { assessThreat, attackTarget, autoAttackOf, damageSourceName, findAttackerNpc, findDamageSourceNpc, incomingMaxHit, npcDead, pulseAttackers, protectsActiveThreat, QuietHunters, swungNpcs } from './threats';
import { TrapDamage } from './trap-damage';
import type { Action, GuardSession, Pending, PrayerGuardOptions, PrayerGuardStats, PrayerIntent, ThreatAssessment } from './types';

// An NPC that has the player as its target and is this near can come into reach while an action runs.
const CHASE_TILES = 6;
// A crossing that starts from the next two tiles holds the player for some ticks (a tripwire, a climb): 4 ticks after the next one.
const CROSSING_HELD = 4;

// Each input is its own network write, and a server tick can start between two writes: the off and the on of a
// flick would then land in two ticks, with the prayer off for one tick. The guard therefore holds the client's
// writes from its first input of a moment to the next macrotask: its inputs, and a script input that follows them,
// leave in one write. The lockstep practice engine already sends one write for each tick (inprocess.ts).
function createWriteCoalescer(client: unknown) {
    const wire = client as { flush?: () => void } | undefined;
    let holding = false;
    return () => {
        if (holding || process.env.SIM_LOCKSTEP === '1' || !wire || typeof wire.flush !== 'function' || Object.prototype.hasOwnProperty.call(wire, 'flush')) return;
        holding = true;
        let wanted = false;
        wire.flush = () => { wanted = true; };
        setImmediate(() => {
            holding = false;
            delete wire.flush;
            // The client's own flush, from its prototype again.
            const flush = (client as { flush?: () => void }).flush;
            if (wanted) flush?.call(client);
        });
    };
}

function createTracer(trace?: (line: string) => void) {
    let tracedLevels = '', tracedMessage = -1, tracedView = '';
    return (st: any, p: any, now: number, pending: Pending, lastEvent: number) => {
        if (!trace) return;
        for (const e of st.combatEvents ?? []) if (e.tick > lastEvent) trace(`GUARD t=${now} hit ${e.type} damage=${e.damage} target=${e.targetType}:${e.targetIndex} at=${e.tick}`);
        const level = (name: string) => { const k = (st.skills ?? []).find((k: any) => k.name === name); return k ? `${k.level}/${k.baseLevel}` : '?'; };
        const levels = `attack=${level('Attack')} strength=${level('Strength')} pts=${st?.prayers?.prayerPoints ?? '?'}`;
        if (levels !== tracedLevels) { tracedLevels = levels; trace(`GUARD t=${now} levels ${levels}`); }
        let newestMessage = tracedMessage;
        for (const m of st.gameMessages ?? []) if ((m.tick ?? -1) > tracedMessage) { newestMessage = Math.max(newestMessage, m.tick); trace(`GUARD t=${now} message ${String(m.text ?? '').slice(0, 80)}`); }
        tracedMessage = newestMessage;
        const target = p.combat?.targetType === 'npc' ? `npc:${p.combat.targetIndex}` : 'none';
        const wantsNpc = pending.kind === 'attack' ? `${pending.action.type}:${pending.action.npcIndex ?? pending.action.locId}` : pending.kind;
        const view = `target=${target} pending=${wantsNpc}`;
        if (view !== tracedView) { tracedView = view; trace(`GUARD t=${now} fight ${view}`); }
    };
}

// Each tick with a prayer on costs points, so protection ends soon after the last tick with a threat.
const CALM_TICKS = 2;
/** The ticks after the last prayer button of a script until the guard chooses again. All prayers must be off. */
const SCRIPT_PRAYER_TICKS = 20;
// The ticks in which the guard still knows the NPC that an auto-retaliate fight was with.
const ENGAGED_TICKS = 20;

export function startPrayerGuard(s: GuardSession, o: PrayerGuardOptions = {}) {
    const every = o.every ?? 3, calm = o.calmTicks ?? CALM_TICKS;
    if (!Number.isSafeInteger(every) || every < 1 || every > 4) throw new Error('prayer guard: every must be 1..4');
    // Hunters that a hunt check keeps off the player's tile (threats.ts QuietHunters).
    const quietHunters = new QuietHunters();
    // Poison damage comes each 30 ticks (poison.rs2 timer) with no attacker, so no prayer stops it. Counted as a hit, it
    // turned Protect from Melee on for the calm time after each splat: 50-64% of the Monkey Madness jail cell ticks in
    // practice chain 50310931159, with no NPC able to hit the bot there.
    const splats = splatReader();
    const poisonTicks = new Set<number>();
    const threatOpts = { ...o, quiet: (n: any) => quietHunters.quiet(n, o.hunters) };
    const stats: PrayerGuardStats = { flicks: 0, early: 0, holds: 0, holdsBy: {}, takenFrom: {}, protects: 0, repairs: 0, resends: 0, spent: 0, manual: false, yielded: false, takenBack: 0 };
    const own = new WeakSet<object>();
    // Prayers the guard turned on, with the tick, and the tick up to which each is still wanted.
    const owned = new Map<number, number>(), keep = new Map<number, number>();
    // What a prayer input sent in the last STATE_LAG ticks makes of each prayer, until the state shows it.
    const intents = new Map<number, PrayerIntent>();
    // Holds of a loop that sends its own prayers (hold.ts): while one is on, the guard sends no input.
    let holders = 0;
    let flicksPaused = false;
    // Scoped protection requests (hold.ts protectSessionPrayer): the guard keeps the prayer as its own.
    const forcedProtects: { index: number; steady: boolean; ask: (() => boolean) | null; startedOff: boolean }[] = [];
    const heldPrayers = new Set<number>();
    // What the guard saw and chose on the tick before a hit, for the PRAYER_DAMAGE line.
    let before: Record<string, unknown> | null = null, toggledAt = -1, toggled: number[] = [], sparedTaken = 0;
    // `top` is the highest hit that the guard expected, and `off` is true when no protection was on yet.
    let letThrough: { at: number; npc: number; reason: 'spared' | 'first-hit' | 'few-points'; top: number; off: boolean } | undefined;
    let stopped = false, flickAt = -Infinity, threatAt = -Infinity, threatNow = false, activeThreat = false;
    let scriptPrayerAt = -Infinity, scriptPrayers: number[] = [], inputTick = -1, inputs = 0;
    let pending: Pending = { kind: 'none' };
    let expect: number[] | null = null, expectAt = 0, wasActive = false, lastX = NaN, lastZ = NaN, lastLevel = NaN;
    let dialogWasOpen = false, dialogPage: unknown = null, dialogOpenedAt = -Infinity;
    const syncDialogOpened = (st: any, now: number) => {
        const dOpen = !!st?.dialog?.isOpen;
        const dPage = st?.dialog?.pageId ?? null;
        if (dOpen && (!dialogWasOpen || (dPage !== null && dPage !== dialogPage))) dialogOpenedAt = now;
        dialogWasOpen = dOpen; dialogPage = dPage;
    };
    // Prayers of a flick that come back on in its second tick.
    let resume: number[] = [];
    let pendingResend = false;
    let pointsFirst: number | undefined, pointsLast: number | undefined, taken = 0, protectableTaken = 0, lastEvent = -Infinity;
    const lastProtectedAt = new Map<number, number>();
    // The fight the game started by auto-retaliate, with no attack input from the script: the attack on that NPC and
    // the tick the state last showed the fight. A prayer button clears the fight like each interaction, and the game
    // starts it again only at the NPC's next hit. The guard sends this attack after its prayer inputs.
    let retaliate: { action: Action; at: number } | null = null, walkAt = -Infinity;
    let lastEngagedNpcIndex: number | null = null, lastEngagedAt = -Infinity, resentAt = -1;
    const fish = createFishingSync();
    const fishing = (st: any): boolean => pending.kind === 'attack' && pending.action.type === 'interactNpc' && skillTarget(pending.action, st);
    // Outside a multi-combat area the engine refuses an attack on an NPC while another NPC has hit the player in the
    // last 8 ticks: "I'm already under attack!" (skill_combat/scripts/player/player_combat.rs2:118). The game then
    // fights the attacker by auto-retaliate. After that message the attack the guard sends again goes to the
    // attacker, not to the script's refused target, until the script sends its next input or the attacker is gone.
    let refusedSeen = -1, attackerIndex: number | null = null;
    const traps = new TrapDamage();
    let spiderDrainSeen = -1, spiderDrainTick = -Infinity, pickpocketFailTick = -Infinity, fallTick = -Infinity, ignoreHitsUpTo = -Infinity;
    /** The NPCs in view at tick `npcsAt`. */
    const npcsBefore: number[] = [];
    let npcsAt = -Infinity;
    let lastPickpocketNpcIndex: number | null = null, lastPickpocketAt = -Infinity, flickCueAt = -Infinity;
    // Ticks of the last two hits the player dealt, for the tick of the next one.
    let swingAt = -Infinity, swingBefore = -Infinity;
    // Protect from Melee for the attack ticks, and the Strength and Attack prayers for the swings (pulse.ts).
    const hitTicks: { tick: number; damage: number }[] = [];
    let careful = false, betweenHits = false;
    // The prayer against an NPC that chases the player and is not in reach yet. An action holds the player beside it, and a
    // prayer button ends the action, so the action starts with this prayer on.
    let chased: number | null = null;
    // The protection for the attackers of the last tick. A meal that holds the player starts with it on.
    let needed: number | null = null;
    // A held player takes no input: the server drops a prayer button of that time (p_finduid), and nothing shows the loss.
    // Only the practice server sends `delayed`, so the live client goes by the known time of its own meals and buried bones.
    const inputHeld = (st: any, now: number): boolean => st?.player?.delayed === true || isInputDelayed(s, now);
    // The tick in which the state showed that a button of Protect from Melee was lost.
    let lostAt = -Infinity, onSentAt = -Infinity, onShown = true;
    const pulse = protectPulse({ rate: id => o.npcThreats?.get(id)?.attackRate ?? 4, careful: () => careful });
    const swings = swingPulse();

    const hold = (cause: string) => { stats.holds++; stats.holdsBy[cause] = (stats.holdsBy[cause] ?? 0) + 1; };
    const holdWrites = createWriteCoalescer(s.client);
    const traceTick = createTracer(o.trace);
    const traceDamage = process.env.SIM_LOCKSTEP === '1' && process.env.BENCH_PACKET_COUNTS === '1';

    // Sent in order: the server reads the inputs of one tick in the order they arrive.
    // The inputs the guard sent in the current tick: with the script's input they must not pass TICK_INPUTS.
    let sentAt = -1, sent = 0, levelUpClosedAt = -1, modalClosedAt = -1;
    const send = (a: Action) => { const t = s.tick(); if (sentAt !== t) { sentAt = t; sent = 0; } sent += actionInputCost(a, s.sdk.getState()); own.add(a); if (a.type === 'interactNpc') markGuardAttackSent(s.sdk, t); holdWrites(); try { void Promise.resolve(s.direct(a)).catch(() => {}); } catch { /* session ended */ } };
    let why = '';
    const toggle = (prayerIndex: number) => {
        const now = s.tick();
        const usedNow = (sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0);
        // Every [if_button,prayer:*] runs if_close on line 2, closing any active chat/level-up modal in the same server tick.
        if (usedNow < TICK_INPUTS) {
            modalClosedAt = now;
            if (levelUpDialog(s.sdk.getState(), dialogOpenedAt, client)) levelUpClosedAt = now;
        }
        o.trace?.(`GUARD t=${now} prayer=${prayerIndex} ${why}`);
        if (toggledAt !== now) { toggledAt = now; toggled = []; }
        toggled.push(prayerIndex);
        send({ type: 'togglePrayer', prayerIndex, reason: 'SDK' });
    };
    const fights = (now: number): boolean => pending.kind === 'attack' || (pending.kind === 'none' && !!retaliate && now - retaliate.at <= 1);
    const gameFight = (now: number): boolean => !!retaliate && now - retaliate.at <= 1 && (pending.kind === 'none' || (pending.kind === 'attack' && attackerIndex !== null));
    const resend = (st: any) => {
        const now = s.tick();
        if (resentAt === now) return;
        // OpNpc/OpLoc cannot pass a server p_delay (st.player.delayed) or client OpHeld delay. Keep flicking; defer to
        // unlock unless a post-delay scheduler owns it.
        const playerDelayed = Boolean(st?.player?.delayed);
        if ((gameFight(now) || (pending.kind === 'attack' && (pending.action.type === 'interactNpc' || pending.action.type === 'interactLoc')))
            && (playerDelayed || isInputDelayed(s, now) || postDelayActionInTick(s, now))) {
            pendingResend = (playerDelayed || isInputDelayed(s, now)) && !postDelayActionPending(s);
            return;
        }
        pendingResend = false;
        if (gameFight(now) && retaliate) {
            const n = (st?.nearbyNpcs ?? []).find((n: any) => n.index === retaliate!.action.npcIndex);
            if (n && !npcDead(n, st)) { resentAt = now; send({ ...retaliate.action }); stats.resends++; }
            return;
        }
        if (pending.kind !== 'attack') return;
        if (!attackTarget(pending.action, st) && !skillTarget(pending.action, st)) { pending = { kind: 'none' }; return; }
        resentAt = now;
        send({ ...pending.action });
        stats.resends++;
    };
    // One flick in one tick, for at most two prayers.
    const flickNow = (active: readonly number[], now: number) => {
        why = 'flick';
        for (const i of active) toggle(i);
        for (const i of active) toggle(i);
        expect = [...active]; expectAt = now; flickAt = now;
        stats.flicks++;
    };

    // The second tick of a flick of three or four prayers: the prayers that are still off come back on.
    const finish = (now: number) => {
        why = 'flick-second-tick';
        for (const i of resume) { toggle(i); intents.set(i, { on: true, at: now }); }
        resume = []; expectAt = now;
    };

    // Right before an input of the script that starts an action: prayer inputs sent here cancel nothing, because the
    // script's input comes after them.
    const beforeInput = (a: Action, attack: boolean, cost: number) => {
        const st = s.sdk.getState(), prayers = st?.prayers;
        const now = s.tick();
        if (flicksPaused) return;
        const scope = forcedProtects.at(-1);
        if (scope?.steady) {
            // A button after the action would cancel it. The action closes an open text box too, so the box does not stop the button.
            if (stats.yielded || stats.manual || !st?.player || st.player.isDead || !prayers || prayers.prayerPoints < 1) return;
            if (windowOpen(st, dialogOpenedAt, client) && !actionClosesChatModal(a)) return;
            if (believedPrayers(st, intents, now).includes(scope.index)) return;
            if (inputs + (sentAt === now ? sent : 0) + 1 + cost > TICK_INPUTS) return;
            why = 'steady protection before input';
            toggle(scope.index);
            intents.set(scope.index, { on: true, at: now });
            owned.set(scope.index, now);
            stats.protects++;
            return;
        }
        syncDialogOpened(st, now);
        if (stats.yielded || !st?.player || st.player.isDead || !prayers || prayers.prayerPoints < 1 || windowOpen(st, dialogOpenedAt, client)) return;
        // The second tick of a flick comes before the script's input. In the flick's first tick the guard keeps one input
        // for the script: the prayers that are still off come back in the next tick. With them in the first tick too,
        // the tick had more than 5 inputs, one of them went to the next tick, and the repair then toggled that prayer
        // a second time.
        if (resume.length) { if (flickAt !== now) finish(now); return; }
        // The script's input takes `cost` of the tick's inputs; the guard has the rest, less what it sent in this tick.
        const room = TICK_INPUTS - cost - (sentAt === now ? sent : 0);
        if (inputs > 0 || room <= 0) return;
        const healthyExpect = expect && now - expectAt >= STATE_LAG && expect.every(i => st?.prayers?.activePrayers?.[i]);
        // A flick of the last two ticks left these prayers on, and the state can show them late.
        const active = healthyExpect ? believedPrayers(st, intents, now, STATE_LAG - 1) : (expect ?? believedPrayers(st, intents, now, STATE_LAG - 1));
        // Between two pulses the prayer is off. It cannot go on during this action, because a prayer button ends the action.
        const through = betweenHits ? PROTECT.melee : chased;
        if (through !== null && !attack && a.type !== 'walkTo' && !skillTarget(a, st) && !active.includes(through)) {
            why = 'before-action';
            toggle(through);
            intents.set(through, { on: true, at: now });
            owned.set(through, now);
            betweenHits = false;
            // The next button waits for the action, as after a flick.
            flickAt = now;
            return;
        }
        if (!active.length) return;
        // The guard's own prayers go off before an input that is not an attack. Strength and Attack: always. The
        // others: when no threat is near and the input starts an action, because they cannot be flicked while that
        // action runs.
        const nonCombatTarget = (a.type === 'interactNpc' && !attack && !skillTarget(a, st)) || a.type === 'useItemOnNpc' || a.type === 'useItemOnLoc';
        const dropThreat = chased !== null || (nonCombatTarget ? activeThreat : threatNow);
        const drop = attack ? [] : active.filter(i => owned.has(i) && shouldDropOwned(i, a.type, dropThreat));
        if (drop.length) {
            if (nonCombatTarget && !activeThreat && lastEvent > ignoreHitsUpTo) ignoreHitsUpTo = lastEvent;
            why = 'off-before-input';
            let left: number[] = [...active];
            for (const i of drop.slice(0, room)) { toggle(i); keep.delete(i); left = intendToggle(intents, left, i, now); }
            // With inputs to spare, the prayers that stay on go off and on after them: for one moment no prayer is
            // on, which clears the drain timer.
            if (flickAt !== now && left.length && drop.length + 2 * left.length <= room && !regenOn(left)) {
                why = 'flick-after-off';
                for (const i of left) toggle(i);
                for (const i of left) toggle(i);
                flickAt = now; stats.flicks++; stats.early++;
                expect = left; expectAt = now;
            } else if (expect) { expect = healthyExpect || !left.length ? null : left; expectAt = now; }
            return;
        }
        const readyForAction = !expect || healthyExpect || (!attack && a.type !== 'walkTo' && expect.every(i => st?.prayers?.activePrayers?.[i]));
        if (flickAt !== now && readyForAction && 2 * active.length <= room && now - flickAt >= (a.type === 'walkTo' ? every : 1) && !regenOn(active)) {
            if (healthyExpect) expect = null;
            flickNow(active, now); stats.early++;
        }
    };

    const comesInReach = (st: any, held: number): number | null => {
        const selfSlot = (s.client as any)?.selfSlot, near = { ...threatOpts, held };
        if (stats.manual || !st?.player || !st.prayers || o.protect === false || forcedProtects.length) return null;
        const threat = assessThreat(st, st.player, selfSlot, near, false);
        if (!threat.npc) return null;
        const incoming = incomingMaxHit(st, selfSlot, threat.npc, near);
        return chooseWantedPrayers(st, st.prayers, { ...o, offence: false }, { ...threat, incoming, held }, { kind: 'none' }).find(i => i >= 12) ?? null;
    };

    // Right before a meal that holds the player: the protection goes on in this tick, because the next one comes after the delay.
    // A bite each 4 ticks leaves no other free tick. A prayer button keeps a walk, and the meal ends an action in any case.
    // `held` is the length of the delay: an NPC that comes in reach meanwhile counts too.
    const coverHeld = (now: number, held: number) => {
        const st = s.sdk.getState();
        const want = betweenHits ? PROTECT.melee : needed ?? chased ?? comesInReach(st, held);
        if (want === null || flicksPaused || forcedProtects.at(-1)?.steady || stats.yielded || !st?.player || st.player.isDead) return;
        if ((st.prayers?.prayerPoints ?? 0) < 1 || windowOpen(st, dialogOpenedAt, client)) return;
        if ((expect ?? believedPrayers(st, intents, now, STATE_LAG - 1)).includes(want)) return;
        // One input for the prayer and one for the meal.
        if (inputs + (sentAt === now ? sent : 0) + 2 > TICK_INPUTS) return;
        why = 'before-meal';
        toggle(want);
        intents.set(want, { on: true, at: now });
        owned.set(want, now);
        betweenHits = false;
        flickAt = now;
        stats.protects++;
    };

    // The guard chooses the prayers again after a script chose them.
    const takeBack = () => {
        if (stats.manual || stats.yielded) stats.takenBack++;
        stats.manual = stats.yielded = false;
    };

    // Every input of the script passes here before the client sends it.
    const note = (action: unknown) => {
        const a = action as Action | null;
        if (stopped || !a || typeof a !== 'object' || own.has(a)) return;
        const now = s.tick();
        if (inputTick !== now) { inputTick = now; inputs = 0; }
        watch = null;
        if (a.type === 'togglePrayer') {
            const prayer = a.prayerIndex as number;
            if (scriptPrayerAt !== now) scriptPrayers = [];
            // The same prayer two times in one tick: the script has its own flick. A holder sends every prayer input
            // only until its release, so its inputs end neither automatic selection nor the guard.
            // A steady scope is a request to the guard, so the buttons of the script beside it do not end the guard.
            const steady = forcedProtects.at(-1)?.steady === true;
            if (holders === 0 && !steady && scriptPrayers.includes(prayer)) stats.yielded = true;
            scriptPrayers.push(prayer);
            scriptPrayerAt = now; owned.clear(); inputs++;
            // A fight loop can end while a box is open, with its Strength and Attack prayers on. They drain three points
            // where the overhead alone drains one, so the guard owns them after the hold and drops them with no attack pending.
            if (holders && (isOffencePrayer(prayer) || forcedProtects.some(scope => scope.index === prayer && scope.startedOff))) heldPrayers.add(prayer);
            if (holders === 0 && !steady) stats.manual = true;
            // The script chose from the prayers before a flick in progress. The flick finishes first, so the script's
            // button acts on those prayers; two ticks later the repair turns on a chosen prayer the state shows off.
            if (resume.length && !stats.yielded && holders === 0) finish(now);
            if (inputHeld(s.sdk.getState(), now)) return;
            const after = intendToggle(intents, expect ?? believedPrayers(s.sdk.getState(), intents, now), prayer, now);
            if (expect) { expect = after; expectAt = now; }
            return;
        }
        // A held guard keeps no attack to send again after the hold.
        if (holders > 0) { pending = { kind: 'none' }; retaliate = null; lastEngagedNpcIndex = null; return; }
        const heldBefore = inputHeld(s.sdk.getState(), now);
        // Record server OpHeld p_delay (potions, bones, karambwan/gnome food), accounting for 5-input tick carryover.
        if (a.type === 'useInventoryItem') {
            const delay = opHeldActionInputDelay(a, s.sdk.getState());
            // The server refuses a meal in the delay of the last one, so that click adds no delay.
            if (delay > 0 && !heldBefore) {
                coverHeld(now, delay);
                const usedBefore = inputs + (sentAt === now ? sent : 0);
                const carry = Math.floor(usedBefore / TICK_INPUTS);
                recordOpHeldInputDelay(s, now + carry, delay);
            }
            // The scheduler owns this re-attack, including cancellation on retreat. Drop the pre-item target.
            if (pending.kind === 'attack' && pending.action.type === 'interactNpc'
                && isInputDelayed(s, now) && postDelayActionPending(s)) {
                pending = { kind: 'none' }; retaliate = null; lastEngagedNpcIndex = null;
            }
        }
        // A click on a dialog option, special-attack toggle, or level-up/dying NPC starts no world interaction that a prayer toggle could cancel.
        if (NEUTRAL.has(a.type) || a.type === 'clickDialogOption' || isSpecialAttackToggle(a, s.sdk.getState())) { if (!LOCAL_NEUTRAL.has(a.type)) inputs++; return; }
        const st0 = s.sdk.getState();
        if (isDyingAttackClick(a, st0)) { inputs++; pending = { kind: 'none' }; return; }
        const attack = (a.type === 'interactNpc' || a.type === 'interactPlayer') && attackTarget(a, st0);
        const cost = actionInputCost(a, st0);
        if (!heldBefore) beforeInput(a, attack, cost);
        if (!heldBefore && a.type === 'interactLoc' && !attack && !skillTarget(a, st0) && targetDistance(a, st0) <= 2) coverHeld(now, CROSSING_HELD);
        inputs += cost;
        pendingResend = false;
        attackerIndex = null;
        if (a.type === 'walkTo') { pending = { kind: 'none' }; walkAt = now; retaliate = null; lastEngagedNpcIndex = null; return; }
        // `attack` also holds a mining or woodcutting click: the guard sends it again after its prayer inputs.
        if (attack || skillTarget(a, st0)) {
            pending = { kind: 'attack', action: { ...a } };
            if (attack && a.type === 'interactNpc' && typeof a.npcIndex === 'number') { lastEngagedNpcIndex = a.npcIndex; lastEngagedAt = now; }
            if (!attack && a.type === 'interactNpc') fish.markStart(now);
            return;
        }
        if (a.type === 'pickupItem') { const item = a.itemId as number; lastEngagedNpcIndex = null; pending = { kind: 'other', type: a.type, still: 0, need: PICKUP_IDLE_TICKS, item, had: held(st0, item), itemX: a.x as number, itemZ: a.z as number }; return; }
        if (a.type === 'interactNpc' && isPickpocketAction(a, st0)) { lastPickpocketNpcIndex = typeof a.npcIndex === 'number' ? a.npcIndex : null; lastPickpocketAt = now; }
        if (o.trace && a.type === 'interactNpc') { const n = (st0?.nearbyNpcs ?? []).find((n: any) => n.index === a.npcIndex); o.trace(`GUARD t=${now} other interactNpc:${a.npcIndex} option=${a.optionIndex} hp=${n?.hp} lastCombat=${n?.lastCombatTick} stateTick=${st0?.tick} options=${(n?.optionsWithIndex ?? []).map((op: any) => op.text).join('/')}`); }
        lastEngagedNpcIndex = null;
        const p0 = st0?.player;
        const sawLoc = (a.type === 'useItemOnLoc' || a.type === 'interactLoc') && typeof a.locId === 'number' && typeof a.x === 'number' && typeof a.z === 'number'
            && (st0?.nearbyLocs ?? []).some((l: any) => l.id === a.locId && l.x === a.x && l.z === a.z);
        const useSlot = a.type === 'useItemOnLoc' && typeof a.itemSlot === 'number' ? a.itemSlot : undefined;
        const useItemId = useSlot !== undefined
            ? (st0?.inventory ?? []).find((it: any) => it.slot === useSlot)?.id as number | undefined
            : undefined;
        const startDist = targetDistance(a, st0);
        pending = { kind: 'other', type: a.type, still: 0, need: IDLE_TICKS, action: { ...a }, startX: p0?.worldX, startZ: p0?.worldZ, startLevel: p0?.level, startDist, moved: false, sawLoc, animated: false, useSlot, useItemId };
    };

    const client = s.client as { executeBotAction?: (action: unknown) => unknown } | undefined;
    const original = client?.executeBotAction;
    const observer = typeof original === 'function' ? function (this: unknown, action: unknown) {
        const a = action as Action | null;
        const now = s.tick();
        // If a prior same-tick action already closed the active PAUSEBUTTON chat modal (prayer/teleport/run/style
        // if_close, closeModal, or MoveClick/OpLoc/OpNpc/OpNpcU/OpLocU/OpHeld/OpObj clearPendingAction), skip the
        // doomed same-tick ResumePauseButton (166) that ResumePauseButtonHandler.ts:8 would refuse with !activeScript.
        // LiteClient (lite/actions.ts:513-521) turns both optionIndex 0 and a 1-based single BUTTON_CONTINUE index
        // (e.g. d.options[0].index === 1) into RESUME_PAUSEBUTTON.
        if (!stopped && a && typeof a === 'object' && !own.has(a)
            && a.type === 'clickDialogOption'
            && (levelUpClosedAt === now || modalClosedAt === now)) {
            const st = s.sdk.getState();
            const opts = st?.dialog?.options;
            const singleOptIndex = Array.isArray(opts) && opts.length === 1 ? (opts[0] as { index?: number } | undefined)?.index : undefined;
            const isContinueClick = a.optionIndex === undefined || a.optionIndex === 0
                || (singleOptIndex !== undefined && a.optionIndex === singleOptIndex);
            const singlePageOpen = !!st?.dialog?.isOpen && (!Array.isArray(opts) || opts.length <= 1);
            const isLevelUpClose = levelUpClosedAt === now && levelUpDialog(st, dialogOpenedAt, client) && (!Array.isArray(opts) || opts.length <= 1);
            if (isContinueClick && (isLevelUpClose || (modalClosedAt === now && singlePageOpen))) {
                // Only latch resumedPauseButton on the unconditional prayer level-up close; leave it unlatched for
                // general modalClosedAt so tick T+1 can retry cleanly if a prior walkTo/OpLoc/OpNpc failed server-side.
                if (isLevelUpClose && client && typeof client === 'object' && 'resumedPauseButton' in client) {
                    (client as { resumedPauseButton?: boolean }).resumedPauseButton = true;
                }
                return { success: true, message: isLevelUpClose ? 'Level-up dialog closed by prayer toggle' : 'Dialog closed by prior action this tick' };
            }
        }
        const usedBefore = (sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0);
        const prevModalClosedAt = modalClosedAt;
        const delayedBlocked = !!a && (
            a.type === 'walkTo' || a.type === 'interactLoc' || a.type === 'interactNpc'
            || a.type === 'useItemOnNpc' || a.type === 'useItemOnLoc' || a.type === 'pickupItem'
        ) && (s.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed === true;
        const markedModalClosed = !stopped && !!a && typeof a === 'object' && !delayedBlocked
            && actionClosesChatModal(a) && usedBefore < TICK_INPUTS;
        if (markedModalClosed) modalClosedAt = now;
        note(action);
        const noted = pending;
        const result = original.call(this, action);
        if (result && typeof result === 'object' && 'success' in result && (result as { success?: unknown }).success === false) {
            if (pending === noted) pending = { kind: 'none' };
            if (markedModalClosed && modalClosedAt === now) modalClosedAt = prevModalClosedAt;
        } else if (result && typeof (result as Promise<unknown>).then === 'function') {
            void (result as Promise<{ success?: unknown } | undefined>).then(r => {
                if (r && r.success === false) {
                    if (pending === noted) pending = { kind: 'none' };
                    if (markedModalClosed && modalClosedAt === now) modalClosedAt = prevModalClosedAt;
                }
            }, () => {});
        }
        return result;
    } : undefined;
    if (client && observer) client.executeBotAction = observer;

    // A prayer button clears the pending interaction (each prayer's if_button script runs p_clearpendingaction). When the
    // guard drops a walk to a talk or a loc for a protection prayer, the click is sent again after the toggles of that
    // tick, unless the player may be at the target already (the op may have run). Practice chain 50295358473 seed 8:
    // Protect from Melee during the walk to Waydar on Crash Island lost the talk, and the bot stood 18 ticks.
    let lost: { pending: Pending & { kind: 'other' }; at: number } | null = null;
    const resendLost = () => {
        const l = lost;
        lost = null;
        const a = l?.pending.action;
        if (!l || !a || stopped || l.at !== s.tick() || sentAt !== l.at || sent === 0) return;
        const onNpc = a.type === 'interactNpc' || a.type === 'useItemOnNpc';
        if (!onNpc && a.type !== 'interactLoc' && a.type !== 'useItemOnLoc') return;
        // An item used on an NPC has the same walk and the same input cost as a click on it.
        const like = onNpc ? { ...a, type: 'interactNpc' } : a;
        const st = s.sdk.getState();
        if (st?.player?.delayed) return;
        if (targetDistance(like, st) <= (onNpc ? 1 : 2)) {
            const p = st?.player;
            if (!onNpc && p) watch = { pending: l.pending, at: l.at, x: p.worldX, z: p.worldZ, level: p.level, still: 0 };
            return;
        }
        if (sent + actionInputCost(like, st) > TICK_INPUTS) return;
        send({ ...a });
        stats.resends++;
        pending = { ...l.pending, still: 0 };
    };
    // A loc click lost within 2 tiles of the loc may have run before the toggle, so it is not sent at once. Then the
    // player stands next to the loc. If the player stands still WATCH_STILL_TICKS with no animation, no window, no new
    // game message, the same loc and the same level, the click did not run: it is sent once. Route chain 50382762132
    // seeds 8 and 9: Protect from Missiles went on 2 tiles from the Ape Atoll west tower ladder (2713,2766), the climb
    // was lost, and the bot stood 13 ticks at the ladder until the script clicked again.
    const WATCH_STILL_TICKS = 2, WATCH_TICKS = 8;
    let watch: { pending: Pending & { kind: 'other' }; at: number; x: number; z: number; level: number; still: number } | null = null;
    const resendWatched = () => {
        const wt = watch, a = wt?.pending.action;
        if (!wt || !a || s.tick() === wt.at) return;
        const st = s.sdk.getState(), p = st?.player, now = s.tick();
        const locHere = typeof a.locId !== 'number' || (st?.nearbyLocs ?? []).some((l: any) => l.x === a.x && l.z === a.z && l.id === a.locId);
        const message = (st?.gameMessages ?? []).some((m: any) => (m.tick ?? -1) > wt.at);
        if (stopped || stats.yielded || holders > 0 || !p || p.isDead || p.level !== wt.level || (p.animId ?? -1) !== -1 || now - wt.at > WATCH_TICKS
            || windowOpen(st, dialogOpenedAt, client) || message || !locHere || targetDistance(a, st) > 2) { watch = null; return; }
        if (p.delayed) return;
        if (p.worldX !== wt.x || p.worldZ !== wt.z) { wt.x = p.worldX; wt.z = p.worldZ; wt.still = 0; return; }
        if (++wt.still < WATCH_STILL_TICKS) return;
        if ((sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0) + actionInputCost(a, st) > TICK_INPUTS) return;
        watch = null;
        send({ ...a });
        stats.resends++;
        pending = { ...wt.pending, still: 0 };
    };
    let lastMsgs: unknown = null;
    let lastMsgLen = -1;
    let lastMsgHead: unknown = null;
    let lastMsgTail: unknown = null;
    const hunterIdMatch = o.hunters ? (id: number) => o.hunters!.has(id) : undefined;
    const believedIndex = (st: any, now: number) => activeProtectionIndex(believedPrayers(st, intents, now, STATE_LAG - 1).reduce<boolean[]>((arr, idx) => { arr[idx] = true; return arr; }, []));
    // The guard does not act for a dead player, so it reads the deadly hit after the respawn. This is the state of the hit.
    let death: { tick: number; tile: number[]; worn: number; believed: number; points: number; by: ReturnType<typeof findDamageSourceNpc>; source: string } | null = null;
    const HP_TICKS = 256, hpSeen: [number, number][] = [];
    const hpAt = (tick: number): number | null => { const e = hpSeen[tick % HP_TICKS]; return e?.[0] === tick ? e[1] : null; };
    const tickBody = () => {
        // Each return below leaves the account without the cover of the pulse.
        markPulseCover(s.sdk, false);
        if (stopped) return;
        const st = s.sdk.getState(), p = st?.player, prayers = st?.prayers;
        // Also while a script holds the guard: the record of a hit that the guard reads later names the Hitpoints of its tick.
        if (typeof p?.hp === 'number') hpSeen[s.tick() % HP_TICKS] = [s.tick(), p.hp];
        if (holders > 0) return;
        // One button of a script must not end the protection for the rest of the login.
        if ((stats.manual || stats.yielded) && s.tick() - scriptPrayerAt > SCRIPT_PRAYER_TICKS && prayers?.activePrayers?.some?.(Boolean) === false) takeBack();
        if (stats.yielded) return;
        if (p?.isDead && Array.isArray(prayers?.activePrayers) && (!death || s.tick() - death.tick > 20)) {
            const slot = (s.client as any)?.selfSlot;
            death = {
                tick: s.tick(), tile: [p.worldX, p.worldZ, p.level], worn: activeProtectionIndex(prayers.activePrayers as boolean[]),
                believed: believedIndex(st, s.tick()), points: prayers.prayerPoints, by: findDamageSourceNpc(st, slot), source: damageSourceName(st, p, slot),
            };
        }
        if (!p || p.isDead || !prayers || !Array.isArray(prayers.activePrayers)) return;
        const now = s.tick();
        // The server dropped the button (a wall, a chant): no state of the STATE_LAG ticks after it shows the prayer on.
        const asked = intents.get(PROTECT.melee);
        if (asked?.on && asked.at < now && asked.at > onSentAt) { onSentAt = asked.at; onShown = false; }
        if (prayers.activePrayers[PROTECT.melee]) onShown = true;
        if (!onShown && now - onSentAt >= STATE_LAG) { lostAt = now; onShown = true; }
        syncDialogOpened(st, now);
        const msgs = st.gameMessages;
        let refused = false;
        let contested = false;
        if (msgs?.length) {
            const len = msgs.length;
            const head = msgs[0];
            const tail = msgs[len - 1];
            if (msgs !== lastMsgs || len !== lastMsgLen || head !== lastMsgHead || tail !== lastMsgTail) {
                lastMsgs = msgs; lastMsgLen = len; lastMsgHead = head; lastMsgTail = tail;
                for (let i = 0; i < len; i++) {
                    const m = msgs[i], t = m.tick ?? -1;
                    if (t <= refusedSeen && t <= spiderDrainSeen) continue;
                    const text = isGameText(m) ? m.text ?? '' : '';
                    if (t > refusedSeen) {
                        if (!refused && /^I'm already under attack/.test(text)) refused = true;
                        if (!contested && /^Someone else is fighting that/i.test(text)) contested = true;
                        refusedSeen = t;
                    }
                    if (t > spiderDrainSeen) {
                        if (/^The spider drains your prayer/i.test(text)) spiderDrainTick = now;
                        if (/^You fail to pick the /i.test(text)) pickpocketFailTick = t;
                        // An agility obstacle hurts in the tick of its text (skill_agility/scripts/agility.rs2, agility_delay_fail).
                        if (/\bfall (?:to|onto|into) the /i.test(text)) fallTick = t;
                        traps.text(t, text);
                        if (/^I can't reach that!$/.test(text) && (pending.kind === 'other' || pending.kind === 'attack')) pending = { kind: 'none' };
                        if (pending.kind !== 'attack' || !attackTarget(pending.action, st)) flickCueAt = now;
                        spiderDrainSeen = t;
                    }
                }
            }
        }
        if (contested && pending.kind === 'attack' && pending.action.type === 'interactNpc') {
            if (retaliate?.action.type === 'interactNpc' && retaliate.action.npcIndex === pending.action.npcIndex) {
                retaliate = null;
            }
            pending = { kind: 'none' };
            attackerIndex = null;
        }
        if (pointsLast !== undefined && prayers.prayerPoints < pointsLast) {
            const drop = pointsLast - prayers.prayerPoints;
            const spiderCut = spiderDrainTick === now || spiderDrainTick === now - 1 ? Math.min(drop, Math.floor(pointsLast / 2)) : 0;
            if (spiderCut > 0) spiderDrainTick = -Infinity;
            // Koschei's 4th form (viking_enemy4 = 1293) drains all prayer to 0 on spawn (viking_thorvald.rs2:298).
            const koscheiForm4 = prayers.prayerPoints === 0 && (st.nearbyNpcs ?? []).some((n: any) => n.id === 1293);
            if (!koscheiForm4) stats.spent += drop - spiderCut;
        }
        pointsFirst ??= prayers.prayerPoints; pointsLast = prayers.prayerPoints;
        if (o.trace) traceTick(st, p, now, pending, lastEvent);

        // A hit on the player has the player as its target: a hit of another player on an NPC is `damage_taken` too.
        const selfSlot = (s.client as any)?.selfSlot;
        const resolvedSelf = Number.isSafeInteger(selfSlot) && (selfSlot as number) >= 0 ? (selfSlot as number) : null;
        const hasNpcThreat = clientHasNpcMatch(s.client, st, resolvedSelf, hunterIdMatch);
        const wornNow = activeProtectionIndex(prayers.activePrayers as boolean[]);
        quietHunters.update(st, p, o.hunters, now, !hasNpcThreat);
        const protectsNow = wornNow >= 12 && hasNpcThreat ? protectsActiveThreat(st, selfSlot, wornNow, threatOpts) : false;
        let newest = lastEvent, hit = false, hitDamage = 0;
        const freshSplats = splats.fresh(s.client);
        if (poisonTicks.size > 0) for (const t of poisonTicks) if (now - t > 20) poisonTicks.delete(t);
        const events = st.combatEvents;
        if (events?.length) for (let ei = 0; ei < events.length; ei++) {
            const e = events[ei];
            if (e.type === 'damage_taken' && e.targetType === 'player') {
                const stunned = e.tick >= pickpocketFailTick - 1 && e.tick <= pickpocketFailTick + 4;
                const fell = e.tick === fallTick;
                // A new event whose new splats are all poison splats. A tick with a poison splat and another splat counts as a hit.
                if (e.tick > lastEvent && freshSplats?.poisonOnly) poisonTicks.add(e.tick);
                const poison = poisonTicks.has(e.tick);
                if (e.tick > lastEvent) {
                    taken += e.damage;
                    if (e.damage > 0) {
                        const trapped = !poison && !stunned && !fell && traps.explains(e.tick, e.damage);
                        const fatal = death && Math.abs(e.tick - death.tick) <= 1 ? death : null;
                        const worn = fatal?.worn ?? wornNow;
                        const believed = fatal?.believed ?? believedIndex(st, now);
                        const by = fatal ? fatal.by : findDamageSourceNpc(st, selfSlot);
                        const key = `${fell ? 'fall' : trapped ? 'trap' : fatal?.source ?? damageSourceName(st, p, selfSlot)}/${worn < 0 ? 'none' : worn}`;
                        stats.takenFrom[key] = (stats.takenFrom[key] ?? 0) + e.damage;
                        const forced = forcedProtects.at(-1)?.index;
                        const needed = forced ?? (by && o.protect ? o.protect(by, st) : 14);
                        const reqLevel = needed === 12 ? 37 : needed === 13 ? 40 : 43;
                        const dagMotherSwitch = by !== undefined && by.id >= 1348 && by.id <= 1356 && (worn === 13 || worn === 14) && now - (lastProtectedAt.get(worn) ?? -Infinity) <= 2;
                        const inFlightFromProtected = (needed !== 14 && worn >= 12 && now - (lastProtectedAt.get(worn) ?? -Infinity) <= 4) || dagMotherSwitch;
                        const koscheiForm4Zero = by?.id === 1293 && prayers.prayerPoints === 0;
                        // An NPC that spawned beside the player and hit in its first tick: no input could come before the hit.
                        const unseen = by !== undefined && e.tick === now && npcsAt === now - 1 && !npcsBefore.includes(by.index) && p.level === lastLevel
                            && Math.max(Math.abs(p.worldX - lastX), Math.abs(p.worldZ - lastZ)) <= 2;
                        const reason = poison ? 'poison' : stunned ? 'pickpocket' : fell ? 'fall' : trapped ? 'script' : koscheiForm4Zero ? 'koschei-drain'
                            : !((prayers.prayerLevel ?? 1) >= reqLevel) ? 'level'
                            : /^unknown\//i.test(key) ? 'unknown-source' : /^elvarg\/14$/i.test(key) ? 'elvarg-melee'
                            : worn === needed ? 'worn' : believed === needed ? 'intent'
                            : protectsNow ? 'other-threat' : inFlightFromProtected ? 'in-flight' : unseen ? 'unseen'
                            // The guard let this hit of this attacker through on the tick that could still stop it.
                            : by !== undefined && letThrough && letThrough.npc === by.index && letThrough.at === e.tick - 1
                                && (letThrough.reason !== 'spared' || (e.damage <= letThrough.top && letThrough.off)) ? letThrough.reason : 'protectable';
                        const missed = reason === 'protectable' || reason === 'first-hit' || reason === 'few-points';
                        if (missed) protectableTaken += e.damage;
                        if (reason === 'spared') sparedTaken += e.damage;
                        if (o.log && (traceDamage || missed || reason === 'spared')) {
                            // The splat has no attacker. Facing and a nearby NPC targeting us are separate observations.
                            o.log(`PRAYER_DAMAGE ${JSON.stringify({
                                tick: e.tick, observedAt: now, tile: fatal?.tile ?? [p.worldX, p.worldZ, p.level], damage: e.damage,
                                target: e.targetIndex, facing: e.sourceIndex, facingType: e.sourceType,
                                candidate: by ? { id: by.id, index: by.index, name: by.name, distance: by.distance } : null,
                                worn, believed, needed, forced: forced ?? null, points: fatal?.points ?? prayers.prayerPoints, reason,
                                pending: pending.kind === 'other' ? pending.type : pending.kind,
                                expected: expect, expectedAt: expect ? expectAt : null,
                                hpAfter: hpAt(e.tick), before, toggled: toggledAt < 0 ? null : { at: toggledAt, prayers: toggled },
                            })}`);
                        }
                    }
                }
                // Brimhaven Agility Arena (level 0 pit / level 3 arena, 2752..2815, 9536..9599) has zero hostile NPCs;
                // floor spikes, pressure pads, sawblades, darts, and pit falls are unprayable traps that must not
                // activate Protect from Melee or trigger mid-obstacle interactLoc resends.
                const inBrimhavenBounds = (p.level === 3 || p.level === 0)
                    && p.worldX >= 2752 && p.worldX <= 2815 && p.worldZ >= 9536 && p.worldZ <= 9599;
                const agilityTrap = inBrimhavenBounds
                    && !p.combat?.inCombat
                    && !findDamageSourceNpc(st, selfSlot);
                const hitWindow = p.combat?.inCombat ? 8 : 3;
                if (e.tick > lastEvent && !stunned && !fell && !poison && !agilityTrap) hitTicks.push({ tick: e.tick, damage: e.damage });
                if (!stunned && !fell && !poison && !agilityTrap && e.tick > ignoreHitsUpTo && now - e.tick <= hitWindow) { hit = true; hitDamage = Math.max(hitDamage, e.damage); }
            }
            if (e.type === 'damage_dealt' && e.sourceType === 'player' && e.tick > swingAt) { swingBefore = swingAt; swingAt = e.tick; }
            newest = Math.max(newest, e.tick);
        }
        if (protectsNow && wornNow >= 12) lastProtectedAt.set(wornNow, now);
        lastEvent = newest;
        const active = believedPrayers(st, intents, now, STATE_LAG - 1);
        // No script turned on what the login shows. Without an owner such a prayer stayed on for the whole fight: 27 points in
        // 68 ticks for Protect from Melee with Ultimate Strength (fight-arena, after 23 ticks without a connection).
        // Until a script sends its first prayer button, each prayer that shows is from the login or from the guard. A login prayer
        // can show late: after a hold, or after the first button of the guard.
        if (o.atLogin && scriptPrayerAt === -Infinity) {
            for (const i of active) if (prayers.activePrayers[i] && !owned.has(i)) { owned.set(i, now); keep.set(i, prayerKeepExpiry(i, now, calm)); }
        }
        const caught = fish.observeTick(st, now, fishing(st), s.client);

        if (pending.kind === 'other' || (pending.kind === 'attack' && !attackTarget(pending.action, st))) flickCueAt = now;
        // An interaction that is not an attack ends when the player has stood idle for its number of ticks,
        // or sooner once the player already moved to/through the target and stopped moving.
        // A staircase can leave the old object several tiles away on a different floor.
        // Retrying it after a flick can operate a different object at the same coordinates.
        if (pending.kind === 'other' && pending.type === 'interactLoc' && pending.startLevel !== undefined
            && p.level !== undefined && pending.startLevel !== p.level) pending = { kind: 'none' };
        // If a useItemOnLoc/interactLoc target loc was visible when sent and has transformed/disappeared (e.g. Waterfall rock 1996 ->
        // roped rock 1997, or Legends' Quest Yommi totem 2954 -> damaged_earth), or the useItemOnLoc item was consumed/transformed
        // (e.g. goldbowlbless_pure -> goldbowlbless_empty on Yommi sapling 2946), the interaction already ran on the server.
        // Clearing pending lets the guard send its prayers without resending refused OpLocU/OpLoc into p_delay/~forcemove.
        if (pending.kind === 'other' && (pending.type === 'useItemOnLoc' || pending.type === 'interactLoc') && pending.action) {
            const pa = pending.action;
            const { useSlot, useItemId } = pending;
            const locGone = pending.sawLoc && !(st.nearbyLocs ?? []).some((l: any) => l.id === pa.locId && l.x === pa.x && l.z === pa.z);
            const itemChanged = useSlot !== undefined && useItemId !== undefined
                && (st.inventory ?? []).find((it: any) => it.slot === useSlot)?.id !== useItemId;
            if (locGone || itemChanged) {
                pending = { kind: 'none' };
            }
        }
        if (pending.kind === 'other') {
            if (pending.type !== 'pickupItem' && (p.worldX !== pending.startX || p.worldZ !== pending.startZ || p.level !== pending.startLevel)) pending.moved = true;
            const animNow = (p.animId ?? -1) !== -1;
            if (animNow && (pending.type === 'useItemOnLoc' || pending.type === 'interactLoc')) pending.animated = true;
            pending.still = p.worldX === lastX && p.worldZ === lastZ && p.level === lastLevel && !animNow ? pending.still + 1 : 0;
            const adjacentPickpocket = isPickpocketAction(pending.action, st) && targetDistance(pending.action!, st) <= 1;
            const clearTicks = pending.type === 'pickupItem' ? (itemInView(st, pending.item, pending.itemX, pending.itemZ) ? PICKUP_IN_VIEW_IDLE_TICKS : pending.need) : pending.moved ? 2 : 3;
            // Once a useItemOnLoc already moved and then stopped (e.g. Waterfall rock 1996 ~forcewalk2 + p_delay before
            // loc_change(1997)), or an animated loc op finished its animation, clear pending before flicking so flicks stay 0-drain without resending.
            const staleBeforeDrain = pending.type !== 'pickupItem' && pending.still >= 1 && now - flickAt >= (pending.type === 'useItemOnLoc' && pending.moved ? 2 : 3);
            const animDone = !!pending.animated && !animNow;
            if (adjacentPickpocket || animDone || staleBeforeDrain || pending.still >= clearTicks || (pending.item !== undefined && held(st, pending.item) > pending.had!)) pending = { kind: 'none' };
        }
        const movedThisTick = p.worldX !== lastX || p.worldZ !== lastZ;
        const stepX = p.worldX - lastX, stepZ = p.worldZ - lastZ;
        // A longer move is a teleport or a ladder.
        const step = Math.abs(stepX) <= 2 && Math.abs(stepZ) <= 2 ? { x: stepX, z: stepZ } : undefined;
        lastX = p.worldX; lastZ = p.worldZ; lastLevel = p.level;
        npcsInView(s.client, st, npcsBefore); npcsAt = now;

        // The NPC that attacks the player, and the game's refusal of an attack on another NPC.
        if (p.combat?.targetType === 'npc' && typeof p.combat.targetIndex === 'number' && p.combat.targetIndex >= 0) {
            lastEngagedNpcIndex = p.combat.targetIndex;
            lastEngagedAt = now;
        }
        if (pending.kind === 'attack' && pending.action.type === 'interactNpc') {
            if (refused && attackerIndex === null) {
                const scriptTarget = pending.action.npcIndex;
                const other = (st.nearbyNpcs ?? []).find((n: any) => n.index !== scriptTarget && autoAttackOf(n, st, selfSlot));
                if (other) attackerIndex = other.index;
            }
            const attack = attackerIndex === null ? null : autoAttackOf((st.nearbyNpcs ?? []).find((n: any) => n.index === attackerIndex), st, selfSlot);
            if (attack) retaliate = { action: attack, at: now };
            else { attackerIndex = null; retaliate = null; }
        } else if (pending.kind === 'none' && st.autoRetaliateEnabled !== false && now - walkAt > 3) {
            // An auto-retaliate fight: keep targeting the active NPC, or recover lastEngagedNpcIndex when a prayer
            // toggle briefly cleared player.combat.targetIndex to -1 while still in combat.
            if (p.combat?.targetType === 'npc' && typeof p.combat.targetIndex === 'number' && p.combat.targetIndex >= 0) {
                const npcs = st.nearbyNpcs;
                let targetNpc: any;
                if (npcs) for (let i = 0; i < npcs.length; i++) if (npcs[i].index === p.combat.targetIndex) { targetNpc = npcs[i]; break; }
                const attack = autoAttackOf(targetNpc, st, selfSlot);
                if (attack) retaliate = { action: attack, at: now };
            } else if (p.combat?.inCombat === true && (p.combat?.targetIndex ?? -1) === -1 && lastEngagedNpcIndex !== null && now - lastEngagedAt <= ENGAGED_TICKS) {
                const n = (st.nearbyNpcs ?? []).find((npc: any) => npc.index === lastEngagedNpcIndex);
                const op = n?.optionsWithIndex?.find((o: any) => /^Attack$/i.test(o.text));
                const freeOrMine = !Number.isSafeInteger(selfSlot) || n?.targetIndex === undefined || n.targetIndex < 0 || n.targetIndex === 32768 + (selfSlot as number);
                if (n && op && !npcDead(n, st) && freeOrMine) {
                    retaliate = { action: { type: 'interactNpc', npcIndex: n.index, optionIndex: op.opIndex, reason: 'SDK' }, at: now };
                } else if (!n || npcDead(n, st)) {
                    lastEngagedNpcIndex = null;
                }
            } else if (!p.combat?.inCombat) {
                lastEngagedNpcIndex = null;
            }
        } else if (pending.kind !== 'none') retaliate = null;

        // The state shows a prayer one tick after the server turned it on.
        if (active.length && !wasActive) flickAt = Math.max(flickAt, now - 1);
        wasActive = active.length > 0;
        // Not during a flick: delete from `owned` only once actual server state shows the prayer off with no in-flight intent.
        if (!expect && !resume.length) for (const [i, at] of owned) if (!prayers.activePrayers[i] && !intents.has(i) && now - at > STATE_LAG) owned.delete(i);

        // The prayers the guard wants on in this tick.
        let wanted: number[] = [];
        const reserve = boostReserve(s.sdk);
        const top = forcedProtects.at(-1);
        if (top?.ask) { top.steady = top.ask(); if (top.steady) { expect = null; resume = []; } }
        threatNow = false;
        activeThreat = false;
        let incoming: number | undefined, rivalNear = false, chaser: any = null, seen: ThreatAssessment | null = null;
        if (!stats.manual) {
            // Pickpocket failure sets npc_setmode(playerface) (thieving.rs2:33) without combat; ignore that stun face unless attacking.
            const stunFaceNpc = lastPickpocketNpcIndex !== null
                && (now - lastPickpocketAt <= 4 || now - pickpocketFailTick <= 3)
                && p.combat?.targetIndex !== lastPickpocketNpcIndex
                ? lastPickpocketNpcIndex
                : null;
            const threat = seen = assessThreat(st, p, selfSlot, { ...threatOpts, step }, hit, stunFaceNpc, !hasNpcThreat);
            if (threat.threatNow) { threatAt = now; threatNow = true; }
            if (threat.npc || threat.rival) activeThreat = true;
            else if (hasNpcThreat && o.protect !== false && Number.isSafeInteger(selfSlot)) {
                chaser = findAttackerNpc(st, 32768 + (selfSlot as number), stunFaceNpc, o.protect);
                if (chaser && !(chaser.distance <= CHASE_TILES)) chaser = null;
            }
            if (!threat.npc && !threat.rival && hit) threat.incoming = hitDamage;
            if (threat.npc) threat.incoming = incomingMaxHit(st, selfSlot, threat.npc, { ...threatOpts, step });
            incoming = threat.incoming; rivalNear = threat.rival !== null;
            // A steady scope keeps its prayer on. Any other scope names the prayer for the threats that come.
            const scope = forcedProtects.at(-1), forced = scope?.index;
            const effectiveThreat = scope?.steady ? { ...threat, threatNow: true, npc: null, incoming: undefined } : threat;
            const effectiveOpts = forced !== undefined ? { ...o, protect: () => forced } : o;
            if (scope?.steady) threatNow = true;
            wanted = chooseWantedPrayers(st, prayers, effectiveOpts, effectiveThreat, pending, forced !== undefined, reserve !== null);
            const through = letsThrough(st, prayers, effectiveThreat, forced !== undefined);
            if (through) letThrough = { at: now, npc: threat.npc.index, reason: through, top: threat.incoming ?? 0, off: wornNow < 0 };
        }
        betweenHits = false;
        chased = null;
        needed = wanted.find(i => i >= 12) ?? null;
        if (chaser) {
            const threat = { threatNow: true, rival: null, npc: chaser, incoming: incomingMaxHit(st, selfSlot, chaser, { ...threatOpts, step }) };
            const named = forcedProtects.at(-1)?.index;
            chased = chooseWantedPrayers(st, prayers, named === undefined ? o : { ...o, protect: () => named }, threat, { kind: 'none' }, named !== undefined)[0] ?? null;
        }
        const p14 = PROTECT.melee, fresh = hitTicks.splice(0), locked = inputHeld(st, now);
        const attackers = !stats.manual && wanted.includes(p14) && !forcedProtects.at(-1)?.steady && !rivalNear && pending.kind !== 'other'
            ? pulseAttackers(st, p, selfSlot, { ...threatOpts, step }) : null;
        careful = typeof p.hp !== 'number' || p.hp <= (incoming ?? p.hp)
            || !!attackers?.some(a => (o.npcThreats?.get(a.id)?.maxHit ?? 0) >= HARD_HIT);
        const pulseOn = pulse.want(now, { attackers: attackers ?? [], swung: fresh.length ? swungNpcs(st, selfSlot) : undefined, hits: fresh, protectOn: active.includes(p14), points: prayers.prayerPoints, dialogOpen: false, held: locked });
        if (attackers && !pulseOn) {
            betweenHits = true;
            wanted = wanted.filter(i => i !== p14);
            keep.delete(p14);
        }
        // The damage of a swing is rolled in its own tick. The points below the half are for the protection.
        const swing = swingAt - swingBefore;
        const boost = swings.want(now, { engaged: pending.kind === 'attack', swung: swingAt === now, speed: swing >= 3 && swing <= 8 ? swing : 4 })
            && (reserve === null ? prayers.prayerPoints * 2 > prayers.prayerLevel : prayers.prayerPoints > reserve);
        if (!boost) {
            for (const i of wanted) if (isOffencePrayer(i)) keep.delete(i);
            wanted = wanted.filter(i => !isOffencePrayer(i));
        }
        for (const i of wanted) keep.set(i, prayerKeepExpiry(i, now, calm));
        if (o.log) {
            const me = Number.isSafeInteger(selfSlot) ? 32768 + (selfSlot as number) : NaN;
            before = {
                at: now, hp: p.hp, points: prayers.prayerPoints, worn: wornNow, needed, wanted, betweenHits, locked, manual: stats.manual,
                saw: seen?.npc ? { index: seen.npc.index, id: seen.npc.id, attacks: seen.attacks, incoming: seen.incoming ?? null } : null,
                chaser: chaser?.index ?? null,
                // Null on a calm tick: the guard saw nobody, and the read of the list costs time on each tick.
                attackers: threatNow || chaser || hit ? (st.nearbyNpcs ?? []).filter((n: any) => n.targetIndex === me).map((n: any) => [n.index, n.id, n.distance]) : null,
            };
        }

        if (prayers.prayerPoints < 1) return;
        // The first free tick sends what is missing. The meal ended the attack, so with a prayer on that tick starts it again.
        if (locked) {
            markPulseCover(s.sdk, false);
            if (active.length && fights(now) && !postDelayActionPending(s)) pendingResend = true;
            return;
        }
        const windows = windowOpen(st, dialogOpenedAt, client);
        markPulseCover(s.sdk, attackers !== null && !windows && !flicksPaused && !p.delayed && now - lostAt > LOST_COVER_TICKS);
        const required = forcedProtects.at(-1);
        const forcedMissing = required !== undefined && !active.includes(required.index);
        // During settlement/logout, pause 2- and 4-packet flick bursts so logout never overflows USER_EVENT_CAP (5)
        // on one TCP flush, while keeping steady overhead protection active if still threatened in combat.
        if (flicksPaused) {
            resume = []; expect = null; pendingResend = false;
            if (!stats.manual && !windows) {
                const needProtect = wanted.find(i => i >= 12 && !prayers.activePrayers[i] && !(intents.get(i)?.on && now - intents.get(i)!.at <= STATE_LAG));
                if (needProtect !== undefined) {
                    why = 'logout steady protection';
                    toggle(needProtect);
                    intents.set(needProtect, { on: true, at: now });
                    owned.set(needProtect, now);
                    stats.protects++;
                }
            }
            return;
        }
        // A server-controlled transition can accept one half of a flick. Keep
        // confirmed cover on, but still repair a lost overhead when controls return.
        if (required?.steady && !stats.manual) {
            if (!windows && forcedMissing && !prayers.activePrayers[required.index] && wanted.includes(required.index)) {
                why = 'steady protection';
                toggle(required.index);
                intents.set(required.index, { on: true, at: now });
                owned.set(required.index, now);
                stats.protects++;
                // The button cancelled the action that the account was on the way to.
                if (pending.kind === 'other' && pending.type !== 'pickupItem' && !pending.animated) { lost = { pending, at: now }; pending = { kind: 'none' }; }
                else resend(st);
            } else if (!windows && !p.delayed && reserve !== null) {
                // The boost of the swings goes on beside the steady prayer, and never touches it.
                const swap = [...wanted.filter(i => isOffencePrayer(i) && !active.includes(i)), ...active.filter(i => isOffencePrayer(i) && owned.has(i) && !wanted.includes(i))];
                const slots = pending.kind === 'attack' ? actionInputCost(pending.action, st) : 0;
                if (swap.length && (inputTick === now ? inputs : 0) + (sentAt === now ? sent : 0) + swap.length + slots <= TICK_INPUTS) {
                    why = 'boost beside the steady prayer';
                    for (const i of swap) {
                        const on = wanted.includes(i);
                        toggle(i);
                        intents.set(i, { on, at: now });
                        if (on) owned.set(i, now);
                    }
                    resend(st);
                }
            }
            return;
        }
        const protectMissing = wanted.some(i => i >= 12 && !active.includes(i));
        if (!windows && pending.kind === 'other' && pending.type !== 'pickupItem' && protectMissing && (required !== undefined || (p.animId ?? -1) === -1 || pending.type === 'useInventoryItem' || pending.type === 'useItemOnItem')) { lost = { pending, at: now }; pending = { kind: 'none' }; }
        const safe = !windows && pending.kind !== 'other';

        // The second tick of a flick of three or four prayers.
        if (resume.length) {
            if (!safe) return;
            finish(now);
            const rCostResume = fights(now) ? (gameFight(now) && retaliate ? actionInputCost(retaliate.action, st) : pending.kind === 'attack' ? actionInputCost(pending.action, st) : 1) : 0;
            if ((sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0) + rCostResume <= TICK_INPUTS) resend(st);
            else if (fights(now)) pendingResend = true;
            return;
        }
        // A new threat needs its overhead on the next input. Waiting for confirmation of the
        // previous style would spend one more server tick protecting against the wrong attack.
        if (safe && expect && protectMissing && wanted.some(i => i >= 12 && !expect?.includes(i))) expect = null;
        // A flick must leave every prayer on. One that the state shows off two ticks later is turned on again, once.
        if (expect) {
            if (now - expectAt < STATE_LAG) {
                // A script that sends a prayer input in each tick keeps this check waiting. A flick that is due goes
                // to the prayers those inputs leave on.
                // The second click of a fishing cycle, with its flick.
                if (safe && expect.length && expect.length <= 2 && fishing(st) && (caught || fish.isSecondTick(now)) && !regenOn(expect) && fish.shouldFlick(now, caught, flickAt)) { flickNow(expect, now); resend(st); return; }
                if (now - flickAt < every || !safe || !expect.length || expect.length > 2 || regenOn(expect)) return;
                const usedLag = (inputTick === now ? inputs : 0) + (sentAt === now ? sent : 0);
                if (usedLag + 2 * expect.length > TICK_INPUTS) return;
                flickNow(expect, now);
                const rCostLag = fights(now) ? (gameFight(now) && retaliate ? actionInputCost(retaliate.action, st) : pending.kind === 'attack' ? actionInputCost(pending.action, st) : 1) : 0;
                if ((sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0) + rCostLag <= TICK_INPUTS) resend(st); else if (fights(now)) pendingResend = true;
                return;
            }
            const shown: boolean[] = prayers.activePrayers;
            // Skip prayers with a fresher in-flight intent so state lag never triggers double-toggle oscillation.
            const missing = expect.filter(i => {
                if (shown[i]) return false;
                const intent = intents.get(i);
                return !(intent && intent.at > expectAt && now - intent.at <= STATE_LAG);
            });
            const kept = expect.filter(i => !missing.includes(i) && shown[i]);
            if (missing.length && !safe && now - expectAt < 10) return;
            expect = null;
            if (missing.length && safe && missing.every(i => wanted.includes(i))) {
                why = 'repair';
                const usedRepair = (inputTick === now ? inputs : 0) + (sentAt === now ? sent : 0);
                const rCostRepair = fights(now) ? (gameFight(now) && retaliate ? actionInputCost(retaliate.action, st) : pending.kind === 'attack' ? actionInputCost(pending.action, st) : 1) : 0;
                if (kept.length > 0 && usedRepair + 2 * kept.length + missing.length + rCostRepair <= TICK_INPUTS && !regenOn(kept)) {
                    for (const i of kept) toggle(i);
                    for (const i of kept) toggle(i);
                    for (const i of missing) { toggle(i); intents.set(i, { on: true, at: now }); }
                    stats.repairs++; stats.flicks++; flickAt = now;
                    expect = [...kept, ...missing]; expectAt = now;
                } else {
                    for (const i of missing) { toggle(i); intents.set(i, { on: true, at: now }); }
                    stats.repairs++;
                    if (kept.length === 0) flickAt = now;
                    expect = [...missing]; expectAt = now;
                }
                if ((sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0) + rCostRepair <= TICK_INPUTS) resend(st);
                else if (fights(now)) pendingResend = true;
                return;
            }
        }
        // Without a prayer toggle the original interaction is still queued on the server.
        if (pending.kind === 'other' && !active.length) return;
        // Walking to a distant non-combat loc/NPC: flick + re-send the walk-to-interact when > 2 tiles away
        // (or walking around an obstacle while > 1 tile away) so the drain timer resets without double-triggering an adjacent loc.
        const distOther = pending.kind === 'other' && pending.action ? targetDistance(pending.action, st) : 0;
        // Only resend at dist 2 while moving when the interaction started > 2 tiles away (walking around an obstacle);
        // never resend once a loc op already started animating (e.g. 3x3 Yommi tree at 2778,2916 stood beside at 2779,2919).
        const canResendOther = !(pending.kind === 'other' && pending.animated)
            && (distOther > 2 || (movedThisTick && distOther > 1 && (pending.kind === 'other' ? (pending.startDist ?? 0) > 2 : false) && now - flickAt >= 2));
        const otherFlickEvery = o.every === undefined ? 2 : every;
        const resendCostOther = pending.kind === 'other' && pending.action ? actionInputCost(pending.action, st) : 1;
        if (!windows && !p.delayed && pending.kind === 'other' && pending.type !== 'pickupItem' && pending.action && (p.animId ?? -1) === -1 && 2 * active.length + resendCostOther <= TICK_INPUTS && !regenOn(active) && now - flickAt >= otherFlickEvery && canResendOther && (inputTick === now ? inputs : 0) + (sentAt === now ? sent : 0) === 0) {
            flickNow(active, now);
            send({ ...pending.action });
            stats.resends++;
            return;
        }
        if (!safe) { if (active.length) hold(windows ? 'window' : pending.kind === 'other' ? pending.type : 'other'); return; }

        const used = (inputTick === now ? inputs : 0) + (sentAt === now ? sent : 0);
        const resendSlots = fights(now) ? (gameFight(now) && retaliate ? actionInputCost(retaliate.action, st) : pending.kind === 'attack' ? actionInputCost(pending.action, st) : 1) : 0;
        const transition = planPrayerTransition(active, wanted, owned, keep, now, fights(now), used, resendSlots);
        if (transition) {
            const { missing, stale, order } = transition;
            // After a flick the guard waits for the view, and the boost of a swing would then drain for two ticks.
            const asFlick = transition.asFlick && reserve === null;
            why = `set ${order.join('+') || 'none'} from ${active.join('+') || 'none'} threat=${threatNow}`;
            if (asFlick) {
                // Every prayer off, then the new set on: the moment with no prayer on clears the drain timer, so a
                // change of the set is a flick too.
                for (const i of active) toggle(i);
                for (const i of order) toggle(i);
                flickAt = now;
                if (order.length) { stats.flicks++; expect = order; expectAt = now; }
                for (const i of new Set([...active, ...order])) intents.set(i, { on: order.includes(i), at: now });
                // Defer deleting deactivated prayers from `owned` until state confirms off (line 366) so a dropped off-toggle retries cleanly.
                for (const i of active) if (!order.includes(i)) keep.delete(i);
                for (const i of missing) owned.set(i, now);
                if (missing.length) stats.protects++;
            } else {
                // Bound non-flick transitions to TICK_INPUTS (reserving resendSlots when fighting unless protection needs priority).
                const needsProtect = missing.some(i => i >= 12);
                const budget = Math.max(1, TICK_INPUTS - used - (needsProtect ? 0 : resendSlots));
                if (used >= TICK_INPUTS) return;
                const sortedMissing = [...missing].sort((a, b) => backFirst(a) - backFirst(b));
                const sendMissing = sortedMissing.slice(0, budget);
                const sendStale = stale.slice(0, Math.max(0, budget - sendMissing.length));
                let predicted = [...active];
                for (const i of sendStale) { toggle(i); predicted = intendToggle(intents, predicted, i, now); }
                for (const i of sendMissing) { toggle(i); predicted = intendToggle(intents, predicted, i, now); }
                if (!active.length && sendMissing.length) flickAt = now;
                for (const i of active) if (!predicted.includes(i)) keep.delete(i);
                // The guard's own prayer is off: the server dropped its button, as in the delay of a door.
                const again = sendMissing.some(i => owned.has(i));
                for (const i of sendMissing) owned.set(i, now);
                if (sendMissing.length) again ? stats.repairs++ : stats.protects++;
            }
            if ((sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0) + resendSlots <= TICK_INPUTS) resend(st);
            else if (fights(now)) pendingResend = true;
            return;
        }

        if (!active.length) return;
        if (regenOn(active)) { hold('regen'); return; }
        if (active.length > MAX_FLICKED) { hold('five'); return; }
        const attack = fights(now) ? 1 : 0;
        if (active.length <= 2) {
            const retryOnCue = o.every === undefined && flickCueAt >= flickAt - 1 && now - flickAt >= 2;
            if (fishing(st)) {
                if (!fish.shouldFlick(now, caught, flickAt)) return;
            } else if (!retryOnCue && now - flickAt < every) return;
            if (used + 2 * active.length > TICK_INPUTS) return;
            flickNow(active, now);
            if ((sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0) + resendSlots <= TICK_INPUTS) resend(st);
            else if (fights(now)) pendingResend = true;
            return;
        }
        // Three or four prayers flick every 4 ticks, the longest gap the timer allows: the prayers of the second tick
        // are off for one tick. The server reads an input one tick after the guard sends it, so a flick that starts
        // one tick before the player's next hit would leave that hit without its Strength and Attack prayers. Such a
        // flick starts one tick early.
        const gap = swingAt - swingBefore, nextSwing = gap >= 3 && gap <= 8 ? swingAt + gap : -1;
        const unbuffed = (start: number) => start + 1 === nextSwing;
        const since = now - flickAt;
        if (every <= 3 ? since < every : (since < 3 || (since === 3 && !unbuffed(now + 1)) || (since === 3 && unbuffed(now)))) return;
        const order = [...active].sort((a, b) => backFirst(a) - backFirst(b));
        // Keep enough room in this tick to turn off all prayers AND re-enable at least protection (order[0]).
        if (order.length + 1 + used > TICK_INPUTS) return;
        why = 'flick-first-tick';
        // The first tick sends 4 inputs when it can, which leaves one for the script: the protection prayer comes back
        // now. With no input left for the attack, the attack waits for the second tick.
        const now1 = Math.max(1, TICK_INPUTS - 1 - used - order.length - attack);
        for (const i of order) toggle(i);
        for (const i of order.slice(0, now1)) toggle(i);
        resume = order.slice(now1);
        expect = active; expectAt = now; flickAt = now;
        stats.flicks++;
        if (used + order.length + Math.min(now1, order.length) + attack <= TICK_INPUTS) resend(st);
        else if (fights(now)) pendingResend = true;
    };
    // Flush a deferred combat resend strictly after tickBody() so no same-tick prayer toggle can cancel it via
    // p_clearpendingaction, and keep pendingResend set if the tick's TICK_INPUTS budget is full.
    const flushPendingResend = () => {
        if (!pendingResend || stopped || stats.yielded || holders > 0) return;
        const st = s.sdk.getState(), p = st?.player;
        if (!p || p.isDead) { pendingResend = false; return; }
        const now = s.tick();
        if (resentAt === now || !fights(now)) { pendingResend = false; return; }
        if (windowOpen(st, dialogOpenedAt, client) || pending.kind === 'other') return;
        if (p.delayed || isInputDelayed(s, now)) return;
        if (postDelayActionInTick(s, now) || postDelayActionPending(s)) { pendingResend = false; return; }
        const rCost = gameFight(now) && retaliate
            ? actionInputCost(retaliate.action, st)
            : pending.kind === 'attack' ? actionInputCost(pending.action, st) : 1;
        if ((sentAt === now ? sent : 0) + (inputTick === now ? inputs : 0) + rCost > TICK_INPUTS) return;
        resend(st);
    };
    const off = s.onTick(() => { tickBody(); if (!flicksPaused) { flushPendingResend(); resendLost(); resendWatched(); } });

    const stop = () => {
        if (stopped) return;
        stopped = true;
        markPulseCover(s.sdk, false);
        off();
        unregisterSessionPrayer(s.sdk);
        o.log?.(`PRAYER_GUARD ${JSON.stringify({ ...stats, points: [pointsFirst, pointsLast], taken, protectableTaken, sparedTaken })}`);
        if (client && observer && client.executeBotAction === observer) client.executeBotAction = original;
    };
    // Stops the guard and turns the guard's own prayers off: before a logout, and for a script that needs every prayer
    // off before it starts. Waits up to 4 ticks until the state shows them off.
    const release = async (): Promise<void> => {
        const state = () => s.sdk.getState()?.prayers?.activePrayers as boolean[] | undefined;
        const mine = [...owned.keys()].filter(i => state()?.[i]);
        if (stopped) return;
        why = 'release';
        for (const i of mine) toggle(i);
        stop();
        if (!mine.length) return;
        await new Promise<void>(done => {
            let left = 4;
            const end = s.onTick(() => { if (--left <= 0 || !mine.some(i => state()?.[i])) { end(); done(); } });
            void s.ended?.then(() => { end(); done(); });
        });
    };
    // A hold (hold.ts): the loop that holds the guard sends every prayer input. A flick of the guard that is in
    // progress ends here, and the loop turns its prayers that are off on again.
    const holdGuard = () => {
        holders++;
        // Keep responsibility for guard-owned prayers across a hold (both auto-enabled protection and forced scopes).
        // Otherwise the guard loses ownership on release and keeps flicking them forever during calm/skilling tasks.
        for (const index of owned.keys()) heldPrayers.add(index);
        resume = []; expect = null; owned.clear(); pending = { kind: 'none' }; pendingResend = false; retaliate = null; lastEngagedNpcIndex = null;
        let held = true;
        return { release: () => {
            if (!held) return;
            held = false;
            if (--holders) return;
            if (!stats.manual && !stats.yielded) {
                for (const index of heldPrayers) owned.set(index, s.tick());
            }
            heldPrayers.clear();
        } };
    };
    const protectGuard = (prayerIndex: number, mode?: ProtectMode) => {
        // The script asks the guard, so its earlier buttons do not count.
        takeBack();
        const active = s.sdk.getState()?.prayers?.activePrayers;
        const scope = { index: prayerIndex, steady: mode === 'steady', ask: typeof mode === 'function' ? mode : null, startedOff: !!active && !active[prayerIndex] };
        forcedProtects.push(scope);
        if (scope.steady) { expect = null; resume = []; }
        threatNow = true;
        let released = false;
        return {
            release: () => {
                if (released) return;
                released = true;
                const idx = forcedProtects.indexOf(scope);
                if (idx >= 0) forcedProtects.splice(idx, 1);
            },
        };
    };
    const pauseFlicks = (on: boolean) => {
        flicksPaused = on;
        if (on) {
            resume = [];
            expect = null;
            pendingResend = false;
            lost = null;
            watch = null;
        }
    };
    registerSessionPrayer(s.sdk, holdGuard, protectGuard);
    void s.ended?.then(stop);
    return { stop, release, hold: holdGuard, protect: protectGuard, pauseFlicks, stats: () => ({ ...stats, holdsBy: { ...stats.holdsBy }, takenFrom: { ...stats.takenFrom } }), note };
}
