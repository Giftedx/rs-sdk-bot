// Standalone bench proof comparing banked and carried Al Kharid gold smelting from the same mining save.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { isLocalServer } from '../../packages/core/src/localserver';
import { parsePracticeSave, saveClock, waitPracticeSave, type PracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { runSmeltBatch } from '../../packages/workers/src/bank-artisan/smithing';
import { runMiningSession } from '../../packages/workers/src/gather/mining';

export type GoldLoopMode = 'banked' | 'carried';

const PACK = 93, WORN = 94, BANK = 95;
const GOLD_ORE = 444, GOLD_BAR = 2357;
const RUNE_PICKAXE = 1275, GOLDSMITH_GAUNTLETS = 776;
export const INCIDENTAL_GEMS = [1623, 1621, 1619, 1617] as const;
const GEM_SET = new Set<number>(INCIDENTAL_GEMS);
const HITPOINTS = 3, SMITHING = 13, MINING = 14;
// Unset typed coord/obj/loc permanent varps initialize to -1 (0xffffffff) in PlayerLoading;
// client options (166/168/169), run toggle (173), logout clock (134), special-attack init (300),
// and area music unlock bitmasks (musicmulti_1..9: 20..25, 298, 311, 346) update during normal play.
const NULL_VARP = 0xffffffff;
const TRANSIENT_VARPS = new Set([20, 21, 22, 23, 24, 25, 134, 166, 168, 169, 173, 298, 300, 311, 346]);
const BATCH = 20;
const MINE_XP = 32_500, MINE_RAW_XP = MINE_XP * 10;
const SMELT_XP = 28_100, SMELT_RAW_XP = SMELT_XP * 10;
const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 } as const;

const pack = (save: PracticeSave) => save.inventories[PACK] ?? [];
const bank = (save: PracticeSave) => save.inventories[BANK] ?? [];
const amount = (save: PracticeSave, id: number, container: number) =>
    (save.inventories[container] ?? []).reduce((n, item) => n + (item.id === id ? item.count : 0), 0);
const owned = (save: PracticeSave, id: number) =>
    [PACK, WORN, BANK].reduce((n, container) => n + amount(save, id, container), 0);
const rawXp = (save: PracticeSave, skillIndex: number) => save.skills[skillIndex]!.rawExperience;

function stableVarps(save: PracticeSave) {
    return Object.entries(save.vars)
        .filter(([id, value]) => value !== 0 && value !== NULL_VARP && !TRANSIENT_VARPS.has(Number(id)))
        .sort(([a], [b]) => Number(a) - Number(b));
}

function nonGoldBankTotals(save: PracticeSave) {
    const counts = new Map<number, number>();
    for (const item of bank(save)) {
        if (item.id === GOLD_BAR || GEM_SET.has(item.id)) continue;
        counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
    }
    return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a - b));
}

function gemTotals(save: PracticeSave, container: number): Record<number, number> {
    return Object.fromEntries(INCIDENTAL_GEMS.map(id => [id, amount(save, id, container)]));
}

