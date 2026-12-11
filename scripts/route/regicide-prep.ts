// Strict Regicide preparation: ensures King's summons / message state, 2x unlit fire arrows,
// limestone, 8 coal (banked), and 2x rope (1 in sweep pack, 1 in bank)
// are ready at East Ardougne South Bank for sweep('regicide').
// Usage: bun scripts/route/regicide-prep.ts <account>
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import { runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    depositAllExcept,
    equipFirstOwned,
    openBankChecked,
    pickupGroundItem,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { LUNDAIL_SLASH, acquireCosmicRunes, lundailTravelLaws } from '../../packages/workers/src/quest/legends-prep';
import { openQuest } from '../generated/quest-lib';

export const REGICIDE_PREP_ITEMS = {
    coins: 995,
    summons: 3206,
    unlitArrow: 2532,
    ironArrow: 884,
    dampCloth: 1485,
    limestone: 3211,
    coal: 453,
    rope: 954,
    bronzePick: 1265,
    shortbow: 841,
    ballOfWool: 1759,
    law: 563,
    air: 556,
    water: 555,
    fire: 554,
    pestle: 233,
    spade: 952,
} as const;

/** Jatix's herblore shop in Taverley, beside the Taverley dungeon of the druid hunt. */
const JATIX = { x: 2899, z: 3427, tol: 2 } as const;
/** The Falador spade spawn (the tile quest-sweep gathers it from). */
const FALADOR_SPADE = { x: 2981, z: 3369, tol: 2 } as const;

const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const ARDY_SOUTH_BANK = { x: 2655, z: 3283, level: 0 } as const;
const PICKS = [1275, 1271, 1273, 1269, 1267, 1265] as const;
const MELEE_WEPS = [4587, 1305, 1434, 1377, 1333, 1303, 1289, 1329, 35, 2402] as const;
const FOOD_TIERS = [385, 379, 373, 365, 361, 329, 333] as const;
const DRUID_IGNORE_LOOT_IDS = [
    199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 219, // grimy herbs
    227, 231, // vial of water, snape grass
    1617, 1619, 1621, 1623, // uncut gems
    985, 987, // crystal key halves
] as const;

async function drainDialogs(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 12 && q.dialogOpen(); i++) {
        const d = q.s.sdk.getDialog?.();
        if (d?.isOpen && !d.isWaiting && d.options?.length === 1) {
            await q.s.direct({ type: 'clickDialogOption', optionIndex: d.options[0].index ?? 0, reason: 'regicide-prep drain dialog' });
        } else {
            await q.s.direct({ type: 'closeModal', reason: 'regicide-prep close dialog' });
        }
        await q.waitTicks(1);
    }
}

async function climbLadder(q: QuestPrepHandle, label: string, dir: 'down' | 'up', done: () => boolean): Promise<void> {
    const re = dir === 'down' ? /climb-down|^climb$/i : /climb-up|^climb$/i;
    for (let i = 0; i < 6 && !done(); i++) {
        await q.guard(label);
        await drainDialogs(q);
        const l = q.findLoc((o: any) => /stair|ladder|trapdoor/i.test(o.name ?? '') && (o.optionsWithIndex ?? []).some((op: any) => re.test(op.text ?? '')));
        if (l) await q.opLoc(l, q.opIndex(l, re));
        await q.waitUntil(done, 12);
    }
    if (!done()) await q.fail(`${label} failed`);
}

async function slideUpass(q: QuestPrepHandle, label: string, lx: number, lz: number): Promise<void> {
    const msgSince = (t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && /step down the other side/i.test(m.text ?? ''));
    for (let i = 0; i < 6; i++) {
        await q.guard(label);
        await drainDialogs(q);
        const t0 = q.s.tick();
        const l = q.findLoc((o: any) => o.x === lx && o.z === lz) ?? { id: 3309, x: lx, z: lz };
        await q.opLoc(l, 1);
        if (await q.waitUntil(() => msgSince(t0), 18)) {
            await q.waitTicks(2);
            return;
        }
    }
    await q.fail(`${label} failed`);
}

