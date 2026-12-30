// Alfred Grimhand's Barcrawl (miniquest, no QP: not in general/configs/quest.constant) from preset barcrawl (beside the
// Barbarian Outpost gate guards). It opens the outpost gate for Scorpion Catcher's scorpion B
// (areas/area_barbarian_outpost/scripts/outpost_gate.rs2:1-5) and the Barbarian course. Paths below are under
// vendor/rs-sdk/server/content/scripts/. Varp %barcrawl (77): 1 from the guard ("Looks can be deceiving...", the card
// 455, barbarian_outpost_guard.rs2:11-31); bits 3-12 one per bar (quest_barcrawl.constant); the guard with all ten
// bits sets 2 (barbarian_outpost_guard.rs2:48-60). Each bartender has the "Alfred Grimhand's Barcrawl" option while its
// bit is clear and the card is in the pack. Prices: Rising Sun 70, Rusty Anchor 8, Zambo 7, Dead Man's Chest 15,
// Flying Horse 8, Dragon Inn 12, Blue Moon 50, Jolly Boar 10, Foresters Arms 18, Blurberry 10 = 208 coins; two ships
// at 30 (sailors.rs2:14-31, customs_officer.rs2:72-84). Order: the Gnome Stronghold (Blurberry), Falador Teleport,
// Port Sarim, the ship to Musa Point, Brimhaven, the ship to Ardougne, Yanille, Varrock Teleport, Camelot Teleport
// (Foresters Arms), the walk back to the outpost.
import { openQuest } from './quest-lib';
import { coinsMissing } from '../../packages/workers/src/quest/prep-utils';
import { questSail } from '../../packages/workers/src/quest/helpers';
import { coalStop, horrorMealStop, hudoStop, sarimShopsStop, toadLegsStop } from '../../packages/workers/src/quest/passing-stops';
import { BARCRAWL_CARD, KARAMJA_BARS, SCORPION_TOUR, barcrawlCost, barcrawlCostFrom, barcrawlPostSignDelay, BARCRAWL_SHIP_FARE, readBarcrawlCard, stoppedInTeleportOrder, type BarcrawlBar, type ScorpionVisit } from '../../packages/workers/src/quest/barcrawl';
import { onKaramja } from '../../packages/core/src/spawn-index';

type Quest = Awaited<ReturnType<typeof openQuest>>;

// The server does not send %barcrawl to the client (quest_barcrawl.varp has no transmit), so the client cannot read
// it. The gate shows it: it lets the player through when %barcrawl is ^barcrawl_complete, and before that a
// Barbarian guard within 5 tiles talks instead (outpost_gate.rs2:1-5). `tryGate` opens the gate and tells if the player
// went through. When it did not, the Barcrawl runs, and the gate must then let the player through.
export async function establishBarcrawlGate(tryGate: () => Promise<boolean>, run: () => Promise<void>): Promise<void> {
    if (await tryGate()) return;
    await run();
    if (!(await tryGate())) throw Error('Barcrawl gate shut after the Barcrawl');
}

