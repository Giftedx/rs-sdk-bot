// The attacks that the game refuses, and the next step after each. A fight that does not read the refusal waits for
// hits that never come.
import { isGameText, type MessageLike } from './game-messages';

// Single-combat check (player_combat.rs2 player_in_combat_check): "I'm already under attack!" when another NPC or a player
// hit the account in the last 8 ticks, also when that NPC is dead now; "Someone else is fighting that." when another player
// hit the clicked NPC in the last 8 ticks. Only the second one is about the clicked NPC.
export const COMBAT_WINDOW_TICKS = 8;

export type AttackRefusal = 'under-attack' | 'contested' | 'unreachable';

export function classifyAttackRefusal(text: string | undefined): AttackRefusal | null {
    const t = text ?? '';
    if (/already under attack/i.test(t)) return 'under-attack';
    if (/someone else is fighting/i.test(t)) return 'contested';
    if (/can't reach|cannot reach/i.test(t)) return 'unreachable';
    return null;
}

export type AttackRefusalStep =
    // Skip the clicked NPC for this many ticks.
    | { kind: 'block'; ticks: number }
    // Fight the NPC that hit the account; the clicked NPC stays free.
    | { kind: 'fight-attacker'; npcIndex: number }
    // Wait out the combat window of the account, then click the same NPC again.
    | { kind: 'wait'; ticks: number };

/**
 * The next step after a refused attack. `stateTick` and `lastDamageTick` both come from the SDK state (`state.tick`,
 * `player.combat.lastDamageTick`), so the rest of the 8-tick window is their difference.
 */
export function attackRefusalStep(
    refusal: AttackRefusal,
    o: { attackerIndex?: number; stateTick: number; lastDamageTick: number },
): AttackRefusalStep {
    if (refusal !== 'under-attack') return { kind: 'block', ticks: COMBAT_WINDOW_TICKS };
    if (o.attackerIndex !== undefined && o.attackerIndex >= 0) return { kind: 'fight-attacker', npcIndex: o.attackerIndex };
    const left = o.lastDamageTick >= 0 ? o.lastDamageTick + COMBAT_WINDOW_TICKS - o.stateTick : 1;
    return { kind: 'wait', ticks: Math.max(1, Math.min(COMBAT_WINDOW_TICKS, left)) };
}

/** The newest message, as the `cursor` of refusalStepSince. Read it before the attack. */
export function messageCursor(messages: readonly { observationId?: number; tick?: number }[]): number {
    let c = -Infinity;
    for (const m of messages) c = Math.max(c, m.observationId ?? m.tick ?? -Infinity);
    return c;
}

/** The step after the first refusal that the game sent after `cursor`, or null when it sent none. */
export function refusalStepSince(o: {
    messages: readonly (MessageLike & { observationId?: number; tick?: number })[];
    cursor: number; attackerIndex?: number; stateTick: number; lastDamageTick: number;
}): AttackRefusalStep | null {
    for (const m of o.messages) {
        const refusal = (m.observationId ?? m.tick ?? -1) > o.cursor && isGameText(m) ? classifyAttackRefusal(m.text ?? undefined) : null;
        if (refusal) return attackRefusalStep(refusal, o);
    }
    return null;
}