async function obtainKoftikArrows(
    q: QuestPrepHandle,
    wantUnlit: number,
    exitPref: 'varrock' | 'falador' | 'ardougne' = 'ardougne',
): Promise<void> {
    if (q.cnt(REGICIDE_PREP_ITEMS.unlitArrow) >= wantUnlit) return;
    await q.travel('to west ardougne doors', { x: 2559, z: 3300, tol: 1 });
    for (let i = 0; i < 5 && (q.pos()?.worldX ?? 9999) > 2556; i++) {
        const d = q.findLoc((l: any) => /door/i.test(l.name ?? '') && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300);
        if (d) await q.opLoc(d, q.opIndex(d, /open/i));
        await q.waitUntil(() => (q.pos()?.worldX ?? 9999) <= 2556, 10);
    }
    if ((q.pos()?.worldX ?? 9999) > 2556) await q.fail('failed entering west ardougne');
    await q.travel('to upass entrance', { x: 2435, z: 3313, tol: 2 });
    for (let i = 0; i < 5 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
        const cave = q.findLoc((l: any) => l.x === 2433 && l.z === 3313) ?? { id: 3213, x: 2433, z: 3313 };
        await q.opLoc(cave, 1);
        await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 12);
    }
    if ((q.pos()?.worldZ ?? 0) < 9000) await q.fail('failed entering underground pass');

    await slideUpass(q, 'upass slide 1', 2478, 9721);
    await slideUpass(q, 'upass slide 2', 2467, 9723);
    await slideUpass(q, 'upass slide 3', 2460, 9720);
    await q.walk('to koftik', [{ x: 2450, z: 9722, tol: 2 }]);

    for (let round = 0; round < 6 && q.cnt(REGICIDE_PREP_ITEMS.unlitArrow) < wantUnlit; round++) {
        if (!q.has(REGICIDE_PREP_ITEMS.ironArrow)) await q.fail('out of iron arrows at koftik');
        for (let t = 0; t < 4 && !q.has(REGICIDE_PREP_ITEMS.dampCloth); t++) {
            await q.guard('koftik cloth');
            const koftik = (q.st()?.nearbyNpcs ?? [])
                .filter((n: any) => /^koftik$/i.test(n.name ?? ''))
                .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999))[0];
            if (koftik && !q.dialogOpen()) await q.talkTo(koftik);
            for (let w = 0; w < 25 && !q.has(REGICIDE_PREP_ITEMS.dampCloth); w++) {
                const d = q.s.sdk.getDialog?.();
                if (d?.isOpen && !d.isWaiting) {
                    const opt = d.options?.[0];
                    if (opt) await q.s.direct({ type: 'clickDialogOption', optionIndex: opt.index ?? 0, reason: 'koftik dialog' });
                }
                await q.waitTicks(1);
            }
            await drainDialogs(q);
        }
        if (!q.has(REGICIDE_PREP_ITEMS.dampCloth)) await q.fail('koftik did not give damp cloth');
        for (let u = 0; u < 4 && q.has(REGICIDE_PREP_ITEMS.dampCloth); u++) {
            await q.useOnItem(REGICIDE_PREP_ITEMS.ironArrow, REGICIDE_PREP_ITEMS.dampCloth);
            await q.waitUntil(() => !q.has(REGICIDE_PREP_ITEMS.dampCloth), 6);
        }
    }
    if (q.cnt(REGICIDE_PREP_ITEMS.unlitArrow) < wantUnlit) {
        await q.fail(`failed making ${wantUnlit} unlit arrows (got ${q.cnt(REGICIDE_PREP_ITEMS.unlitArrow)})`);
    }

    // Leave Underground Pass via preferred teleport when castable, else walk back out
    const magicLvl = q.st()?.skills?.find((k: any) => k.name === 'Magic')?.level ?? 1;
    const castTele = async (spell: string, label: string) => {
        for (let k = 0; k < 3 && (q.pos()?.worldZ ?? 0) > 9000; k++) {
            await q.s.direct({ type: 'clickComponent', componentId: componentId(spell), reason: label }).catch(() => {});
            await q.waitUntil(() => (q.pos()?.worldZ ?? 0) < 9000, 10);
        }
    };
    if (exitPref === 'varrock' && magicLvl >= 25 && q.cnt(REGICIDE_PREP_ITEMS.law) >= 1 && q.cnt(REGICIDE_PREP_ITEMS.air) >= 3 && q.cnt(REGICIDE_PREP_ITEMS.fire) >= 1) {
        await castTele('magic:varrock_teleport', 'regicide-prep varrock exit');
    }
    if ((q.pos()?.worldZ ?? 0) > 9000 && exitPref !== 'ardougne' && magicLvl >= 37 && q.cnt(REGICIDE_PREP_ITEMS.law) >= 1 && q.cnt(REGICIDE_PREP_ITEMS.air) >= 3 && q.cnt(REGICIDE_PREP_ITEMS.water) >= 1) {
        await castTele('magic:falador_teleport', 'regicide-prep fally exit');
    }
    if ((q.pos()?.worldZ ?? 0) > 9000 && magicLvl >= 51 && q.cnt(REGICIDE_PREP_ITEMS.law) >= 2 && q.cnt(REGICIDE_PREP_ITEMS.water) >= 2) {
        await castTele('magic:ardougne_teleport', 'regicide-prep ardy exit');
    }
    if ((q.pos()?.worldZ ?? 0) > 9000 && magicLvl >= 37 && q.cnt(REGICIDE_PREP_ITEMS.law) >= 1 && q.cnt(REGICIDE_PREP_ITEMS.air) >= 3 && q.cnt(REGICIDE_PREP_ITEMS.water) >= 1) {
        await castTele('magic:falador_teleport', 'regicide-prep fally exit');
    }
    if ((q.pos()?.worldZ ?? 0) > 9000 && magicLvl >= 25 && q.cnt(REGICIDE_PREP_ITEMS.law) >= 1 && q.cnt(REGICIDE_PREP_ITEMS.air) >= 3 && q.cnt(REGICIDE_PREP_ITEMS.fire) >= 1) {
        await castTele('magic:varrock_teleport', 'regicide-prep varrock exit');
    }
    if ((q.pos()?.worldZ ?? 0) > 9000) {
        await slideUpass(q, 'upass return slide 3', 2460, 9720);
        await slideUpass(q, 'upass return slide 2', 2467, 9723);
        await slideUpass(q, 'upass return slide 1', 2478, 9721);
        await q.walk('to upass cave exit', [{ x: 2492, z: 9716, tol: 2 }]);
        for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) > 9000; i++) {
            const exit = (q.st()?.nearbyLocs ?? [])
                .filter((l: any) => (/exit|cave/i.test(l.name ?? '') || (l.optionsWithIndex ?? []).some((o: any) => /^leave$/i.test(o.text ?? ''))) && l.x >= 2485)
                .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999))[0];
            if (exit) await q.opLoc(exit, q.opIndex(exit, /^leave$/i));
            await q.waitUntil(() => (q.pos()?.worldZ ?? 0) < 9000, 10);
        }
        if ((q.pos()?.worldZ ?? 0) > 9000) await q.fail('failed exiting underground pass cave');
    }
}