const CARD = BARCRAWL_CARD;
const GUARD = { x: 2544, z: 3569 };
const SIGN = /sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature/i;
const BUY = /^(you buy|the bartender (hands|serves|gives) you)/i;
// Bars: NPC name, a tile near its spawn (knowledge/npcs.json).
const BAR = {
    risingsun: { re: /^barmaid$/i, at: { x: 2957, z: 3370 } },
    rustyanchor: { re: /^bartender$/i, at: { x: 3045, z: 3257 } },
    zambo: { re: /^zambo$/i, at: { x: 2925, z: 3143 } },
    deadman: { re: /^bartender$/i, at: { x: 2797, z: 3155 } },
    // The bar room's east door (loc_1533, west wall of 2576,3320); the SDK route ends outside it (test run t2).
    flyinghorse: { re: /^bartender$/i, at: { x: 2575, z: 3320 }, door: { x: 2576, z: 3320 } },
    dragoninn: { re: /^bartender$/i, at: { x: 2556, z: 3078 } },
    bluemoon: { re: /^bartender$/i, at: { x: 3226, z: 3399 } },
    jollyboar: { re: /^bartender$/i, at: { x: 3277, z: 3488 } },
    foresters: { re: /^bartender$/i, at: { x: 2690, z: 3493 } },
    blurberry: { re: /^blurberry$/i, at: { x: 2480, z: 3490 } },
};
const SARIM_SAILOR = { x: 3028, z: 3221 };    // Seaman Lorris (and the other sailors), sailors.rs2
const MUSA_DECK = { x: 2956, z: 3143 };        // 1_46_49_12_7
const BRIM_CUSTOMS = { x: 2772, z: 3229 };     // customs officers 2772,3225 / 2772,3231 / 2773,3229
const ARDY_DECK = { x: 2683, z: 3268 };        // 1_41_51_59_4
const BLUR_LADDER = { x: 2466, z: 3495 };      // ladder (1747) in the Grand Tree, maps/m38_54.jm2; level 1 reaches Blurberry
const GNOME_GATE = { id: 190, x: 2459, z: 3383 }; // gnome_areagate (areas/area_gnome/scripts/gnome_gate.rs2), entrances z 3382 / 3385
// Walkable road midpoints so short corridor walks keep reserved Barcrawl teleports (Varrock Fire rune + Falador Law).
const OUTPOST_TO_GNOME_GATE_MID = { x: 2551, z: 3473 };
const FALADOR_TO_RUSTY_MID = { x: 3019, z: 3274 };

export function barcrawlGnomeGatePath(from: { worldX: number; worldZ: number } | null | undefined, inside: boolean): { x: number; z: number; tol: number }[] {
    const dest = { x: GNOME_GATE.x + 2, z: inside ? 3380 : 3387, tol: 2 };
    if (inside && from && from.worldX >= 2520 && from.worldZ >= 3540) {
        return [{ x: OUTPOST_TO_GNOME_GATE_MID.x, z: OUTPOST_TO_GNOME_GATE_MID.z, tol: 4 }, dest];
    }
    return [dest];
}

export function barcrawlWalkPoints(name: BarcrawlBar, from: { worldX: number; worldZ: number } | null | undefined): { x: number; z: number; tol: number }[] {
    const dest = { x: BAR[name].at.x, z: BAR[name].at.z, tol: 4 };
    if (name === 'rustyanchor' && from && Math.max(Math.abs(from.worldX - BAR.risingsun.at.x), Math.abs(from.worldZ - BAR.risingsun.at.z)) <= 25) {
        return [{ x: FALADOR_TO_RUSTY_MID.x, z: FALADOR_TO_RUSTY_MID.z, tol: 4 }, dest];
    }
    return [dest];
}

// The bar order with teleports (Falador, Varrock, Camelot, a law rune each) holds only when the account can cast all
// three. Without them the order takes Varrock's two bars first (the Stronghold spirit tree lands by the Jolly Boar), then
// Falador and the ships, and ends at Yanille and Seers beside the outpost: the teleport order walks Yanille to Varrock and
// Varrock to Seers, 622 ticks for those three bars on foot.
export const BARCRAWL_TELEPORTS = ['magic:falador_teleport', 'magic:varrock_teleport', 'magic:camelot_teleport'] as const;
export const barcrawlTeleportOrder = (canCast: (comp: string) => boolean, laws: number): boolean =>
    laws >= BARCRAWL_TELEPORTS.length && BARCRAWL_TELEPORTS.every((c) => canCast(c));