export function goldLoopWitness(before: PracticeSave, mined: PracticeSave, after: PracticeSave, mode: GoldLoopMode) {
    assert.ok(mode === 'banked' || mode === 'carried', 'gold loop mode required');
    assert.equal(owned(before, GOLD_ORE) + owned(before, GOLD_BAR), 0, 'entry gold ore or bars already owned');
    assert.equal(pack(before).length, 0, 'entry pack must be empty');
    assert.equal(amount(before, RUNE_PICKAXE, WORN), 1, 'entry rune pickaxe worn');
    assert.equal(amount(before, GOLDSMITH_GAUNTLETS, WORN), 1, 'entry goldsmith gauntlets worn');
    assert.ok((before.skills[HITPOINTS]?.level ?? 0) > 0, 'entry hitpoints positive');

    assert.equal(rawXp(mined, MINING) - rawXp(before, MINING), MINE_RAW_XP, 'mining XP');
    assert.equal(rawXp(mined, SMITHING), rawXp(before, SMITHING), 'mining Smithing XP');
    assert.equal(amount(mined, GOLD_ORE, PACK), BATCH, 'mined gold ore in pack');
    assert.equal(owned(mined, GOLD_ORE), BATCH, 'mined total gold ore');
    assert.equal(owned(mined, GOLD_BAR), 0, 'mined gold bars');
    assert.ok(pack(mined).every(item => item.id === GOLD_ORE || GEM_SET.has(item.id)), 'mined pack contains unexpected items');
    assert.deepEqual(mined.inventories[WORN], before.inventories[WORN], 'mined worn kit');
    assert.deepEqual(bank(mined), bank(before), 'mined bank assets');
    assert.deepEqual(
        mined.skills.filter(s => s.index !== MINING),
        before.skills.filter(s => s.index !== MINING),
        'mined unrelated skills and HP',
    );
    assert.deepEqual(stableVarps(mined), stableVarps(before), 'mined unrelated varps');

    const gems = gemTotals(mined, PACK);

    assert.ok(
        after.position.level === AL_KHARID_BANK.level
            && Math.max(Math.abs(after.position.x - AL_KHARID_BANK.x), Math.abs(after.position.z - AL_KHARID_BANK.z)) <= 6,
        'final Al Kharid bank position',
    );
    assert.ok((after.skills[HITPOINTS]?.level ?? 0) > 0, 'final survival hitpoints');
    assert.equal(owned(after, GOLD_ORE), 0, 'final gold ore remaining');
    assert.equal(amount(after, GOLD_BAR, BANK), BATCH, 'final banked gold bars');
    assert.equal(owned(after, GOLD_BAR), BATCH, 'final total gold bars');
    assert.equal(pack(after).length, 0, 'final pack empty');
    assert.equal(rawXp(after, MINING), rawXp(mined, MINING), 'smelt Mining XP');
    assert.equal(rawXp(after, SMITHING) - rawXp(mined, SMITHING), SMELT_RAW_XP, 'smelt Smithing XP');
    for (const id of INCIDENTAL_GEMS) {
        assert.equal(amount(after, id, BANK) - amount(before, id, BANK), gems[id], `final banked incidental gem ${id}`);
        assert.equal(amount(after, id, PACK), 0, `final pack incidental gem ${id}`);
    }
    assert.deepEqual(nonGoldBankTotals(after), nonGoldBankTotals(before), 'final other bank assets');
    assert.deepEqual(after.inventories[WORN], before.inventories[WORN], 'final worn kit');
    assert.deepEqual(
        after.skills.filter(s => s.index !== MINING && s.index !== SMITHING),
        before.skills.filter(s => s.index !== MINING && s.index !== SMITHING),
        'final unrelated skills and HP',
    );
    assert.deepEqual(stableVarps(after), stableVarps(before), 'final unrelated varps');

    return { mode, ore: BATCH, bars: BATCH, miningXp: MINE_XP, smithingXp: SMELT_XP, gems };
}

async function newSave(path: string, stamp: number, ready: (save: PracticeSave) => boolean, label: string) {
    const saved = await waitPracticeSave(path, state => statSync(path).mtimeMs > stamp && ready(state));
    assert.ok(saved.matched, `${label} logout save unobserved (${saved.reads} reads, ${saved.lastError})`);
    return saved.save;
}

