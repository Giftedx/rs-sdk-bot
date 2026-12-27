// Alfred Grimhand's Barcrawl: the bars, their prices and the card. Paths are under vendor/rs-sdk/server/content/scripts/.
// The server does not send %barcrawl (77) to the client (quests/quest_barcrawl/configs/quest_barcrawl.varp has no
// transmit). The card shows it: its Read option (opheld1, quests/quest_barcrawl/scripts/quest_barcrawl.rs2) opens the
// scroll interface with one line for each bar (general/scripts/scroll.rs2 scroll_barcrawl_card), or with all ten bars
// signed says "You are too drunk to be able to read the barcrawl card".

import { spellRunes } from './teleport-runes';

export const BARCRAWL_CARD = 455;
export const BARCRAWL_SHIP_FARE = 30;

// The drink that each bartender sells for the card, and the card's line for the bar (scroll_barcrawl_card).
export const BARCRAWL_BARS = {
    blurberry: { price: 10, card: /^Blurberry's Bar/i },
    jollyboar: { price: 10, card: /^Jolly Boar Inn/i },
    bluemoon: { price: 50, card: /^BlueMoon Inn/i },
    risingsun: { price: 70, card: /^Rising Sun Inn/i },
    rustyanchor: { price: 8, card: /^Rusty Anchor Inn/i },
    zambo: { price: 7, card: /^Karamja Spirits Bar/i },
    deadman: { price: 15, card: /^Dead Man's Chest/i },
    flyinghorse: { price: 8, card: /^Flying Horse Inn/i },
    dragoninn: { price: 12, card: /^Dragon Inn/i },
    foresters: { price: 18, card: /^Foresters Arms/i },
} as const;
export type BarcrawlBar = keyof typeof BARCRAWL_BARS;
export const BARCRAWL_BAR_KEYS = Object.keys(BARCRAWL_BARS) as BarcrawlBar[];
// Post-signature p_delay(2) (3 ticks) on bartenders whose "The bartender signs your card." message collides with
// Rusty Anchor (areas/area_port_sarim/scripts/bartender.rs2:61, no p_delay) and therefore cannot sit in
// knowledge/landing-holds.json. Verified in areas/area_varrock/scripts/bartender.rs2:60-61 (jollyboar) & 136-137 (bluemoon).
export const BARCRAWL_POST_SIGN_DELAY_TICKS: Partial<Record<BarcrawlBar, number>> = {
    jollyboar: 3,
    bluemoon: 3,
};
export const barcrawlPostSignDelay = (bar: BarcrawlBar): number => BARCRAWL_POST_SIGN_DELAY_TICKS[bar] ?? 0;
// The two Karamja bars: the ship from Port Sarim takes the player there and the customs officer's ship takes the player
// to Ardougne (sailors.rs2:14-31, customs_officer.rs2:72-84).
export const KARAMJA_BARS: readonly BarcrawlBar[] = ['zambo', 'deadman'];

// The coins that the bars not yet signed cost: their drinks, and both ships when a Karamja bar is left.
export function barcrawlCost(signed: ReadonlySet<BarcrawlBar>): number {
    let coins = 0;
    for (const bar of BARCRAWL_BAR_KEYS) if (!signed.has(bar)) coins += BARCRAWL_BARS[bar].price;
    if (KARAMJA_BARS.some((bar) => !signed.has(bar))) coins += 2 * BARCRAWL_SHIP_FARE;
    return coins;
}

/** The coins that the bars left cost from where the account stands: on Karamja the ship there is paid, the ship off is not. */
export function barcrawlCostFrom(signed: ReadonlySet<BarcrawlBar>, onKaramja: boolean): number {
    if (!onKaramja) return barcrawlCost(signed);
    return barcrawlCost(signed) + (KARAMJA_BARS.some((bar) => !signed.has(bar)) ? -BARCRAWL_SHIP_FARE : BARCRAWL_SHIP_FARE);
}

// The whole Barcrawl: 208 coins of drinks and 60 for the two ships.
export const BARCRAWL_FULL_COST = barcrawlCost(new Set());

// The bar order of a run that casts the Falador, Varrock and Camelot teleports (scripts/generated/quest-barcrawl.ts).
export const BARCRAWL_TELEPORT_BARS: readonly BarcrawlBar[] = [
    'blurberry', 'risingsun', 'rustyanchor', 'zambo', 'deadman', 'flyinghorse', 'dragoninn', 'bluemoon', 'jollyboar', 'foresters',
];
/** A card signed bar after bar in the teleport order belongs to a run that stopped in it: the bars left are the rest of that order. */
export const stoppedInTeleportOrder = (signed: ReadonlySet<BarcrawlBar>): boolean =>
    BARCRAWL_TELEPORT_BARS.slice(0, signed.size).every((bar) => signed.has(bar));

// The one tour that signs the ten bars and makes the Scorpion Catcher visits that lie beside them: the monastery
// (scorpion C, upstairs) from Falador, and a Seer beside the Foresters Arms. It starts with the card at the Barbarian
// Outpost and ends at the outpost gate; the Taverley dungeon (scorpion A) and Thormac follow. The bars need only the card,
// the catches only the cage (quest_scorpcatcher.rs2:14-39), and scorpion A the Seer (scorpionwall, :45-53).
// packages/workers/test/scorpion-tour.test.ts solves the order from the router's legs.
export type ScorpionVisit = 'monastery' | 'seer';
export type ScorpionTourStop = { readonly teleport?: string; readonly bar?: BarcrawlBar; readonly visit?: ScorpionVisit };
export const SCORPION_TOUR: readonly ScorpionTourStop[] = [
    { bar: 'risingsun', teleport: 'magic:falador_teleport' },
    { visit: 'monastery' },
    { bar: 'bluemoon', teleport: 'magic:varrock_teleport' },
    { bar: 'jollyboar' },
    // Lumbridge, the Al Kharid toll gate and the Al Kharid glider to the Grand Tree.
    { bar: 'blurberry', teleport: 'magic:lumbridge_teleport' },
    // The Stronghold spirit tree to the Battlefield of Khazard.
    { bar: 'flyinghorse' },
    { bar: 'dragoninn' },
    { bar: 'rustyanchor', teleport: 'magic:falador_teleport' },
    { bar: 'zambo' },
    { bar: 'deadman' },
    { visit: 'seer', teleport: 'magic:camelot_teleport' },
    { bar: 'foresters' },
];
// The toll of the Al Kharid gate on the way to the glider. The tour takes one ship, so barcrawlCost covers it.
export const AL_KHARID_TOLL = 10;

// The teleports each order casts. After the tour: Falador to the Taverley dungeon, then Camelot to Thormac. Without it:
// Falador, Varrock and Camelot in the Barcrawl, Falador to the dungeon, Falador to the monastery, Camelot to Thormac.
const FAL = 'magic:falador_teleport', VAR = 'magic:varrock_teleport', CAM = 'magic:camelot_teleport';
export const SCORPION_CASTS = {
    tour: [...SCORPION_TOUR.flatMap((s) => (s.teleport ? [s.teleport] : [])), FAL, CAM],
    plain: [FAL, VAR, CAM, FAL, FAL, CAM],
    afterBars: [FAL, FAL, CAM],
    afterBarsWithC: [FAL, CAM],
} as const satisfies Record<string, readonly string[]>;
// The runes of a list of casts, by item id (knowledge/teleports.json).
export function castRunes(casts: readonly string[]): Map<number, number> {
    const out = new Map<number, number>();
    for (const comp of casts) for (const [id, n] of Object.entries(spellRunes(comp) ?? {})) out.set(Number(id), (out.get(Number(id)) ?? 0) + n);
    return out;
}

// The tour needs every cast and the glider (The Grand Tree). An account short of one keeps the plain order, which walks
// from the outpost to Blurberry and casts what it can.
export const scorpionTourReady = (count: (id: number) => number, canCast: (comp: string) => boolean, gliders: boolean): boolean =>
    gliders && [...castRunes(SCORPION_CASTS.tour)].every(([id, n]) => count(id) >= n)
    && SCORPION_TOUR.every((s) => s.teleport === undefined || canCast(s.teleport));

// The Scorpion Catcher cages that hold scorpion A (pack/obj.pack: 457 a, 458 ab, 459 ac, 463 full): the Taverley dungeon
// has nothing left for them.
export const SCORPION_CAGES_WITH_A: readonly number[] = [457, 458, 459, 463];

// The Scorpion Catcher cages that hold scorpion C (pack/obj.pack: 459 ac, 461 bc, 462 c, 463 full).
export const SCORPION_CAGES_WITH_C: readonly number[] = [459, 461, 462, 463];

// The Scorpion Catcher cages that hold scorpion B (pack/obj.pack: 458 ab, 460 b, 461 bc, 463 full). Scorpion B lives
// inside the Barbarian Outpost, whose gate lets a player through only at %barcrawl 2 (areas/area_barbarian_outpost/
// scripts/outpost_gate.rs2:1-5), and %barcrawl never goes back from 2 (barbarian_outpost_guard.rs2:5-9). So a held
// cage with scorpion B shows a finished Barcrawl, which the client cannot read from varp 77.
export const SCORPION_CAGES_WITH_B: readonly number[] = [458, 460, 461, 463];
export const barcrawlDoneByCage = (held: (id: number) => number): boolean => SCORPION_CAGES_WITH_B.some((id) => held(id) > 0);

// The bars that the card's scroll lines name as completed, or undefined when a bar has no line.
export function barcrawlSigned(lines: readonly string[]): Set<BarcrawlBar> | undefined {
    const text = lines.map((l) => l.replace(/@[a-z0-9]+@/gi, '').trim());
    const signed = new Set<BarcrawlBar>();
    for (const bar of BARCRAWL_BAR_KEYS) {
        const line = text.find((l) => BARCRAWL_BARS[bar].card.test(l));
        if (line === undefined) return undefined;
        if (/- Completed!/i.test(line)) signed.add(bar);
    }
    return signed;
}

export type BarcrawlCardIO = {
    // The pack slot of the card, or undefined.
    cardSlot(): number | undefined;
    // Sends the card's Read option (opheld1).
    read(slot: number): Promise<unknown>;
    // The open main modal, or -1.
    modal(): number;
    // The text of an interface component.
    text(component: number): string | undefined;
    closeModal(): Promise<unknown>;
    // Counts the game messages that match.
    messages(re: RegExp): number;
    wait(ok: () => boolean, ticks: number): Promise<boolean>;
};

// The scroll interface (interface.pack): the modal and its bar lines scroll:com_4 to scroll:com_13.
export const SCROLL: { readonly modal: number; readonly lines: readonly number[] } = { modal: 1136, lines: Array.from({ length: 10 }, (_, i) => 1141 + i) };
const TOO_DRUNK = /too drunk to be able to read the barcrawl card/i;

// Reads the card in the pack. Undefined: no card in the pack, or no scroll and no message within the deadline.
export async function readBarcrawlCard(io: BarcrawlCardIO): Promise<Set<BarcrawlBar> | undefined> {
    const slot = io.cardSlot();
    if (slot === undefined) return undefined;
    if (io.modal() !== -1) {
        await io.closeModal();
        await io.wait(() => io.modal() === -1, 5);
    }
    const drunk = io.messages(TOO_DRUNK);
    await io.read(slot);
    let signed: Set<BarcrawlBar> | undefined;
    const seen = await io.wait(() => {
        if (io.messages(TOO_DRUNK) > drunk) {
            signed = new Set(BARCRAWL_BAR_KEYS);
            return true;
        }
        if (io.modal() !== SCROLL.modal) return false;
        signed = barcrawlSigned(SCROLL.lines.map((c) => io.text(c) ?? ''));
        return signed !== undefined;
    }, 8);
    if (io.modal() !== -1) {
        await io.closeModal();
        await io.wait(() => io.modal() === -1, 5);
    }
    return seen ? signed : undefined;
}