// The bar order of a Barcrawl that goes on from a card: Varrock, Falador and Port Sarim, Karamja, Ardougne and Yanille,
// Seers' Village, the Gnome Stronghold, then the guard. The walks between them are multimodal (teleports and transports).
// A card that stopped in the teleport order (barcrawl.ts stoppedInTeleportOrder) goes on in that order.
export const BARCRAWL_RESUME_ORDER: readonly BarcrawlBar[] = [
    'jollyboar', 'bluemoon', 'risingsun', 'rustyanchor', 'zambo', 'deadman', 'flyinghorse', 'dragoninn', 'foresters', 'blurberry',
];

// The reason that a Barcrawl cannot start: fewer coins than the bars left and their ships cost.
export function barcrawlCoinRefusal(coins: number, signed: ReadonlySet<BarcrawlBar>, fromKaramja = false): string | null {
    const cost = barcrawlCostFrom(signed, fromKaramja);
    return coins < cost ? coinsMissing(`The bar crawl (${10 - signed.size} bars left)`, coins, cost) : null;
}

// The landing tiles of the tour's teleports (barcrawl.ts SCORPION_TOUR).
const TELEPORT_AT: Readonly<Record<string, { x: number; z: number }>> = {
    'magic:falador_teleport': { x: 2965, z: 3378 },
    'magic:varrock_teleport': { x: 3213, z: 3424 },
    'magic:lumbridge_teleport': { x: 3222, z: 3218 },
    'magic:camelot_teleport': { x: 2757, z: 3478 },
};

// `visits`: the Scorpion Catcher visits beside the bars (quest-scorpion.ts). With `tour` a fresh card runs SCORPION_TOUR;
// a resumed card makes the Seer visit before the Foresters Arms.
export type BarcrawlOptions = { tour?: boolean; visits?: Partial<Record<ScorpionVisit, () => Promise<void>>> };

