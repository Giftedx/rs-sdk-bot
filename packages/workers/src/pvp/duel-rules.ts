// The Duel Arena's own rules and texts (vendor content scripts/minigames/game_duelarena), with no session: the interface
// ids, the end of a duel, the check of the two duel screens, and the fight options of a duel.
import { playerNameForms } from '../../../../vendor/rs-sdk/sdk/action-quantity';
import { componentId } from '../../../core/src/logout';
import type { FightOptions } from './types';

/** Interface ids by their names in the content's pack/interface.pack, and the varp of the duel rules (pack/varp.pack). */
export const DUEL_UI = {
    select: componentId('duel_select_type'), selectOwn: componentId('duel_select_type:inv'), selectOther: componentId('duel_select_type:otherinv'),
    selectAccept: componentId('duel_select_type:accept'),
    confirm: componentId('duel_confirm'), confirmOwn: componentId('duel_confirm:inv'), confirmOther: componentId('duel_confirm:otherinv'),
    confirmOwnText: componentId('duel_confirm:com_103'), confirmOtherText: componentId('duel_confirm:com_104'), confirmAccept: componentId('duel_confirm:accept'),
    win: componentId('duel_win'),
} as const;
export const DUEL_OPTIONS_VARP = 286;
/** Player option 1 in the challenge area; the fight option is 2, as in the Wilderness. */
export const CHALLENGE_OP = 1;
export const NOTHING_STAKED = 'Absolutely nothing!';
/** Where a finished duel puts both players (duel_arena_finish.rs2 duel_reset_all). */
const RETURN_AREA = { x1: 3355, x2: 3379, z1: 3267, z2: 3279 } as const;
export const inReturnArea = (p: { x: number; z: number }): boolean =>
    p.x >= RETURN_AREA.x1 && p.x <= RETURN_AREA.x2 && p.z >= RETURN_AREA.z1 && p.z <= RETURN_AREA.z2;
/** The south-west corners of the six fight pits (duel_arena.dbrow), each 25 by 15 tiles. */
const PITS = [[3333, 3244], [3364, 3225], [3333, 3206], [3364, 3244], [3333, 3225], [3364, 3206]] as const;
/**
 * The middle of the pit that `p` stands in, or null outside the pits. The arena puts each player on a random tile, and a
 * player sees 15 tiles far. Two players who see nobody meet when both walk to the middle.
 */
export const pitMiddle = (p: { x: number; z: number }): { x: number; z: number } | null => {
    const pit = PITS.find(([x, z]) => p.x >= x && p.x < x + 25 && p.z >= z && p.z < z + 15);
    return pit ? { x: pit[0] + 12, z: pit[1] + 7 } : null;
};
/** The one tile that the bank chest at (3381, 3269) opens from: its other sides are shut. */
export const DUEL_POST = { x: 3381, z: 3268 } as const;

const plain = (text: string) => text.trim().toLowerCase().replace(/[_\u00a0]/g, ' ');

/** The outcome that a game message gives a duel against `rival`, or null for any other text. */
export function duelEnd(text: string, rival: string): 'kill' | 'died' | 'lost' | null {
    const t = plain(text);
    if (t === 'oh dear you are dead!') return 'died';
    if (t === 'your opponent timed out, there was no winner!' || t === 'your duel ended in an honourable draw.') return 'lost';
    for (const form of [rival, ...playerNameForms(rival)]) {
        const name = plain(form);
        if (t === `well done! you have defeated ${name}!` || t === `well done! ${name} resigned!`) return 'kill';
    }
    return null;
}

/** Fight options for a duel: no way out, no Protect Item (a duel death costs no item), and no skull rule. */
export function arenaOptions(o: FightOptions): FightOptions {
    return {
        ...o, arena: true, protectItem: false, exitOnDanger: false, neverSkull: false, flee: false,
        escapeAt: undefined, escapeOutnumbered: undefined, escapeSpell: undefined, escapeLatch: undefined,
        escapeRoute: false, maxWild: undefined, maxDistance: undefined,
    };
}

export type DuelScreen = {
    /** Item ids of both stake panels; an unknown panel is null. */
    own: readonly number[] | null; other: readonly number[] | null;
    /** The bits of the duel rules; undefined when the client does not show them. */
    rules: number | undefined;
    /** The two stake texts of the second screen; undefined on the first screen. */
    ownText?: string; otherText?: string;
};
/** Why a duel screen must not be accepted, or null when nobody staked and no rule is set. Unknown is a refusal. */
export function duelRefusal(d: DuelScreen): string | null {
    if (!d.own || !d.other) return 'a stake panel is not readable';
    if (d.own.length || d.other.length) return `a stake is on the screen (${d.own.length} ours, ${d.other.length} theirs)`;
    if (d.rules === undefined) return 'the duel rules are not readable';
    if (d.rules !== 0) return `duel rules are set (${d.rules})`;
    for (const text of [d.ownText, d.otherText]) if (text !== undefined && text !== NOTHING_STAKED) return `the stake text reads "${text}"`;
    return null;
}

export type DuelVerdict = 'win' | 'loss' | 'draw';
/** As sparScore: a win is 200 plus the damage margin, a loss -200 plus the margin, a draw the margin alone. */
export function duelScore(verdict: DuelVerdict, dealt: number, taken: number): number {
    const margin = Math.max(-99, Math.min(99, dealt - taken));
    return (verdict === 'win' ? 200 : verdict === 'loss' ? -200 : 0) + margin;
}