// The law runes short come from Lundail first when the bank holds a slash item for the webs and the coins: one trip
// through the Ardougne lever (about 220 ticks from the Ardougne bank) against about 1,650 ticks of Taverley druid kills
// for 5 laws. A Lundail shelf at 0 sells nothing, and the druids make up the rest. The buy also replaces the laws that
// the Ardougne Teleport to the lever spends (legends-prep.ts lundailTravelLaws), so the coins cover those too.
export function lundailLawTrip(bank: Readonly<Record<number, number>>, want: number): number {
    const short = want - (bank[REGICIDE_PREP_ITEMS.law] ?? 0);
    if (short <= 0 || !LUNDAIL_SLASH.some((id) => (bank[id] ?? 0) > 0)) return 0;
    // A law rune's value is 40; a shop sells at up to about twice its value, and the trip keeps a margin.
    return (bank[REGICIDE_PREP_ITEMS.coins] ?? 0) >= (short + lundailTravelLaws(bank)) * 100 ? short : 0;
}

async function ensureBankLaws(
    q: QuestPrepHandle,
    initialBank: Record<number, number>,
    want: number,
    returnBank: { readonly x: number; readonly z: number; readonly level: number },
): Promise<Record<number, number>> {
    let bank = initialBank;
    if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) >= want) return bank;
    const lundail = lundailLawTrip(bank, want);
    if (lundail > 0) {
        await acquireCosmicRunes(q, bank, 0, lundail);
        bank = await openBankChecked(q, 'post lundail law bank', returnBank);
        await unequipAll(q);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        console.log(`REGICIDE_PREP_LUNDAIL ${JSON.stringify({ want, short: lundail, laws: bank[REGICIDE_PREP_ITEMS.law] ?? 0 })}`);
        if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) >= want) return bank;
    }
    const wep = MELEE_WEPS.find((id) => (bank[id] ?? 0) > 0);
    for (let round = 0; round < 5 && (bank[REGICIDE_PREP_ITEMS.law] ?? 0) < want; round++) {
        const startLaws = bank[REGICIDE_PREP_ITEMS.law] ?? 0;
        if (wep && (bank[wep] ?? 0) > 0) {
            await withdrawIdsChecked(q, [{ id: wep, amount: 1 }]);
            await closeBankChecked(q);
            await equipFirstOwned(q, MELEE_WEPS);
        } else {
            await closeBankChecked(q);
        }
        await runGenericCombatSession(q.s as any, {
            target: 'taverley_druid',
            cap: 2500,
            maximum: 180,
            includeGlobalLoot: false,
            ignoreLootIds: DRUID_IGNORE_LOOT_IDS,
            stop: () => startLaws + q.cnt(REGICIDE_PREP_ITEMS.law) >= want,
            env: { BANK_PACK: '1' },
        });
        bank = await openBankChecked(q, 'post druid law check', returnBank);
        await unequipAll(q);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) < want) {
        await q.fail(`failed gathering ${want} law runes (got ${bank[REGICIDE_PREP_ITEMS.law] ?? 0})`);
    }
    return bank;
}

