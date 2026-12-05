// Standalone bench proof using one account and the engine's exact logout save between workers.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { accountOf, getWorld, openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { goTo } from '../../packages/core/src/walk';
import { depositPack } from '../../packages/core/src/deposit';
import { isLocalServer } from '../../packages/core/src/localserver';
import { readPracticeSave, waitPracticeSave, type PracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { runWool } from '../../packages/workers/src/gather/foraging';
import { openQuest } from '../generated/quest-lib';
import { runSheepShearer } from '../generated/quest-sheep';

const PACK = 93, WORN = 94, BANK = 95;
const SHEARS = 1735, WOOL = 1737, BALL = 1759, COINS = 995, TALISMAN = 1438;
const SHEEP = 179, RUNE_MYSTERIES = 63, QP = 101, CRAFTING = 12;
const BALLS = 24, DEBIT = 20;
const SPIN_XP = 1500, QUEST_XP = 3750, REWARD_COINS = 60;

type Production = { gathered: number; spun: number; shears: string };
const pack = (save: PracticeSave) => save.inventories[PACK] ?? [];
const amount = (save: PracticeSave, id: number, container: number) =>
    (save.inventories[container] ?? []).reduce((n, item) => n + (item.id === id ? item.count : 0), 0);
const owned = (save: PracticeSave, id: number) => [PACK, WORN, BANK].reduce((n, container) => n + amount(save, id, container), 0);
// Raw wool is checked on its own (held at entry, none after production).
const otherPack = (save: PracticeSave, ignoreTalisman = false) =>
    pack(save).filter(item => ![SHEARS, WOOL, BALL, COINS].includes(item.id) && (!ignoreTalisman || item.id !== TALISMAN));
const rawCraftXp = (save: PracticeSave) => save.skills[CRAFTING]!.rawExperience;

function starterAssets(save: PracticeSave, ignoreTalisman = false) {
    const counts = new Map<number, number>();
    for (const item of [...pack(save), ...(save.inventories[BANK] ?? [])]) {
        if (item.id === SHEARS || item.id === WOOL || item.id === BALL || (ignoreTalisman && item.id === TALISMAN)) continue;
        counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
    }
    return Object.fromEntries(counts);
}

// --kit-banked: the Cook segment (COOK_ROUTE_BANK_FIRST) banked the starter kit at Draynor, picked the ground shears
// and ended in the Lumbridge castle kitchen. The pack holds only the shears, the food, the axe (if retained) and any
// wool the Cook segment sheared on its way (COOK_ROUTE_WEST_FIRST).
const KITCHEN = { x0: 3205, x1: 3212, z0: 3212, z1: 3216, level: 0 };
const KIT_PACK = new Set([SHEARS, WOOL, 2309, 315, 1351]);
export function requireKitchenEntry(save: PracticeSave, dukeTalisman = false) {
    const p = save.position;
    assert.ok(p.level === KITCHEN.level && p.x >= KITCHEN.x0 && p.x <= KITCHEN.x1 && p.z >= KITCHEN.z0 && p.z <= KITCHEN.z1, `Cook checkpoint in the Lumbridge kitchen (${p.x},${p.z},${p.level})`);
    assert.equal(save.vars[29], 2, 'Cook quest completion');
    assert.equal(amount(save, SHEARS, PACK), 1, 'shears held from the Cook segment');
    assert.ok(pack(save).every(item => KIT_PACK.has(item.id)), 'pack holds only shears, food, axe and wool');
    assert.ok(amount(save, WOOL, PACK) < BALLS, 'held wool below the order');
    assert.ok(28 - pack(save).length >= BALLS - amount(save, WOOL, PACK) + (dukeTalisman ? 1 : 0), 'pack room for the wool');
    assert.ok((save.inventories[BANK] ?? []).length > 0, 'starter kit banked');
}

// heldWool: raw wool an earlier route segment sheared (kit-banked entry only).
function requireFreshWoolEntry(save: PracticeSave, heldWool = 0, dukeTalisman = false) {
    assert.equal(owned(save, BALL), 0, 'entry wool balls already owned');
    assert.equal(owned(save, WOOL), heldWool, 'entry wool');
    assert.equal(amount(save, WOOL, PACK), heldWool, 'entry wool held');
    assert.equal(save.vars[SHEEP] ?? 0, 0, 'entry quest already started');
    if (dukeTalisman) {
        assert.equal(save.vars[RUNE_MYSTERIES] ?? 0, 0, 'entry Rune Mysteries already started');
        assert.equal(owned(save, TALISMAN), 0, 'entry Air talisman already owned');
    }
}

function preserveSaveAssets(before: PracticeSave, after: PracticeSave, bankStarterKit = false, ignoreTalisman = false) {
    if (bankStarterKit) {
        assert.deepEqual(starterAssets(after, ignoreTalisman), starterAssets(before, ignoreTalisman), 'owned starter kit');
    } else {
        assert.deepEqual(otherPack(after, ignoreTalisman), otherPack(before, ignoreTalisman), 'other pack assets');
        assert.deepEqual(after.inventories[BANK], before.inventories[BANK], 'bank assets');
    }
    assert.deepEqual(after.inventories[WORN], before.inventories[WORN], 'worn assets');
    assert.deepEqual(after.skills.filter(s => s.index !== CRAFTING), before.skills.filter(s => s.index !== CRAFTING), 'unrelated skills and HP');
}

export function sheepQuestWitness(
    before: PracticeSave,
    spun: PracticeSave,
    after: PracticeSave,
    production: Production,
    bankStarterKit = false,
    heldWool = 0,
    dukeTalisman = false,
) {
    requireFreshWoolEntry(before, heldWool, dukeTalisman);
    assert.equal(production.shears, amount(before, SHEARS, PACK) ? 'held' : 'ground', 'shears source');
    const expectedShears = owned(before, SHEARS) + Number(production.shears === 'ground');
    assert.equal(production.gathered, BALLS, 'own wool gathered');
    assert.equal(production.spun, BALLS, 'own wool spun');
    assert.equal(amount(spun, SHEARS, PACK), 1, 'shears retained after production');
    assert.equal(owned(spun, SHEARS), expectedShears, 'owned shears after production');
    assert.equal(amount(spun, BALL, PACK), BALLS, 'saved ball output');
    assert.equal(owned(spun, BALL), BALLS, 'owned balls after production');
    assert.equal(owned(spun, WOOL), 0, 'unspun wool');
    assert.equal(rawCraftXp(spun) - rawCraftXp(before), SPIN_XP * 10, 'spin Crafting XP');
    if (!bankStarterKit) assert.equal(amount(spun, COINS, PACK), amount(before, COINS, PACK), 'production coin debit');
    assert.equal(spun.vars[SHEEP] ?? 0, 0, 'quest state before turn-in');
    assert.equal(spun.vars[QP] ?? 0, before.vars[QP] ?? 0, 'quest points before turn-in');
    if (dukeTalisman) {
        assert.equal(spun.vars[RUNE_MYSTERIES], 1, 'Duke Rune Mysteries stage');
        assert.equal(amount(spun, TALISMAN, PACK), 1, 'Air talisman carried after production');
        assert.equal(owned(spun, TALISMAN), 1, 'owned Air talisman after production');
    }
    preserveSaveAssets(before, spun, bankStarterKit, dukeTalisman);

    const qp = (after.vars[QP] ?? 0) - (spun.vars[QP] ?? 0);
    const debited = amount(spun, BALL, PACK) - amount(after, BALL, PACK);
    const coins = amount(after, COINS, PACK) - amount(spun, COINS, PACK);
    assert.equal(after.vars[SHEEP], 22, 'quest completion varp');
    assert.equal(qp, 1, 'quest points reward');
    assert.equal(debited, DEBIT, 'Fred wool debit');
    assert.equal(coins, REWARD_COINS, 'quest coin reward');
    assert.equal(rawCraftXp(after) - rawCraftXp(spun), QUEST_XP * 10, 'quest Crafting XP');
    assert.equal(amount(after, SHEARS, PACK), 1, 'shears retained after Fred');
    assert.equal(owned(after, SHEARS), expectedShears, 'owned shears after Fred');
    assert.equal(owned(after, BALL), BALLS - DEBIT, 'owned balls after Fred');
    assert.equal(owned(after, WOOL), 0, 'raw wool after Fred');
    if (dukeTalisman) {
        assert.equal(after.vars[RUNE_MYSTERIES], 1, 'Duke Rune Mysteries stage after Fred');
        assert.equal(amount(after, TALISMAN, PACK), 1, 'Air talisman retained after Fred');
        assert.equal(owned(after, TALISMAN), 1, 'owned Air talisman after Fred');
    }
    preserveSaveAssets(spun, after);
    return {
        ...production,
        debited,
        retained: BALLS - DEBIT,
        qp,
        spinXp: SPIN_XP,
        questXp: QUEST_XP,
        coins,
        varp: after.vars[SHEEP],
        ...(dukeTalisman ? { dukeVarp: after.vars[RUNE_MYSTERIES], talisman: amount(after, TALISMAN, PACK) } : {}),
    };
}

async function newSave(path: string, stamp: number, ready: (save: PracticeSave) => boolean, label: string) {
    const saved = await waitPracticeSave(path, state => statSync(path).mtimeMs > stamp && ready(state));
    assert.ok(saved.matched, `${label} logout save unobserved (${saved.reads} reads, ${saved.lastError})`);
    return saved.save;
}

export async function withQuestScriptId<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const scope = globalThis as { QUEST_SCRIPT_ID?: string };
    const had = Object.prototype.hasOwnProperty.call(scope, 'QUEST_SCRIPT_ID');
    const prev = scope.QUEST_SCRIPT_ID;
    scope.QUEST_SCRIPT_ID = id;
    try {
        return await fn();
    } finally {
        if (had) scope.QUEST_SCRIPT_ID = prev;
        else delete scope.QUEST_SCRIPT_ID;
    }
}

