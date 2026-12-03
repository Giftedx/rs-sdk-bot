// Standalone bench proof comparing stationary and walk-woven Varrock iron Superheat from the same Shilo Nature runecrafting save.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { isLocalServer } from '../../packages/core/src/localserver';
import { componentId } from '../../packages/core/src/logout';
import { parsePracticeSave, saveClock, waitPracticeSave, type PracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { waitUntil } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { ensureFreshBankOpen, withdrawItemsBatchFast } from '../../packages/workers/src/bank-artisan/burst';
import { runWalkWeaveSuperheat, type WalkWeaveSuperheatMode } from '../../packages/workers/src/bank-artisan/magic';
import { runNatureTrips } from '../../packages/workers/src/runecraft/shilo';
import { runBankProfile } from '../microbot-bank-jobs';

export type SuperheatLoopMode = WalkWeaveSuperheatMode;

const PACK = 93, WORN = 94, BANK = 95;
const IRON_ORE = 440, IRON_BAR = 2351;
const RUNE_ESSENCE = 1436, NATURE_TALISMAN = 1462, NATURE_RUNE = 561;
const FIRE_RUNE = 554, AIR_RUNE = 556, LAW_RUNE = 563, STAFF_OF_FIRE = 1387;
const LOOP_BANK_IDS = new Set([RUNE_ESSENCE, NATURE_RUNE, IRON_ORE, LAW_RUNE, AIR_RUNE]);
const HITPOINTS = 3, PRAYER = 5, MAGIC = 6, SMITHING = 13, RUNECRAFT = 20;
// Unset typed coord/obj/loc permanent varps initialize to -1 (0xffffffff) in PlayerLoading;
// client options (166/168/169), run toggle (173), logout clock (134), special-attack init (300),
// and area music unlock bitmasks (musicmulti_1..9: 20..25, 298, 311, 346) update during normal play.
const NULL_VARP = 0xffffffff;
const TRANSIENT_VARPS = new Set([20, 21, 22, 23, 24, 25, 134, 166, 168, 169, 173, 298, 300, 311, 346]);
const BATCH = 10;
const ESSENCE_RESERVE = 3;
const ESSENCE_START = BATCH + ESSENCE_RESERVE;
const RUNECRAFT_XP = 2_250, RUNECRAFT_RAW_XP = RUNECRAFT_XP * 10; // 10 * 9.0 * 25
const VARROCK_TELE_XP = 875; // 35.0 * 25
const SUPERHEAT_MAGIC_XP = 13_250; // 10 * 53.0 * 25
const MAGIC_XP = VARROCK_TELE_XP + SUPERHEAT_MAGIC_XP, MAGIC_RAW_XP = MAGIC_XP * 10;
const SMITHING_XP = 3_125, SMITHING_RAW_XP = SMITHING_XP * 10; // 10 * 12.5 * 25
const SHILO_BANK = { x: 2852, z: 2955, level: 0 } as const;
const VARROCK_SQUARE = { x: 3213, z: 3424, level: 0 } as const;
const VARROCK_SW_IRON_START = { x: 3175, z: 3365, level: 0 } as const;
const VARROCK_WEST_ANVIL = { x: 3188, z: 3426, level: 0 } as const;
const VARROCK_WEST_ANVIL_STAND = { x: 3187, z: 3426, level: 0 } as const;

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

function nonLoopBankTotals(save: PracticeSave) {
    const counts = new Map<number, number>();
    for (const item of bank(save)) {
        if (LOOP_BANK_IDS.has(item.id)) continue;
        counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
    }
    return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a - b));
}

function assertUnchangedSkills(actual: PracticeSave, expected: PracticeSave, changedXpSkills: ReadonlySet<number>, label: string) {
    assert.equal(actual.skills.length, expected.skills.length, `${label} skill table length`);
    for (let i = 0; i < expected.skills.length; i++) {
        const a = actual.skills[i]!;
        const e = expected.skills[i]!;
        if (changedXpSkills.has(e.index)) continue;
        assert.equal(a.rawExperience, e.rawExperience, `${label} skill ${e.index} raw XP`);
        if (e.index !== PRAYER) {
            assert.equal(a.level, e.level, `${label} skill ${e.index} level`);
        }
    }
}