async function mineLimestone(q: QuestPrepHandle): Promise<void> {
    await q.travel('to limestone rocks', { x: 3369, z: 3499, tol: 3 });
    for (let i = 0; i < 40 && !q.has(REGICIDE_PREP_ITEMS.limestone); i++) {
        await q.guard('mine limestone');
        await drainDialogs(q);
        const rocks = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => (l.id === 4027 || l.id === 4028 || l.id === 4029) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text ?? '')))
            .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999));
        const rock = rocks[i % Math.max(1, rocks.length)];
        if (rock) {
            await q.opLoc(rock, q.opIndex(rock, /mine/i));
            await q.waitUntil(() => q.has(REGICIDE_PREP_ITEMS.limestone) || q.dialogOpen(), 12);
        } else {
            await q.waitTicks(2);
        }
    }
    if (!q.has(REGICIDE_PREP_ITEMS.limestone)) await q.fail('failed to mine limestone');
}

async function mineCoal(q: QuestPrepHandle, needCoal: number): Promise<void> {
    await q.travel('to dwarven mine ladder', { x: 3019, z: 3451, tol: 1 });
    await climbLadder(q, 'dwarven mine down', 'down', () => (q.pos()?.worldZ ?? 0) > 9000);
    await q.walk('to dwarven coal', [{ x: 3038, z: 9801, tol: 3 }]);
    let miss = 0;
    for (let i = 0; i < 150 && q.cnt(REGICIDE_PREP_ITEMS.coal) < needCoal; i++) {
        await q.guard('mine coal');
        await drainDialogs(q);
        const before = q.cnt(REGICIDE_PREP_ITEMS.coal);
        const rocks = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => [2096, 2097, 4985, 4986].includes(l.id) && l.x >= 3025 && l.x <= 3055 && l.z >= 9755 && l.z <= 9815 && l.reachable !== false && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text ?? '')))
            .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999));
        const rock = rocks[miss % Math.max(1, Math.min(4, rocks.length))];
        if (rock) {
            await q.opLoc(rock, q.opIndex(rock, /mine/i));
            const got = await q.waitUntil(() => q.cnt(REGICIDE_PREP_ITEMS.coal) > before || q.dialogOpen(), 14);
            if (got && q.cnt(REGICIDE_PREP_ITEMS.coal) > before) miss = 0;
            else miss++;
        } else {
            await q.waitTicks(2);
        }
    }
    if (q.cnt(REGICIDE_PREP_ITEMS.coal) < needCoal) await q.fail(`failed to mine ${needCoal} coal`);
    await q.walk('to dwarven mine exit ladder', [{ x: 3019, z: 9850, tol: 2 }]);
    await climbLadder(q, 'dwarven mine up', 'up', () => (q.pos()?.worldZ ?? 9999) < 9000);
}