// --bank-first: Sheep Shearer is the account's first quest (the 21-board order), so the pack still holds the 18-slot
// starter kit and has no room for 24 balls. The proof walks to Draynor bank (rev 289 has no Lumbridge castle bank),
// banks the kit as --bank-starter-kit does, then gathers.
const DRAYNOR_BANK = { x: 3092, z: 3243, level: 0 };

async function prove(name: string, path: string, bankStarterKit: boolean, kitBanked = false, dukeTalisman = false, bankFirst = false) {
    const root = resolve(import.meta.dir, '../..');
    assert.match(name, /^aiob[a-z0-9]+$/i, 'bench fixture account required');
    assert.equal(basename(path).toLowerCase(), `${name.toLowerCase()}.sav`, 'same-account fixture required');
    assert.equal(dirname(realpathSync(path)), realpathSync(resolve(root, 'vendor/rs-sdk/server/engine/data/players/main')), 'local engine save required');
    const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8'));
    assert.ok(isLocalServer(server), 'practice server required');
    const before = readPracticeSave(path);
    const heldWool = kitBanked ? amount(before, WOOL, PACK) : 0;
    requireFreshWoolEntry(before, heldWool, dukeTalisman);
    if (bankStarterKit) {
        assert.deepEqual(before.position, { x: 3092, z: 3243, level: 0 }, 'Cook checkpoint at Draynor bank');
        assert.equal(before.vars[29], 2, 'Cook quest completion');
    }
    if (kitBanked) requireKitchenEntry(before, dukeTalisman);
    const beforeStamp = statSync(path).mtimeMs;
    const gather = await openBot(name);
    const production = await (async () => {
        if (bankFirst) {
            const walked = await goTo(gather, await getWorld(), DRAYNOR_BANK, accountOf(gather), { legTimeoutTicks: 100 });
            assert.ok(walked.ok, `Draynor bank walk: ${JSON.stringify(walked)}`);
        }
        if (bankStarterKit || bankFirst) {
            const bank = await gather.bot.openBank();
            assert.ok(bank.success, `starter kit bank: ${bank.message}`);
            await depositPack(gather, item => /^(?:bread|shrimps|shears|bronze axe)$/i.test(item.name));
            assert.ok((await gather.bot.closeBank()).success, 'starter kit bank close');
        }
        return runWool(gather, { cap: 2200, questBalls: BALLS, heldWool: heldWool > 0, dukeTalisman });
    })().catch(async (err: unknown) => {
        await settle([gather], false, String(err));
        throw err;
    });
    assert.ok(await settle([gather], production.ok, `sheep wool ${JSON.stringify(production)}`), 'wool worker and logout');
    const spun = await newSave(
        path,
        beforeStamp,
        state => amount(state, BALL, PACK) === BALLS && (!dukeTalisman || (state.vars[RUNE_MYSTERIES] === 1 && amount(state, TALISMAN, PACK) === 1)),
        'wool',
    );

    const spunStamp = statSync(path).mtimeMs;
    const turnIn = await openBot(name);
    try {
        await withQuestScriptId('quest-sheep', async () => {
            const q = await openQuest({ session: turnIn, keepAlive: true, cap: 400, burst: true });
            const result = await runSheepShearer(q);
            await q.end(result.ok && result.woolLeft === BALLS - DEBIT, `woolLeft=${result.woolLeft}`);
        });
    } catch (err) {
        await settle([turnIn], false, String(err));
        throw err;
    }
    assert.ok(await settle([turnIn], true, 'sheep Fred turn-in'), 'quest logout');
    const after = await newSave(path, spunStamp, state => state.vars[SHEEP] === 22, 'quest');
    const receipt = sheepQuestWitness(before, spun, after, {
        gathered: production.gathered, spun: production.spun, shears: production.shears,
    }, bankStarterKit || bankFirst, heldWool, dukeTalisman);
    console.log(`RESULT ok ironman-sheep ${JSON.stringify(receipt)}`);
}

if (import.meta.main) {
    const [name, path, ...flags] = process.argv.slice(2);
    const allowed = new Set(['--bank-starter-kit', '--kit-banked', '--bank-first', '--duke-talisman']);
    const bankStarterKit = flags.includes('--bank-starter-kit');
    const kitBanked = flags.includes('--kit-banked');
    const bankFirst = flags.includes('--bank-first');
    const dukeTalisman = flags.includes('--duke-talisman');
    try {
        if (!name || !path || flags.some(f => !allowed.has(f)) || new Set(flags).size !== flags.length || [bankStarterKit, kitBanked, bankFirst].filter(Boolean).length > 1) {
            throw Error('usage: ironman-sheep-proof <bench-account> <save> [--bank-starter-kit|--kit-banked|--bank-first] [--duke-talisman]');
        }
        await prove(name, path, bankStarterKit, kitBanked, dukeTalisman, bankFirst);
    } catch (err) {
        console.error(`RESULT fail ironman-sheep ${String(err)}`);
        process.exitCode = 1;
    }
}