export async function runBarcrawl(q: Quest, opts: BarcrawlOptions = {}): Promise<{ done: boolean; signed: number }> {
    // A card in the pack is a Barcrawl in progress: the card names the bars that signed it, and the guard's start talk
    // would only ask how it goes (barbarian_outpost_guard.rs2 outpost_guard_progress).
    const resume = q.has(CARD);
    let signedAtStart = new Set<BarcrawlBar>();
    if (resume) {
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20);
        const c = (q.s as any).client;
        const read = await readBarcrawlCard({
            cardSlot: () => q.st()?.inventory?.find((i: any) => i.id === CARD && i.count > 0)?.slot,
            read: (slot) => q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' }),
            modal: () => c?.mainModalId ?? -1,
            text: (component) => c?.ifType(component)?.text,
            closeModal: () => q.s.direct({ type: 'closeModal', reason: 'SDK' }),
            messages: (re) => q.msgCount(re),
            wait: (ok, ticks) => q.waitUntil(ok, ticks),
        });
        if (!read) await q.fail('barcrawl card unread');
        signedAtStart = read!;
    }
    // The ship's deck off Musa Point (level 1) counts: that fare is paid too.
    const islandNow = (): boolean => { const p = q.pos(); return !!p && onKaramja({ x: p.worldX, z: p.worldZ }); };
    const coinRefusal = barcrawlCoinRefusal(q.cnt(995), signedAtStart, resume && islandNow());
    console.log(`BARCRAWL_PLAN ${JSON.stringify({ resume, signed: [...signedAtStart], cost: barcrawlCost(signedAtStart), coins: q.cnt(995) })}`);
    if (coinRefusal) await q.fail(coinRefusal);
    let signed = signedAtStart.size;
    const signedNow = new Set<BarcrawlBar>(signedAtStart);
    const levelIs = (l: number) => () => q.lvl() === l;
    const sail = questSail(q);
    const bar = async (name: keyof typeof BAR): Promise<void> => {
        if (signedAtStart.has(name)) return;
        const b = BAR[name];
        const before = q.msgCount(SIGN);
        const door = (b as any).door as { x: number; z: number } | undefined;
        if (door) {
            if (q.lvl() !== 0) await q.travel(`to ${name}`, { x: door.x + 1, z: door.z, level: 0, tol: 4 });
            await q.walk(`to ${name} door`, [{ x: door.x + 1, z: door.z, tol: 0 }]);
            await q.openDoor(`${name} door`, door.x, door.z);
        } else if (name !== 'blurberry' && q.lvl() !== 0) {
            // A corridor walk stays on its floor. The world route can climb from Blurberry to a transport.
            await q.travel(`to ${name}`, { ...b.at, level: 0, tol: 4 });
        } else if (!q.near(b.at.x, b.at.z, 6)) await q.walk(`to ${name}`, barcrawlWalkPoints(name, q.pos()));
        // The drink is paid before the p_delays and the signature (e.g. bartender.rs2 deadman_barcrawl): a talk that
        // waits for the signature alone re-opens the bartender's menu, now without the Barcrawl option (test run t2).
        const buys = q.msgCount(BUY);
        const targetNpc = () => q.npc(b.re);
        if (!targetNpc()) await q.walk(`to ${name}`, [{ x: b.at.x, z: b.at.z, tol: 4 }]);
        await q.step(`${name} card`, async () => {
            if (q.dialogOpen()) return q.converse([/alfred grimhand/i], () => q.msgCount(SIGN) > before || q.msgCount(BUY) > buys, 10);
            const n = targetNpc();
            return n ? q.useOnNpc(CARD, n) : q.waitTicks(1);
        }, () => q.msgCount(SIGN) > before || q.msgCount(BUY) > buys || q.dialogOpen(), 12, 4);
        if (q.dialogOpen()) await q.converse([/alfred grimhand/i], () => q.msgCount(SIGN) > before || q.msgCount(BUY) > buys || !q.dialogOpen(), 12);
        await q.waitUntil(() => q.msgCount(SIGN) > before, 15);
        if (q.msgCount(SIGN) <= before) await q.fail(`${name}: no signature`);
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 6);
        const postSignDelay = barcrawlPostSignDelay(name);
        if (postSignDelay > 0) await q.waitTicks(postSignDelay);
        signed++;
        signedNow.add(name);
        q.milestone(`${signed} ${name}`);
        if (name === 'blurberry') await hudoStop(q, barcrawlCost(signedNow));
        if (name === 'rustyanchor') await sarimShopsStop(q, barcrawlCost(signedNow));
        // The ship to Ardougne still takes its fare when no teleport leaves the island.
        if (name === 'deadman') await horrorMealStop(q, barcrawlCost(signedNow) + BARCRAWL_SHIP_FARE);
    };
    // The Stronghold gate. Femi (2459,3382) asks for help with boxes while %femi_help is 0 (gnome_gate.rs2:20-22,
    // quests/quest_grandtree/scripts/femi.rs2:75-86): "Sorry, I'm a bit busy." sets it, and the next click opens.
    const gate = async (label: string, inside: boolean): Promise<void> => {
        const through = () => inside ? (q.pos()?.worldZ ?? 0) >= 3385 : (q.pos()?.worldZ ?? 9999) <= 3382;
        await q.walk(`${label} approach`, barcrawlGnomeGatePath(q.pos(), inside));
        for (let i = 0; i < 4 && !through(); i++) {
            await q.guard(label);
            const g = q.findLoc(l => l.id === GNOME_GATE.id || (/gate/i.test(l.name) && Math.abs(l.x - GNOME_GATE.x) <= 3 && Math.abs(l.z - GNOME_GATE.z) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /open/i.test(o.text))));
            if (!g) { await q.waitTicks(1); continue; }
            // A click in the last tick of the approach walk gets "I can't reach that!"; the next click from where the
            // walk stops opens the gate. The trace showed the wait run its 10 ticks first.
            const unreached0 = q.msgCount(/can't reach that/i);
            await q.opLoc(g, 1);
            await q.waitUntil(() => through() || q.dialogOpen() || q.msgCount(/can't reach that/i) > unreached0, 10);
            if (!through() && !q.dialogOpen() && q.msgCount(/can't reach that/i) > unreached0) { await q.waitTicks(1); continue; }
            if (q.dialogOpen()) await q.converse([/a bit busy/i], () => !q.dialogOpen(), 20);
            await q.waitUntil(through, 6);
        }
        if (!through()) await q.fail(label);
    };

    // The Grand Tree doors (treedoorl 1967 / treedoorr 1968 at 2464-2466,3492) move the bot 2 tiles through
    // (gnome_gate.rs2:63-77).
    const treeDoor = async (label: string, inside: boolean): Promise<void> => {
        const through = () => inside ? (q.pos()?.worldZ ?? 0) >= 3493 : (q.pos()?.worldZ ?? 9999) <= 3491;
        if (!through()) await q.walk(`${label} approach`, [{ x: 2465, z: inside ? 3490 : 3494, tol: 1 }]);
        await q.step(label, () => { const d = q.findLoc(l => (l.id === 1967 || l.id === 1968) && l.z === 3492); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, through, 8, 4);
    };
    // Route from Blurberry upstairs. Forcing the Stronghold exit would double back on upper-floor transports.
    const blurberryIn = async (): Promise<void> => {
        await gate('gnome gate in', true);
        await treeDoor('tree door in', true);
        await q.walk('to blurberry ladder', [{ x: BLUR_LADDER.x, z: BLUR_LADDER.z - 1, tol: 1 }]);
        await q.climb('blurberry ladder', () => q.findLoc(l => /ladder/i.test(l.name) && Math.max(Math.abs(l.x - BLUR_LADDER.x), Math.abs(l.z - BLUR_LADDER.z)) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, levelIs(1));
    };
    const toKaramja = () => sail('to karamja', /^(seaman lorris|seaman thresnor|captain tobias)$/i, [/^yes please/i], SARIM_SAILOR, MUSA_DECK);
    const toArdougne = () => sail('to ardougne', /^customs officer$/i, [/can i journey on this ship/i, /search away/i, /^ok\.?$/i], BRIM_CUSTOMS, ARDY_DECK);

    const goOn = resume && stoppedInTeleportOrder(signedAtStart) && barcrawlTeleportOrder(q.canCast, q.cnt(563));
    if (goOn) {
        q.milestone(`card resume ${signed} in the teleport order`);
    } else if (resume) {
        // The bars that the card does not name as signed, in BARCRAWL_RESUME_ORDER from where the account stands.
        q.milestone(`card resume ${signed}`);
        const karamja = KARAMJA_BARS.filter(b => !signedAtStart.has(b));
        for (const name of BARCRAWL_RESUME_ORDER) {
            if (signedAtStart.has(name)) continue;
            if (name === 'blurberry') {
                await blurberryIn();
                await bar('blurberry');
                continue;
            }
            if (name === 'foresters') await opts.visits?.seer?.();
            if (name === karamja[0]) await toKaramja();
            await bar(name);
            if (name === karamja.at(-1)) await toArdougne();
        }
    } else {
        // The guard: the card.
        await q.talk('guard start', /^barbarian guard$/i, [/i want to come through this gate/i, /looks can be deceiving/i], () => q.has(CARD), GUARD, 40);
        await q.converse([], () => !q.dialogOpen(), 20);
        q.milestone('card');
    }
    if (!resume && opts.tour) {
        q.milestone('order tour');
        for (const stop of SCORPION_TOUR) {
            const at = stop.teleport === undefined ? undefined : TELEPORT_AT[stop.teleport]!;
            if (at) await q.teleport(`${stop.teleport!.replace(/^magic:|_teleport$/g, '')} teleport for ${stop.bar ?? stop.visit}`, stop.teleport!, at.x, at.z);
            if (stop.visit) await opts.visits?.[stop.visit]?.();
            if (!stop.bar) continue;
            if (stop.bar === 'zambo') await toKaramja();
            // Blurberry is upstairs: the glider lands in the Grand Tree, and the router knows its ladders.
            if (stop.bar === 'blurberry') await q.travel('to blurberry', { ...BAR.blurberry.at, level: 1, tol: 4 });
            await bar(stop.bar);
            // The swamp is on the ground floor, where a bar is walked to: the spirit tree needs the world route.
            if (stop.bar === 'blurberry' && await toadLegsStop(q)) await q.travel('to flyinghorse from the swamp', { ...BAR.flyinghorse.at, level: 0, tol: 4 });
        }
    } else if (!resume || goOn) {
        const left = (name: BarcrawlBar): boolean => !signedAtStart.has(name);
        // The teleport to a bar that is signed, or that a resumed account stands nearer to, is not cast.
        const castTo = async (label: string, comp: string, name: BarcrawlBar): Promise<void> => {
            const at = TELEPORT_AT[comp]!;
            if (left(name) && (!resume || q.nearer(at, BAR[name].at))) await q.teleport(label, comp, at.x, at.z);
        };
        if (left('blurberry')) {
            await blurberryIn();
            await bar('blurberry');
        }
        const teleports = goOn || barcrawlTeleportOrder(q.canCast, q.cnt(563));
        q.milestone(teleports ? 'order teleports' : 'order walk');
        if (teleports && q.canCast('magic:falador_teleport')) {
            await castTo('falador teleport', 'magic:falador_teleport', 'risingsun');
        } else {
            if (!teleports) {
                await bar('jollyboar');
                await bar('bluemoon');
            }
            await q.teleport('falador teleport', 'magic:falador_teleport', 2965, 3378);
        }
        await bar('risingsun');
        await bar('rustyanchor');
        // On the deck of the ship to Musa Point (level 1) the gangplank is left.
        if (KARAMJA_BARS.some(left) && !(islandNow() && q.lvl() === 0)) await toKaramja();
        await bar('zambo');
        await bar('deadman');
        if (!resume || islandNow() || q.lvl() === 1 && q.near(ARDY_DECK.x, ARDY_DECK.z, 6)) await toArdougne();
        await bar('flyinghorse');
        await bar('dragoninn');
        if (teleports) {
            await castTo('varrock teleport', 'magic:varrock_teleport', 'bluemoon');
            await bar('bluemoon');
            await bar('jollyboar');
        }
        await castTo('camelot teleport', 'magic:camelot_teleport', 'foresters');
        if (left('foresters')) await opts.visits?.seer?.();
        await bar('foresters');
    }

    // The guard with all ten signatures.
    // A resumed card can finish upstairs at Blurberry.
    if (q.lvl() !== 0) await q.travel('to guard', { ...GUARD, level: 0, tol: 4 });
    await coalStop(q);
    await q.talk('guard end', /^barbarian guard$/i, [], () => q.sawText(/you can come in now/i), GUARD, 40);
    await q.converse([], () => !q.dialogOpen(), 10);
    const done = q.sawText(/you can come in now/i) && !q.has(CARD);
    q.milestone('complete');
    return { done: done && signed === 10, signed };
}

async function main(): Promise<void> {
    const q = await openQuest({ cap: Number(process.env.CAP ?? 4000), eatAt: 50, food: [379], lumbridgeOk: false, burst: true });
    try {
        const result = await runBarcrawl(q);
        await q.end(result.done, `bars=${result.signed} card=${q.has(CARD)}`);
    } catch (e) { await q.fail(String(e)); }
}

// The sweep imports this file and names it by its file name (scripts/quest-sweep.ts handOver).
if (import.meta.main || (globalThis as { QUEST_SCRIPT_ID?: string }).QUEST_SCRIPT_ID === 'quest-barcrawl') await main();