function buildTravelRuneRequests(bank: Record<number, number>, maxExtraLaws: number): Array<{ id: number; amount: number }> {
    const spareLaws = Math.max(0, (bank[REGICIDE_PREP_ITEMS.law] ?? 0) - 5);
    const takeLaws = Math.min(spareLaws, maxExtraLaws);
    if (takeLaws <= 0) return [];
    return [
        { id: REGICIDE_PREP_ITEMS.law, amount: takeLaws },
        ...((bank[REGICIDE_PREP_ITEMS.air] ?? 0) > 0 ? [{ id: REGICIDE_PREP_ITEMS.air, amount: Math.min(bank[REGICIDE_PREP_ITEMS.air] ?? 0, 60) }] : []),
        ...((bank[REGICIDE_PREP_ITEMS.water] ?? 0) > 0 ? [{ id: REGICIDE_PREP_ITEMS.water, amount: Math.min(bank[REGICIDE_PREP_ITEMS.water] ?? 0, 20) }] : []),
        ...((bank[REGICIDE_PREP_ITEMS.fire] ?? 0) > 0 ? [{ id: REGICIDE_PREP_ITEMS.fire, amount: Math.min(bank[REGICIDE_PREP_ITEMS.fire] ?? 0, 20) }] : []),
    ];
}

function appendFoodRequests(requests: Array<{ id: number; amount: number }>, bank: Record<number, number>, want: number): void {
    let foodNeed = want;
    for (const fid of FOOD_TIERS) {
        if (foodNeed <= 0) break;
        const avail = bank[fid] ?? 0;
        if (avail > 0) {
            const take = Math.min(avail, foodNeed);
            requests.push({ id: fid, amount: take });
            foodNeed -= take;
        }
    }
}

export interface RegicidePrepPlan {
    needSummons: boolean;
    needUnlit: number;
    needLimestone: boolean;
    needCoal: number;
    needRopes: number;
    needShortbow: boolean;
    needWool: number;
    needDruidLaws: boolean;
    /** The quest grinds sulphur and quicklime with it; quest-sweep buys it at Jatix when the bank has none. */
    needPestle: boolean;
    /** The quest digs the Underground Pass mud with it; quest-sweep takes it from the Falador spawn. */
    needSpade: boolean;
}

export function buildRegicidePrepPlan(bank: Record<number, number>, varp328: number): RegicidePrepPlan {
    const needSummons = (bank[REGICIDE_PREP_ITEMS.summons] ?? 0) === 0 && varp328 < 1;
    // The quest makes its fire arrows from Koftik's cloth on its own pass visits (quest-regicide.ts pass), so the prep
    // makes no trip for them.
    const needUnlit = 0;
    const needLimestone = (bank[REGICIDE_PREP_ITEMS.limestone] ?? 0) === 0;
    const needCoal = Math.max(0, 8 - (bank[REGICIDE_PREP_ITEMS.coal] ?? 0));
    const needRopes = Math.max(0, 2 - (bank[REGICIDE_PREP_ITEMS.rope] ?? 0));
    const needShortbow = (bank[REGICIDE_PREP_ITEMS.shortbow] ?? 0) === 0;
    const needWool = Math.max(0, 4 - (bank[REGICIDE_PREP_ITEMS.ballOfWool] ?? 0));
    const needDruidLaws = (bank[REGICIDE_PREP_ITEMS.law] ?? 0) < 5;
    const needPestle = (bank[REGICIDE_PREP_ITEMS.pestle] ?? 0) === 0;
    const needSpade = (bank[REGICIDE_PREP_ITEMS.spade] ?? 0) === 0;
    return { needSummons, needUnlit, needLimestone, needCoal, needRopes, needShortbow, needWool, needDruidLaws, needPestle, needSpade };
}

