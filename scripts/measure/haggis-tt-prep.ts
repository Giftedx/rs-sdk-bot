// Lockstep benchmark worker for Haggis Tourist Trap prep steps:
// 1) fletch-10: headless + bronze arrowtips -> Fletching 1 -> 10 (980 XP)
// 2) magic-wind-1-7: Wind Strike on Lumbridge chickens -> Magic 1 -> 7
// 3) magic-enchant-7-43: 12 Sapphire + 16 Emerald ring enchants at bank -> Magic 7 -> 43
// 4) smith-20: 12 bronze + 4 iron superheat casts at bank -> Smithing 1 -> 20 (+ Magic 43 -> 53)
// 5) cook-35 and magic-anvil: the two bank jobs between Superheat and Vampire Slayer.
import { finish, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import { selectMagicTarget } from '../../packages/core/src/magic-data';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/planner/src/curve';
import { equipBatchFastOrBot } from '../../packages/workers/src/combat/tick-combat';
import { bankItems, bankOpen, clearDialogs, countId, inv, level, meter, openBank, send, tick, withdrawN, xp } from '../../packages/practice/src/floor-lib';
import { OBJ_UNFINISHED_FRUIT_BLAST, OBJ_LEMON_SLICES } from '../cooking-specialist';
import { GLORY_IDS } from '../fast-skills-lib';
import { rubTeleport, walkWaypointsSafe } from '../gathering-specialist-lib';

const HEADLESS_ARROW = 53;
const BRONZE_ARROWTIPS = 39;
const SAPPHIRE_RING = 1637;
const EMERALD_RING = 1639;
const COPPER_ORE = 436;
const TIN_ORE = 438;
const IRON_ORE = 440;

const MODES = ['fletch-10', 'magic-wind-1-7', 'magic-enchant-7-43', 'smith-20', 'cook-35', 'magic-anvil', 'bank-7-75', 'bank-1-75'];

async function runCook35(s: Session, next = () => runEnchant(s, 75)): Promise<string> {
    const start = s.tick();
    const xp0 = xp(s, 'Cooking');
    for (let t = 0; t < 8 && level(s, 'Cooking') < 35; t++) {
        const bases = inv(s).filter(i => i.id === OBJ_UNFINISHED_FRUIT_BLAST);
        const slices = inv(s).filter(i => i.id === OBJ_LEMON_SLICES);
        const close = s.sdk.getState()?.dialog?.isOpen;
        if (close) await s.direct({ type: 'closeModal', reason: 'SDK' });
        const n = Math.min(close ? 4 : 5, bases.length, slices.length);
        if (n === 0) break;
        await Promise.all(bases.slice(0, n).map((b, i) => s.direct({
            type: 'useItemOnItem', sourceSlot: slices[i]!.slot, targetSlot: b.slot, reason: 'SDK',
        })));
        await tick(s);
    }
    const lvl = level(s, 'Cooking'), gain = xp(s, 'Cooking') - xp0;
    const grapes = inv(s).find(i => i.id === 1987), jug = inv(s).find(i => i.id === 1937);
    if (lvl < 35 || !grapes || !jug || countId(s, 1995)) throw Error(`cook-35 before wine level=${lvl} xp=${gain}`);
    if (s.sdk.getState()?.dialog?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
    await s.direct({ type: 'useItemOnItem', sourceSlot: grapes.slot, targetSlot: jug.slot, reason: 'SDK' });
    if (!await waitUntil(s, () => countId(s, 1995) === 1, { timeoutTicks: 4 })) throw Error('wine trigger not observed');
    const ticks = s.tick() - start;
    // The bank and level pages can hold the fermentation timer. Observe the finish during the next job.
    let timer: number | undefined;
    const stop = s.onTick(() => {
        if (timer === undefined && level(s, 'Cooking') >= 99) timer = s.tick() - start - ticks;
    });
    const enchant = await next().finally(stop);
    const finalLevel = level(s, 'Cooking');
    const detail = `mode=cook-35 ticks=${ticks} xp=${gain} level=${lvl} wine=1 finalLevel=${finalLevel} timer=${timer} totalXp=${xp(s, 'Cooking')} ${enchant}`;
    if (finalLevel < 99 || timer === undefined) throw Error(detail);
    return detail;
}

async function runFletch10(s: Session): Promise<string> {
    const t0 = s.tick();
    const xp0 = xp(s, 'Fletching');
    const targetXp = xpForLevel(10);
    for (let t = 0; t < 20 && (level(s, 'Fletching') < 10 || xp(s, 'Fletching') < targetXp); t++) {
        const cur = inv(s);
        const h = cur.find(i => i.id === HEADLESS_ARROW);
        const a = cur.find(i => i.id === BRONZE_ARROWTIPS);
        if (!h || !a) break;
        const sends: Promise<unknown>[] = [];
        for (let k = 0; k < 3; k++) {
            sends.push(s.direct({ type: 'useItemOnItem', sourceSlot: h.slot, targetSlot: a.slot, reason: 'SDK' }));
        }
        await Promise.all(sends);
        await tick(s, 1);
    }
    const ticks = s.tick() - t0;
    const gained = xp(s, 'Fletching') - xp0;
    const lvl = level(s, 'Fletching');
    if (lvl < 10 || gained < targetXp) {
        throw Error(`fletch-10 incomplete: level=${lvl} xp=${gained} ticks=${ticks}`);
    }
    return `mode=fletch-10 ticks=${ticks} level=${lvl} xp=${gained} xpPerTick=${(gained / Math.max(1, ticks)).toFixed(1)}`;
}

export function windTarget(npcs: Parameters<typeof selectMagicTarget>[0], own: number, avoid: ReadonlySet<number>) {
    const mine = (n: typeof npcs[number]) => n.targetIndex === 32768 + own;
    return npcs.filter(n => /^(chicken|rat|giant rat)$/i.test(n.name) && selectMagicTarget([n], n.id, avoid, own))
        .sort((a, b) => Number(mine(b)) - Number(mine(a)) || a.distance - b.distance)[0];
}

async function runWind1To7(s: Session): Promise<string> {
    const t0 = s.tick();
    const xp0 = xp(s, 'Magic');
    const targetXp = xpForLevel(7);
    const windStrike = componentId('magic:wind_strike');
    const minds = countId(s, 558);
    let requests = 0;
    let prevXp = xp0;
    let lastCastTick = -99;
    const own = (s.client as { selfSlot?: number })?.selfSlot ?? NaN;
    const retry = new Map<number, number>();
    let lastRequest = -99;
    while (s.tick() - t0 < 150 && (level(s, 'Magic') < 7 || xp(s, 'Magic') < targetXp)) {
        const nowXp = xp(s, 'Magic');
        if (nowXp > prevXp) {
            prevXp = nowXp;
            lastCastTick = s.tick() - 1;
            retry.clear();
        }
        if (s.sdk.getState()?.dialog?.isOpen) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await tick(s, 1);
            continue;
        }
        for (const [index, until] of retry) if (until <= s.tick()) retry.delete(index);
        const npc = windTarget(s.sdk.getNearbyNpcs() ?? [], own, new Set(retry.keys()));
        if (npc && s.tick() - lastCastTick >= 5 && s.tick() - lastRequest >= 3) {
            lastRequest = s.tick();
            retry.set(npc.index, lastRequest + 8);
            await s.direct({ type: 'spellOnNpc', npcIndex: npc.index, spellComponent: windStrike, reason: 'SDK' });
            requests++;
        }
        await tick(s, 1);
    }
    const ticks = s.tick() - t0;
    const gained = xp(s, 'Magic') - xp0;
    const casts = minds - countId(s, 558);
    const lvl = level(s, 'Magic');
    if (lvl < 7 || gained < targetXp || casts < 1 || casts > requests) {
        throw Error(`magic-wind-1-7 incomplete: level=${lvl} xp=${gained} casts=${casts} requests=${requests} ticks=${ticks}`);
    }
    return `mode=magic-wind-1-7 ticks=${ticks} casts=${casts} level=${lvl} xp=${gained} xpPerTick=${(gained / Math.max(1, ticks)).toFixed(1)} requests=${requests}`;
}

async function withdrawExactBatch(s: Session, want: ReadonlyArray<readonly [number, number]>): Promise<void> {
    const m = meter(s, 'Bank');
    await clearDialogs(s, m, 'close');
    if (await openBank(s, m) < 0) throw Error('failed to open bank booth');
    const seen = new Set<number>();
    for (const it of inv(s)) {
        if ([564, 555, 561, 557].includes(it.id) || seen.has(it.id)) continue;
        seen.add(it.id);
        await send(s, m, { type: 'bankDeposit', slot: it.slot, amount: -1 });
    }
    for (const [id, count] of want) {
        let b = bankItems(s).find(x => x.id === id);
        for (let r = 0; r < 3 && (!b || b.count < count); r++) {
            await tick(s, 1);
            b = bankItems(s).find(x => x.id === id);
        }
        if (!b || b.count < count) throw Error(`bank missing item ${id} (need ${count}, have ${b?.count ?? 0})`);
        // Cosmic and earth runes each keep one slot through the last enchant. Leave any surplus in that stack.
        if (b.count === count || id === 564 || id === 557) await send(s, m, { type: 'bankWithdraw', slot: b.slot, amount: -1 });
        else await withdrawN(s, m, b.slot, count);
    }
    await send(s, m, { type: 'closeModal' });
    if (!await waitUntil(s, () => !bankOpen(s) && want.every(([id, count]) => countId(s, id) >= count), { timeoutTicks: 20 })) {
        throw Error(`bank withdrawal incomplete: ${JSON.stringify(want.map(([id, count]) => [id, count, countId(s, id)]))}`);
    }
}

/** Loads of 26 rings: rubies to level 57, the diamonds, then the other rubies. */
/** The staff, the nature runes and the cosmic runes stay in the pack. */
const RING_SLOTS = 25;
export function ringLoads({ ruby, diamond }: { ruby: number; diamond: number }): (readonly [number, number])[][] {
    const loads: (readonly [number, number])[][] = [];
    const first = Math.min(12, ruby);
    let rest = ruby - first, left = diamond;
    for (let head = first; head + left + rest > 0; head = 0) {
        const load: (readonly [number, number])[] = head ? [[1641, head]] : [];
        const d = Math.min(RING_SLOTS - head, left), r = left - d ? 0 : Math.min(RING_SLOTS - head - d, rest);
        if (d) load.push([1643, d]);
        if (r) load.push([1641, r]);
        left -= d; rest -= r;
        loads.push(load);
    }
    return loads;
}

async function runEnchant(s: Session, target: 43 | 75, nextKit: readonly (readonly [number, number])[] = [], stock?: { ruby: number; diamond: number }): Promise<string> {
    const t0 = s.tick();
    const xp0 = xp(s, 'Magic');
    const targetXp = xpForLevel(target);
    const mode = target === 43 ? 'magic-enchant-7-43' : 'magic-anvil';
    const lower = target === 43 ? SAPPHIRE_RING : 1641;
    const upper = target === 43 ? EMERALD_RING : 1643;
    const unlock = target === 43 ? 27 : 57;
    const lvl1 = componentId(target === 43 ? 'magic:enchant_lvl1' : 'magic:enchant_lvl3');
    const lvl2 = componentId(target === 43 ? 'magic:enchant_lvl2' : 'magic:enchant_lvl4');
    let casts = 0;

    // 2 rune stacks occupy 2 slots -> 26 rings fit in trip 1 (12 Sapphire + 14 Emerald), remaining 2 Emerald in trip 2.
    const batches: ReadonlyArray<readonly (readonly [number, number])[]> = target === 43 ? [
        [[SAPPHIRE_RING, 12], [EMERALD_RING, 14]],
        [[EMERALD_RING, 2], ...nextKit],
    ] : stock ? ringLoads(stock) : [
        // From the level 53 floor after smith-20: 9 ruby then 81 diamond rings.
        [[lower, 9], [upper, 17]], [[upper, 26]], [[upper, 26]], [[upper, 12]],
    ];
    for (const batch of batches) {
        if (level(s, 'Magic') >= target && xp(s, 'Magic') >= targetXp) break;
        await withdrawExactBatch(s, batch);
        while (s.tick() - t0 < (target === 43 ? 250 : 500) && (level(s, 'Magic') < target || xp(s, 'Magic') < targetXp)) {
            const lvl = level(s, 'Magic');
            const cur = inv(s);
            const best = cur.find(i => i.id === (lvl >= unlock ? upper : lower));
            const ring = best ?? (stock ? cur.find(i => i.id === lower) : undefined);
            if (!ring) break;
            const comp = ring.id === upper ? lvl2 : lvl1;
            const before = countId(s, ring.id);
            if (s.sdk.getState()?.dialog?.isOpen) {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            await s.direct({ type: 'spellOnItem', slot: ring.slot, spellComponent: comp, reason: 'SDK' });
            await waitTicks(s, 1);
            if (countId(s, ring.id) < before) {
                casts++;
                await waitTicks(s, 2);
            }
        }
    }
    const ticks = s.tick() - t0;
    const totalXp = xp(s, 'Magic');
    const gained = totalXp - xp0;
    const lvl = level(s, 'Magic');
    if (!stock && (lvl < target || totalXp < targetXp)) {
        throw Error(`${mode} incomplete: level=${lvl} xp=${gained} totalXp=${totalXp} casts=${casts} ticks=${ticks}`);
    }
    return `mode=${mode} ticks=${ticks} casts=${casts} level=${lvl} xp=${gained} xpPerTick=${(gained / Math.max(1, ticks)).toFixed(1)}`;
}

async function runSmith20(s: Session, nextKit: readonly (readonly [number, number])[] = []): Promise<string> {
    const t0 = s.tick();
    const smithXp0 = xp(s, 'Smithing');
    const magicXp0 = xp(s, 'Magic');
    const targetXp = xpForLevel(20);
    const superheat = componentId('magic:superheat_item');
    let casts = 0;

    const batches: ReadonlyArray<{ withdraw: readonly (readonly [number, number])[]; oreId: number }> = [
        { withdraw: [[COPPER_ORE, 12], [TIN_ORE, 12]], oreId: COPPER_ORE },
        { withdraw: [[IRON_ORE, 4], ...nextKit], oreId: IRON_ORE },
    ];
    for (const batch of batches) {
        if (level(s, 'Smithing') >= 20 && xp(s, 'Smithing') >= targetXp) break;
        await withdrawExactBatch(s, batch.withdraw);
        while (s.tick() - t0 < 200 && (level(s, 'Smithing') < 20 || xp(s, 'Smithing') < targetXp)) {
            const ore = inv(s).find(i => i.id === batch.oreId);
            if (!ore) break;
            const before = countId(s, batch.oreId);
            if (s.sdk.getState()?.dialog?.isOpen) {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            await s.direct({ type: 'spellOnItem', slot: ore.slot, spellComponent: superheat, reason: 'SDK' });
            await waitTicks(s, 1);
            if (countId(s, batch.oreId) < before) {
                casts++;
                await waitTicks(s, 2);
            }
        }
    }
    const ticks = s.tick() - t0;
    const smithGained = xp(s, 'Smithing') - smithXp0;
    const magicGained = xp(s, 'Magic') - magicXp0;
    const smithLvl = level(s, 'Smithing');
    const magicLvl = level(s, 'Magic');
    if (smithLvl < 20 || smithGained < targetXp) {
        throw Error(`smith-20 incomplete: smithLvl=${smithLvl} smithXp=${smithGained} casts=${casts} ticks=${ticks}`);
    }
    return `mode=smith-20 ticks=${ticks} casts=${casts} smithLvl=${smithLvl} smithXp=${smithGained} magicLvl=${magicLvl} magicXp=${magicGained} smithPerTick=${(smithGained / Math.max(1, ticks)).toFixed(2)}`;
}

export async function windToDraynor(s: Session, stop: () => boolean): Promise<void> {
    console.log('BANK_PHASE ' + await runWind1To7(s));
    await rubTeleport(s, GLORY_IDS, /draynor/i,
        p => p.level === 0 && p.worldX >= 3098 && p.worldX <= 3115 && p.worldZ >= 3240 && p.worldZ <= 3260, stop);
    await walkWaypointsSafe(s, [[3092, 3243, 2]], stop);
}

export async function runDeliveredBankPrep(s: Session): Promise<string> {
    await withdrawExactBatch(s, [[564, 118], [555, 12], [OBJ_UNFINISHED_FRUIT_BLAST, 8], [OBJ_LEMON_SLICES, 8], [1987, 1], [1937, 1]]);
    return runBankPrep(s, false);
}

/** Magic 7 to about 70 and Smithing 20 at the bank, from the rings that the accounts have. Cooking has its own leg. */
export async function runStockBankPrep(s: Session, rings: { ruby: number; diamond: number }): Promise<string> {
    const start = s.tick(), stop = () => s.tick() - start >= 500;
    await withdrawExactBatch(s, [[564, 12 + 16 + rings.ruby + rings.diamond], [555, 12]]);
    const casts = rings.ruby + rings.diamond ? 100 : 220;
    const heat: readonly (readonly [number, number])[] = [[1387, 1], [561, casts]];
    console.log('BANK_PHASE ' + await runEnchant(s, 43, heat));
    if (!countId(s, 1387) || countId(s, 561) < casts) await withdrawExactBatch(s, heat);
    if (!(await equipBatchFastOrBot(s, [1387], { stop })).ok) throw Error('Superheat requires the fire staff');
    console.log('BANK_PHASE ' + await runSmith20(s, rings.diamond ? [[557, 10 * rings.diamond]] : []));
    if (rings.ruby + rings.diamond) console.log('BANK_PHASE ' + await runEnchant(s, 75, [], rings));
    // Superheat gives 1,325 Magic XP in 3 ticks and uses iron ore instead of the rings that nobody sells.
    const heated = s.tick(), xp0 = xp(s, 'Magic'), superheat = componentId('magic:superheat_item');
    while (level(s, 'Magic') < 75) {
        if (s.tick() - heated >= 600) throw Error(`Superheat stopped at Magic ${level(s, 'Magic')}`);
        const ore = inv(s).find(i => i.id === IRON_ORE), before = countId(s, IRON_ORE);
        if (!ore) { await withdrawExactBatch(s, [[IRON_ORE, Math.min(RING_SLOTS, Math.ceil((xpForLevel(75) - xp(s, 'Magic')) / 1325))]]); continue; }
        if (s.sdk.getState()?.dialog?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        await s.direct({ type: 'spellOnItem', slot: ore.slot, spellComponent: superheat, reason: 'SDK' });
        await waitTicks(s, 1);
        if (countId(s, IRON_ORE) < before) await waitTicks(s, 2);
    }
    console.log(`BANK_PHASE mode=superheat-75 ticks=${s.tick() - heated} level=${level(s, 'Magic')} xp=${xp(s, 'Magic') - xp0}`);
    return `bank smithing=${level(s, 'Smithing')} magic=${level(s, 'Magic')} ticks=${s.tick() - start}`;
}

async function runBankPrep(s: Session, fromChickens: boolean): Promise<string> {
    const start = s.tick();
    const stop = () => s.tick() - start >= 300;
    // Login starts the bank wine timer. Raise Cooking before the first enchant batch.
    const cooking = await runCook35(s, async () => {
        if (fromChickens) await windToDraynor(s, stop);
        return runEnchant(s, 43, [[1387, 1], [561, 16]]);
    });
    console.log('BANK_PHASE ' + cooking);
    // Take the next supplies with the last, short load of each job.
    if (!countId(s, 1387) || countId(s, 561) < 16) await withdrawExactBatch(s, [[1387, 1], [561, 16]]);
    if (!(await equipBatchFastOrBot(s, [1387], { stop })).ok) {
        throw Error('Superheat requires the fire staff');
    }
    console.log('BANK_PHASE ' + await runSmith20(s, [[557, 810]]));
    console.log('BANK_PHASE ' + await runEnchant(s, 75));
    return `bank smithing=${level(s, 'Smithing')} cooking=${level(s, 'Cooking')} magic=${level(s, 'Magic')} ticks=${s.tick() - start}`;
}

if (import.meta.main) {
    const bot = process.argv[2];
    const mode = process.argv[3];
    if (!bot || !mode || !MODES.includes(mode)) {
        throw Error(`usage: haggis-tt-prep.ts <bot> <${MODES.join('|')}>`);
    }
    const s = await openBot(bot, { onStop: async () => {}, onSessionEnd: async () => {} });
    try {
        await tick(s, 2);
        const detail = await (mode === 'fletch-10' ? runFletch10(s)
            : mode === 'magic-wind-1-7' ? runWind1To7(s)
            : mode === 'magic-enchant-7-43' ? runEnchant(s, 43)
            : mode === 'magic-anvil' ? runEnchant(s, 75)
            : mode === 'cook-35' ? runCook35(s)
            : mode === 'bank-7-75' || mode === 'bank-1-75' ? runBankPrep(s, mode === 'bank-1-75')
            : runSmith20(s));
        await finish([s], true, detail);
    } catch (err) {
        await finish([s], false, err instanceof Error ? err.message : String(err));
    }
}