export function superheatLoopWitness(before: PracticeSave, crafted: PracticeSave, after: PracticeSave, mode: SuperheatLoopMode) {
    assert.ok(mode === 'stationary' || mode === 'weave', 'superheat loop mode required');
    assert.equal(pack(before).length, 0, 'entry pack must be empty');
    assert.equal(amount(before, STAFF_OF_FIRE, WORN), 1, 'entry staff of fire worn');
    assert.equal(owned(before, NATURE_RUNE), 0, 'entry nature runes must be zero');
    assert.equal(owned(before, IRON_BAR), 0, 'entry iron bars must be zero');
    assert.equal(owned(before, FIRE_RUNE), 0, 'entry fire runes must be zero');
    assert.equal(amount(before, RUNE_ESSENCE, BANK), ESSENCE_START, 'entry banked rune essence');
    assert.equal(amount(before, NATURE_TALISMAN, BANK), 1, 'entry banked nature talisman');
    assert.equal(amount(before, IRON_ORE, BANK), BATCH, 'entry banked iron ore');
    assert.equal(amount(before, LAW_RUNE, BANK), 1, 'entry banked law rune');
    assert.equal(amount(before, AIR_RUNE, BANK), 3, 'entry banked air runes');
    assert.equal(before.skills[HITPOINTS]?.level ?? 0, 99, 'entry hitpoints 99');

    // Session 1 witness: Shilo Nature Runecraft producer (13 -> 3 essence, 0 -> 10 nature runes, +2,250 RC XP).
    assert.ok(
        crafted.position.level === SHILO_BANK.level
            && Math.max(Math.abs(crafted.position.x - SHILO_BANK.x), Math.abs(crafted.position.z - SHILO_BANK.z)) <= 4,
        'crafted Shilo bank position',
    );
    assert.equal(crafted.skills[HITPOINTS]?.level ?? 0, 99, 'crafted survival hitpoints 99');
    assert.equal(rawXp(crafted, RUNECRAFT) - rawXp(before, RUNECRAFT), RUNECRAFT_RAW_XP, 'crafted Runecraft XP');
    assert.equal(rawXp(crafted, MAGIC), rawXp(before, MAGIC), 'crafted Magic XP unchanged');
    assert.equal(rawXp(crafted, SMITHING), rawXp(before, SMITHING), 'crafted Smithing XP unchanged');
    assert.equal(amount(crafted, RUNE_ESSENCE, BANK), ESSENCE_RESERVE, 'crafted banked rune essence reserve');
    assert.equal(owned(crafted, RUNE_ESSENCE), ESSENCE_RESERVE, 'crafted total rune essence reserve');
    assert.equal(amount(crafted, NATURE_RUNE, BANK), BATCH, 'crafted banked nature runes');
    assert.equal(owned(crafted, NATURE_RUNE), BATCH, 'crafted total nature runes');
    assert.equal(amount(crafted, IRON_ORE, BANK), BATCH, 'crafted banked iron ore unchanged');
    assert.equal(owned(crafted, IRON_ORE), BATCH, 'crafted total iron ore unchanged');
    assert.equal(owned(crafted, IRON_BAR), 0, 'crafted iron bars zero');
    assert.equal(amount(crafted, NATURE_TALISMAN, BANK), 1, 'crafted banked nature talisman');
    assert.equal(amount(crafted, LAW_RUNE, BANK), 1, 'crafted banked law rune');
    assert.equal(amount(crafted, AIR_RUNE, BANK), 3, 'crafted banked air runes');
    assert.equal(owned(crafted, FIRE_RUNE), 0, 'crafted zero fire runes');
    assert.equal(pack(crafted).length, 0, 'crafted pack empty');
    assert.deepEqual(crafted.inventories[WORN], before.inventories[WORN], 'crafted worn kit');
    assert.deepEqual(nonLoopBankTotals(crafted), nonLoopBankTotals(before), 'crafted other bank assets');
    assertUnchangedSkills(crafted, before, new Set([RUNECRAFT]), 'crafted');
    assert.deepEqual(
        stableVarps(crafted),
        stableVarps(before),
        `crafted unrelated varps: actual=${JSON.stringify(stableVarps(crafted))} expected=${JSON.stringify(stableVarps(before))}`,
    );

    // Session 2 witness: identical useful consumer outcome across stationary and weave arms.
    assert.ok(
        after.position.level === VARROCK_WEST_ANVIL.level
            && Math.max(Math.abs(after.position.x - VARROCK_WEST_ANVIL.x), Math.abs(after.position.z - VARROCK_WEST_ANVIL.z)) <= 2,
        'final Varrock West anvil position',
    );
    assert.equal(after.skills[HITPOINTS]?.level ?? 0, 99, 'final survival hitpoints 99');
    assert.equal(amount(after, IRON_ORE, PACK), 0, 'final pack iron ore remaining');
    assert.equal(owned(after, IRON_ORE), 0, 'final total iron ore remaining');
    assert.equal(amount(after, IRON_BAR, PACK), BATCH, 'final pack iron bars');
    assert.equal(owned(after, IRON_BAR), BATCH, 'final total iron bars');
    assert.equal(pack(after).length, BATCH, 'final pack holds only iron bars');
    assert.ok(pack(after).every(item => item.id === IRON_BAR && item.count === 1), 'final pack contains unexpected items');
    assert.equal(owned(after, NATURE_RUNE), 0, 'final nature runes consumed');
    assert.equal(owned(after, FIRE_RUNE), 0, 'final zero fire runes consumed');
    assert.equal(owned(after, LAW_RUNE), 0, 'final law rune consumed');
    assert.equal(owned(after, AIR_RUNE), 0, 'final air runes consumed');
    assert.equal(amount(after, RUNE_ESSENCE, BANK), ESSENCE_RESERVE, 'final banked essence reserve');
    assert.equal(owned(after, RUNE_ESSENCE), ESSENCE_RESERVE, 'final total essence reserve');
    assert.equal(amount(after, NATURE_TALISMAN, BANK), 1, 'final banked nature talisman');
    assert.deepEqual(nonLoopBankTotals(after), nonLoopBankTotals(before), 'final other bank assets');
    assert.deepEqual(after.inventories[WORN], before.inventories[WORN], 'final worn kit');
    assert.equal(rawXp(after, RUNECRAFT), rawXp(crafted, RUNECRAFT), 'final Runecraft XP unchanged in consumer');
    assert.equal(rawXp(after, RUNECRAFT) - rawXp(before, RUNECRAFT), RUNECRAFT_RAW_XP, 'final Runecraft XP');
    assert.equal(rawXp(after, MAGIC) - rawXp(crafted, MAGIC), MAGIC_RAW_XP, 'final Magic XP');
    assert.equal(rawXp(after, SMITHING) - rawXp(crafted, SMITHING), SMITHING_RAW_XP, 'final Smithing XP');
    assertUnchangedSkills(after, before, new Set([RUNECRAFT, MAGIC, SMITHING]), 'final');
    assert.deepEqual(
        stableVarps(after),
        stableVarps(before),
        `final unrelated varps: actual=${JSON.stringify(stableVarps(after))} expected=${JSON.stringify(stableVarps(before))}`,
    );

    return {
        mode,
        essenceUsed: BATCH,
        natureCrafted: BATCH,
        ironOre: BATCH,
        ironBars: BATCH,
        runecraftXp: RUNECRAFT_XP,
        magicXp: MAGIC_XP,
        smithingXp: SMITHING_XP,
    };
}