export async function ensureRegicidePrep(q: QuestPrepHandle): Promise<void> {
    let bank = await openBankChecked(q, 'regicide-prep initial bank', ARDY_SOUTH_BANK);
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    const varp328 = q.st()?.varps?.[328] ?? 0;
    const { needSummons, needUnlit, needLimestone, needCoal, needRopes, needShortbow, needWool, needDruidLaws, needPestle, needSpade } = buildRegicidePrepPlan(bank, varp328);

    if (!needSummons && needUnlit === 0 && !needLimestone && needCoal === 0 && needRopes === 0 && !needShortbow && needWool === 0 && !needDruidLaws) {
        await closeBankChecked(q);
        q.milestone('regicide-prep already satisfied');
        return;
    }

    const pickId = PICKS.find((id) => (bank[id] ?? 0) > 0);
    const haveArrows = needUnlit === 0 || (bank[REGICIDE_PREP_ITEMS.ironArrow] ?? 0) >= needUnlit;
    const ardyFirst = !needDruidLaws || (haveArrows && (needRopes > 0 || needWool > 0 || needUnlit > 0));

    if (ardyFirst) {
        const requests: Array<{ id: number; amount: number }> = [
            { id: REGICIDE_PREP_ITEMS.coins, amount: Math.min(bank[REGICIDE_PREP_ITEMS.coins] ?? 0, 3000) },
            ...(pickId && !needDruidLaws && (needLimestone || needCoal > 0) ? [{ id: pickId, amount: 1 }] : []),
            ...(needUnlit > 0 && (bank[REGICIDE_PREP_ITEMS.ironArrow] ?? 0) > 0
                ? [{ id: REGICIDE_PREP_ITEMS.ironArrow, amount: Math.min(bank[REGICIDE_PREP_ITEMS.ironArrow] ?? 0, needUnlit) }]
                : []),
            ...(!needDruidLaws ? buildTravelRuneRequests(bank, 6) : []),
        ];
        appendFoodRequests(requests, bank, 4);
        await withdrawIdsChecked(q, requests);
        await closeBankChecked(q);

        if (needRopes > 0) {
            await q.travel('to aemad ropes', { x: 2613, z: 3294, tol: 2 });
            await buyFromNpcShop(q, /^aemad$/i, [{ id: REGICIDE_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.rope) + needRopes }]);
        }
        if (needWool > 0) {
            await q.travel('to kortan wool', { x: 2615, z: 3292, tol: 2 });
            await buyFromNpcShop(q, /^kortan$/i, [{ id: REGICIDE_PREP_ITEMS.ballOfWool, pattern: /^ball of wool$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.ballOfWool) + needWool }]);
        }
        if (needUnlit > 0 && haveArrows) {
            const exitPref = needDruidLaws ? 'ardougne' : needCoal > 0 ? 'falador' : (needLimestone || needShortbow) ? 'varrock' : 'ardougne';
            await obtainKoftikArrows(q, needUnlit, exitPref);
        }
    } else {
        await closeBankChecked(q);
    }

    if (needDruidLaws) {
        bank = await openBankChecked(q, 'regicide-prep falador bank', FALADOR_WEST_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        // Reserve 5 laws in bank for quest-regicide (1 Falador + 2x Ardougne).
        bank = await ensureBankLaws(q, bank, 5, FALADOR_WEST_BANK);

        const falPickId = PICKS.find((id) => (bank[id] ?? 0) > 0);
        const remUnlit = Math.max(0, 2 - (bank[REGICIDE_PREP_ITEMS.unlitArrow] ?? 0) - q.cnt(REGICIDE_PREP_ITEMS.unlitArrow));
        const remShortbow = (bank[REGICIDE_PREP_ITEMS.shortbow] ?? 0) === 0 && !q.has(REGICIDE_PREP_ITEMS.shortbow);
        const requests: Array<{ id: number; amount: number }> = [
            { id: REGICIDE_PREP_ITEMS.coins, amount: Math.min(bank[REGICIDE_PREP_ITEMS.coins] ?? 0, 3000) },
            ...(falPickId && (needLimestone || needCoal > 0) ? [{ id: falPickId, amount: 1 }] : []),
            ...(remUnlit > 0 && (bank[REGICIDE_PREP_ITEMS.ironArrow] ?? 0) > 0
                ? [{ id: REGICIDE_PREP_ITEMS.ironArrow, amount: Math.min(bank[REGICIDE_PREP_ITEMS.ironArrow] ?? 0, remUnlit) }]
                : []),
            ...buildTravelRuneRequests(bank, 4),
        ];
        appendFoodRequests(requests, bank, 4);
        await withdrawIdsChecked(q, requests);
        await closeBankChecked(q);

        // The quest's own pestle and spade come from Taverley and Falador; take them while this branch is here, so the
        // quest sweep does not walk back from Ardougne for them.
        if (needPestle && q.cnt(REGICIDE_PREP_ITEMS.coins) > 0) {
            await q.travel('to jatix pestle', JATIX);
            await buyFromNpcShop(q, /^jatix$/i, [{ id: REGICIDE_PREP_ITEMS.pestle, pattern: /^pestle and mortar$/i, wantTotal: 1 }]);
        }
        if (needSpade) await pickupGroundItem(q, 'falador spade', REGICIDE_PREP_ITEMS.spade, FALADOR_SPADE, 1, 60);

        if ((needLimestone || needCoal > 0) && !PICKS.some((id) => q.has(id))) {
            await q.travel('to bob pickaxe', { x: 3230, z: 3203, tol: 2 });
            await buyFromNpcShop(q, /^bob$/i, [{ id: REGICIDE_PREP_ITEMS.bronzePick, pattern: /^bronze pickaxe$/i, wantTotal: 1 }]);
        }
        // Adjacent Dwarven Mine coal first, then Varrock Lowe (arrows + shortbow), then Limestone, then Spirit Tree home.
        if (needCoal > 0) await mineCoal(q, needCoal);
        const needLoweArrows = remUnlit > 0 && q.cnt(REGICIDE_PREP_ITEMS.ironArrow) < remUnlit;
        if (needLoweArrows || remShortbow) {
            await q.travel('to lowe supplies', { x: 3232, z: 3424, tol: 2 });
            await buyFromNpcShop(q, /^lowe$/i, [
                ...(needLoweArrows ? [{ id: REGICIDE_PREP_ITEMS.ironArrow, pattern: /^iron arrow$/i, wantTotal: remUnlit }] : []),
                ...(remShortbow ? [{ id: REGICIDE_PREP_ITEMS.shortbow, pattern: /^shortbow$/i, wantTotal: 1 }] : []),
            ]);
        }
        if (needLimestone) await mineLimestone(q);
    } else {
        if ((needLimestone || needCoal > 0) && !PICKS.some((id) => q.has(id))) {
            await q.travel('to bob pickaxe', { x: 3230, z: 3203, tol: 2 });
            await buyFromNpcShop(q, /^bob$/i, [{ id: REGICIDE_PREP_ITEMS.bronzePick, pattern: /^bronze pickaxe$/i, wantTotal: 1 }]);
        }
        if (needCoal > 0) await mineCoal(q, needCoal);
        const needLoweArrows = needUnlit > 0 && !haveArrows && q.cnt(REGICIDE_PREP_ITEMS.ironArrow) < needUnlit;
        const needLoweBow = needShortbow && !q.has(REGICIDE_PREP_ITEMS.shortbow);
        if (needLoweArrows || needLoweBow) {
            await q.travel('to lowe supplies', { x: 3232, z: 3424, tol: 2 });
            await buyFromNpcShop(q, /^lowe$/i, [
                ...(needLoweArrows ? [{ id: REGICIDE_PREP_ITEMS.ironArrow, pattern: /^iron arrow$/i, wantTotal: needUnlit }] : []),
                ...(needLoweBow ? [{ id: REGICIDE_PREP_ITEMS.shortbow, pattern: /^shortbow$/i, wantTotal: 1 }] : []),
            ]);
        }
        if (needLimestone) await mineLimestone(q);
    }

    // Bank heavy prep items at East Ardougne South Bank before Koftik / messenger wait
    await openBankChecked(q, 'ardy south mid prep bank', ARDY_SOUTH_BANK);
    await depositAllExcept(q, new Set([
        REGICIDE_PREP_ITEMS.coins,
        REGICIDE_PREP_ITEMS.summons,
        REGICIDE_PREP_ITEMS.ironArrow,
        REGICIDE_PREP_ITEMS.unlitArrow,
        REGICIDE_PREP_ITEMS.law,
        REGICIDE_PREP_ITEMS.air,
        REGICIDE_PREP_ITEMS.water,
        REGICIDE_PREP_ITEMS.fire,
        ...FOOD_TIERS,
    ]));
    bank = bankCounts(q.s);
    await closeBankChecked(q);

    const stillNeedRopes = Math.max(0, 2 - (bank[REGICIDE_PREP_ITEMS.rope] ?? 0) - q.cnt(REGICIDE_PREP_ITEMS.rope));
    if (stillNeedRopes > 0) {
        await q.travel('to aemad ropes', { x: 2613, z: 3294, tol: 2 });
        await buyFromNpcShop(q, /^aemad$/i, [{ id: REGICIDE_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.rope) + stillNeedRopes }]);
    }
    const stillNeedWool = Math.max(0, 4 - (bank[REGICIDE_PREP_ITEMS.ballOfWool] ?? 0) - q.cnt(REGICIDE_PREP_ITEMS.ballOfWool));
    if (stillNeedWool > 0) {
        await q.travel('to kortan wool', { x: 2615, z: 3292, tol: 2 });
        await buyFromNpcShop(q, /^kortan$/i, [{ id: REGICIDE_PREP_ITEMS.ballOfWool, pattern: /^ball of wool$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.ballOfWool) + stillNeedWool }]);
    }
    const stillNeedUnlit = Math.max(0, 2 - (bank[REGICIDE_PREP_ITEMS.unlitArrow] ?? 0) - q.cnt(REGICIDE_PREP_ITEMS.unlitArrow));
    if (stillNeedUnlit > 0) {
        await obtainKoftikArrows(q, stillNeedUnlit, 'ardougne');
    }

    // Wait outdoors for King's messenger if Regicide not yet started (varp 328 === 0)
    await openBankChecked(q, 'pre-summons bank check', ARDY_SOUTH_BANK);
    const midBank = bankCounts(q.s);
    const haveSummons = q.has(REGICIDE_PREP_ITEMS.summons) || (midBank[REGICIDE_PREP_ITEMS.summons] ?? 0) > 0 || (q.st()?.varps?.[328] ?? 0) >= 1;
    await closeBankChecked(q);

    if (!haveSummons) {
        await q.travel('outside ardy bank for messenger', { x: 2653, z: 3288, tol: 2 });
        for (let t = 0; t < 1300; t++) {
            if (q.has(REGICIDE_PREP_ITEMS.summons) || (q.st()?.varps?.[328] ?? 0) >= 1) break;
            if (q.dialogOpen()) {
                await drainDialogs(q);
            } else if (t % 20 === 19) {
                const msg = (q.st()?.nearbyNpcs ?? []).find((n: any) => /messenger/i.test(n.name ?? ''));
                if (msg) await q.talkTo(msg);
            }
            await q.waitTicks(1);
        }
        await drainDialogs(q);
    }

    // Final stage + verify all required Regicide prep items are in East Ardougne South Bank
    bank = await openBankChecked(q, 'regicide-prep final bank', ARDY_SOUTH_BANK);
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);
    if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) < 5) {
        bank = await ensureBankLaws(q, bank, 5, ARDY_SOUTH_BANK);
    }
    await closeBankChecked(q);

    const finalVarp328 = q.st()?.varps?.[328] ?? 0;
    if (finalVarp328 < 1 && (bank[REGICIDE_PREP_ITEMS.summons] ?? 0) < 1) {
        await q.fail(`regicide-prep missing summons (varp328=${finalVarp328}, summons=${bank[REGICIDE_PREP_ITEMS.summons] ?? 0})`);
    }
    for (const [id, want] of [
        [REGICIDE_PREP_ITEMS.unlitArrow, 2],
        [REGICIDE_PREP_ITEMS.limestone, 1],
        [REGICIDE_PREP_ITEMS.coal, 8],
        [REGICIDE_PREP_ITEMS.rope, 2],
        [REGICIDE_PREP_ITEMS.shortbow, 1],
        [REGICIDE_PREP_ITEMS.ballOfWool, 4],
        [REGICIDE_PREP_ITEMS.law, 5],
    ] as const) {
        if ((bank[id] ?? 0) < want) {
            await q.fail(`regicide-prep short on item ${id}: bank=${bank[id] ?? 0} < ${want}`);
        }
    }
    q.milestone('regicide-prep complete');
}

export async function runRegicidePrep(account?: string, existingSession?: Session): Promise<void> {
    const q = await openQuest({
        cap: Number(process.env.CAP ?? 20000),
        eatAt: 50,
        food: [...FOOD_TIERS],
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        const handle: QuestPrepHandle = {
            ...q,
            near: (x, z, tol = 2) => q.near(x, z, tol),
            opLoc: (loc, op = 1) => q.opLoc(loc, op),
            waitTicks: (ticks = 1) => q.waitTicks(ticks),
            waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
        };
        await ensureRegicidePrep(handle);
        if (existingSession) return;
        await q.end(true, 'regicide-prep');
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/regicide-prep.ts <account>');
        process.exit(2);
    }
    await runRegicidePrep(account);
}