async function prove(name: string, path: string, mode: GoldLoopMode) {
    const root = resolve(import.meta.dir, '../..');
    assert.match(name, /^aiob[a-z0-9]+$/i, 'bench fixture account required');
    assert.equal(basename(path).toLowerCase(), `${name.toLowerCase()}.sav`, 'same-account fixture required');
    assert.equal(dirname(realpathSync(path)), realpathSync(resolve(root, 'vendor/rs-sdk/server/engine/data/players/main')), 'local engine save required');
    const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8'));
    assert.ok(isLocalServer(server), 'practice server required');

    const beforeRaw = readFileSync(path);
    const before = parsePracticeSave(beforeRaw);
    const savedStartClock = saveClock(beforeRaw);
    assert.equal(owned(before, GOLD_ORE) + owned(before, GOLD_BAR), 0, 'entry gold ore or bars already owned');

    const beforeStamp = statSync(path).mtimeMs;
    const mine = await openBot(name);
    const mineStart = mine.tick();
    const mineOutcome = await runMiningSession(
        mine,
        {
            skill: 'mining',
            method: 'at-site',
            spot: 'gold_rock_table',
            target: { count: BATCH, capTicks: 4500 },
            args: ['gold_rock_table', String(BATCH), '4500'],
            env: { MINING_DROP: '0', MINING_ROTATE: '0', IDLE_TICKS: '1200' },
        },
        () => false,
    ).catch(async (err: unknown) => {
        await settle([mine], false, String(err));
        throw err;
    });
    const mineTicks = mine.tick() - mineStart;
    assert.ok(await settle([mine], mineOutcome.ok, `gold mine ${mineOutcome.detail}`), 'mining worker and logout');
    const mined = await newSave(path, beforeStamp, state => amount(state, GOLD_ORE, PACK) === BATCH, 'mine');
    const savedMineClock = saveClock(readFileSync(path));

    const minedStamp = statSync(path).mtimeMs;
    const smelt = await openBot(name);
    const smeltStart = smelt.tick();
    const smeltResult = await runSmeltBatch(smelt, {
        bar: 'gold',
        cap: 800,
        maximum: BATCH,
        reserve: 0,
        mode: 'exact',
        bonusGear: { kind: 'goldsmith', xpRate: 25 },
        smeltHeldFirst: mode === 'carried',
        depositExtraIds: INCIDENTAL_GEMS,
    }).catch(async (err: unknown) => {
        await settle([smelt], false, String(err));
        throw err;
    });
    const smeltTicks = smelt.tick() - smeltStart;
    assert.ok(await settle([smelt], smeltResult.ok, `gold smelt ${JSON.stringify(smeltResult)}`), 'smelt worker and logout');
    const after = await newSave(
        path,
        minedStamp,
        state => amount(state, GOLD_BAR, BANK) === BATCH && amount(state, GOLD_ORE, PACK) === 0,
        'smelt',
    );
    const savedFinalClock = saveClock(readFileSync(path));

    const witness = goldLoopWitness(before, mined, after, mode);
    const receipt = {
        ...witness,
        mineTicks,
        smeltTicks,
        smeltWorkerTicks: smeltResult.ticks,
        totalTicks: mineTicks + smeltTicks,
        savedStartClock,
        savedMineClock,
        savedFinalClock,
        savedMinePlaytime: savedMineClock.playtime - savedStartClock.playtime,
        savedSmeltPlaytime: savedFinalClock.playtime - savedMineClock.playtime,
        savedTotalPlaytime: savedFinalClock.playtime - savedStartClock.playtime,
    };
    console.log(`RESULT ok ironman-gold ${JSON.stringify(receipt)}`);
}

function parseMode(rest: string[]): GoldLoopMode {
    if (rest.length === 2 && rest[0] === '--mode' && (rest[1] === 'banked' || rest[1] === 'carried')) return rest[1];
    if (rest.length === 1 && (rest[0] === '--mode=banked' || rest[0] === '--mode=carried')) return rest[0].slice('--mode='.length) as GoldLoopMode;
    throw Error('usage: ironman-gold-proof <bench-account> <save> --mode <banked|carried>');
}

if (import.meta.main) {
    const [name, path, ...rest] = process.argv.slice(2);
    try {
        if (!name || !path) throw Error('usage: ironman-gold-proof <bench-account> <save> --mode <banked|carried>');
        const mode = parseMode(rest);
        await prove(name, path, mode);
    } catch (err) {
        console.error(`RESULT fail ironman-gold ${String(err)}`);
        process.exitCode = 1;
    }
}