async function newSave(path: string, stamp: number, ready: (save: PracticeSave) => boolean, label: string) {
    const saved = await waitPracticeSave(path, state => statSync(path).mtimeMs > stamp && ready(state));
    assert.ok(saved.matched, `${label} logout save unobserved (${saved.reads} reads, ${saved.lastError})`);
    return saved.save;
}

async function prove(name: string, path: string, mode: SuperheatLoopMode) {
    const root = resolve(import.meta.dir, '../..');
    assert.match(name, /^aiob[a-z0-9]+$/i, 'bench fixture account required');
    assert.equal(basename(path).toLowerCase(), `${name.toLowerCase()}.sav`, 'same-account fixture required');
    assert.equal(dirname(realpathSync(path)), realpathSync(resolve(root, 'vendor/rs-sdk/server/engine/data/players/main')), 'local engine save required');
    const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8'));
    assert.ok(isLocalServer(server), 'practice server required');

    const beforeRaw = readFileSync(path);
    const before = parsePracticeSave(beforeRaw);
    const savedStartClock = saveClock(beforeRaw);
    assert.equal(owned(before, NATURE_RUNE), 0, 'entry nature runes must be zero');
    assert.equal(owned(before, IRON_BAR), 0, 'entry iron bars must be zero');

    // Session 1: Identical Shilo Nature Runecraft producer across both arms.
    const beforeStamp = statSync(path).mtimeMs;
    const craft = await openBot(name);
    const craftStart = craft.tick();
    const craftResult = await runNatureTrips(
        craft,
        {
            target: BATCH,
            batch: BATCH,
            cap: 3000,
            returnTicks: 700,
            reserve: ESSENCE_RESERVE,
            members: true,
            xpRate: 25,
            protectMelee: true,
        },
        () => false,
        runBankProfile,
    ).catch(async (err: unknown) => {
        await settle([craft], false, String(err));
        throw err;
    });
    const craftTicks = craft.tick() - craftStart;
    assert.ok(await settle([craft], craftResult.ok, `nature craft ${JSON.stringify(craftResult)}`), 'nature craft worker and logout');
    const crafted = await newSave(
        path,
        beforeStamp,
        state => amount(state, NATURE_RUNE, BANK) === BATCH && amount(state, RUNE_ESSENCE, BANK) === ESSENCE_RESERVE,
        'nature-craft',
    );
    const savedCraftClock = saveClock(readFileSync(path));

    // Session 2: Forked consumer from the exact same Nature RC save.
    const craftedStamp = statSync(path).mtimeMs;
    const consumer = await openBot(name);
    const consumeStart = consumer.tick();
    let superheatSegmentTicks = 0;
    let superheatResult: Awaited<ReturnType<typeof runWalkWeaveSuperheat>>;
    try {
        const countInv = (id: number) => consumer.sdk.getInventory().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
        const bankOpen = await ensureFreshBankOpen(consumer, { waitObservation: true, timeoutTicks: 15 });
        assert.ok(bankOpen.ok, `shilo bank open failed: ${bankOpen.message ?? 'unknown'}`);

        const withdrawRes = await withdrawItemsBatchFast(
            consumer,
            [
                { id: NATURE_RUNE, amount: BATCH },
                { id: LAW_RUNE, amount: 1 },
                { id: AIR_RUNE, amount: 5 },
                { id: IRON_ORE, amount: BATCH },
            ],
            { timeoutTicks: 10 },
        );
        assert.ok(withdrawRes.ok, `shilo consumer withdraw failed: ${JSON.stringify(withdrawRes)}`);
        assert.equal(countInv(NATURE_RUNE), BATCH, 'withdrawn nature runes');
        assert.equal(countInv(LAW_RUNE), 1, 'withdrawn law rune');
        assert.equal(countInv(AIR_RUNE), 3, 'withdrawn air runes');
        assert.equal(countInv(IRON_ORE), BATCH, 'withdrawn iron ores');

        await consumer.bot.closeBank();
        assert.ok(
            await waitUntil(consumer, () => !consumer.sdk.getState()?.bank?.isOpen, { timeoutTicks: 8 }),
            'shilo bank close unobserved',
        );

        const teleDispatch = (await consumer.direct({
            type: 'clickComponent',
            componentId: componentId('magic:varrock_teleport'),
            reason: 'SDK',
        })) as { success?: boolean };
        assert.notEqual(teleDispatch?.success, false, 'varrock teleport dispatch refused');
        const inVarrockSquare = () => {
            const p = consumer.sdk.getState()?.player;
            return !!p
                && p.level === VARROCK_SQUARE.level
                && Math.max(Math.abs(p.worldX - VARROCK_SQUARE.x), Math.abs(p.worldZ - VARROCK_SQUARE.z)) <= 4
                && countInv(LAW_RUNE) === 0
                && countInv(AIR_RUNE) === 0;
        };
        assert.ok(await waitUntil(consumer, inVarrockSquare, { timeoutTicks: 15 }), 'varrock teleport arrival unobserved');

        const walkToMine = await walkPath(
            await sessionWalker(consumer),
            [{ x: VARROCK_SW_IRON_START.x, z: VARROCK_SW_IRON_START.z, tol: 0 }],
            { maxTicks: 200 },
        );
        const atMine = consumer.sdk.getState()?.player;
        assert.ok(
            walkToMine.ok && !!atMine && atMine.worldX === VARROCK_SW_IRON_START.x && atMine.worldZ === VARROCK_SW_IRON_START.z && atMine.level === 0,
            `varrock SW iron walk failed: ${JSON.stringify({ walkToMine, atMine })}`,
        );

        const segmentStart = consumer.tick();
        superheatResult = await runWalkWeaveSuperheat(consumer, {
            mode,
            destination: VARROCK_WEST_ANVIL_STAND,
            tolerance: 0,
            count: BATCH,
            cap: 400,
            members: true,
        });
        superheatSegmentTicks = consumer.tick() - segmentStart;
        assert.ok(superheatResult.ok, `superheat consumer failed: ${JSON.stringify(superheatResult)}`);
    } catch (err: unknown) {
        await settle([consumer], false, String(err));
        throw err;
    }
    const consumeTicks = consumer.tick() - consumeStart;
    assert.ok(
        await settle([consumer], superheatResult.ok, `ironman superheat ${JSON.stringify(superheatResult)}`),
        'superheat consumer and logout',
    );
    const after = await newSave(
        path,
        craftedStamp,
        state => amount(state, IRON_BAR, PACK) === BATCH && amount(state, IRON_ORE, PACK) === 0 && owned(state, NATURE_RUNE) === 0,
        'superheat-consume',
    );
    const savedFinalClock = saveClock(readFileSync(path));

    const witness = superheatLoopWitness(before, crafted, after, mode);
    const receipt = {
        ...witness,
        craftTicks,
        consumeTicks,
        superheatSegmentTicks,
        walkClicks: superheatResult.walkClicks,
        weaveTicksOverlapped: superheatResult.weaveTicksOverlapped,
        totalTicks: craftTicks + consumeTicks,
        savedStartClock,
        savedCraftClock,
        savedFinalClock,
        savedCraftPlaytime: savedCraftClock.playtime - savedStartClock.playtime,
        savedConsumePlaytime: savedFinalClock.playtime - savedCraftClock.playtime,
        savedTotalPlaytime: savedFinalClock.playtime - savedStartClock.playtime,
    };
    console.log(`RESULT ok ironman-superheat ${JSON.stringify(receipt)}`);
}

function parseMode(rest: string[]): SuperheatLoopMode {
    if (rest.length === 2 && rest[0] === '--mode' && (rest[1] === 'stationary' || rest[1] === 'weave')) return rest[1];
    if (rest.length === 1 && (rest[0] === '--mode=stationary' || rest[0] === '--mode=weave')) return rest[0].slice('--mode='.length) as SuperheatLoopMode;
    throw Error('usage: ironman-superheat-proof <bench-account> <save> --mode <stationary|weave>');
}

if (import.meta.main) {
    const [name, path, ...rest] = process.argv.slice(2);
    try {
        if (!name || !path) throw Error('usage: ironman-superheat-proof <bench-account> <save> --mode <stationary|weave>');
        const mode = parseMode(rest);
        await prove(name, path, mode);
    } catch (err) {
        console.error(`RESULT fail ironman-superheat ${String(err)}`);
        process.exitCode = 1;
    }
}
