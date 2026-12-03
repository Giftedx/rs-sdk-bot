// Standalone bench proof using one account and the engine's exact logout save between workers.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import { isLocalServer } from '../../packages/core/src/localserver';
import { readPracticeSave, waitPracticeSave, type PracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { runWool } from '../../packages/workers/src/gather/foraging';
import { openQuest } from '../generated/quest-lib';
import { runSheepShearer } from '../generated/quest-sheep';

const PACK = 93, WORN = 94, BANK = 95;
const SHEARS = 1735, WOOL = 1737, BALL = 1759, COINS = 995;
const SHEEP = 179, QP = 101, CRAFTING = 12;
const BALLS = 24, DEBIT = 20;
const SPIN_XP = 1500, QUEST_XP = 3750, REWARD_COINS = 60;

type Production = { gathered: number; spun: number; shears: string };
const pack = (save: PracticeSave) => save.inventories[PACK] ?? [];
const amount = (save: PracticeSave, id: number, container: number) =>
    (save.inventories[container] ?? []).reduce((n, item) => n + (item.id === id ? item.count : 0), 0);
const owned = (save: PracticeSave, id: number) => [PACK, WORN, BANK].reduce((n, container) => n + amount(save, id, container), 0);
const otherPack = (save: PracticeSave) => pack(save).filter(item => ![SHEARS, BALL, COINS].includes(item.id));
const rawCraftXp = (save: PracticeSave) => save.skills[CRAFTING]!.rawExperience;

function starterAssets(save: PracticeSave) {
    const counts = new Map<number, number>();
    for (const item of [...pack(save), ...(save.inventories[BANK] ?? [])]) {
        if (item.id === SHEARS || item.id === BALL) continue;
        counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
    }
    return Object.fromEntries(counts);
}

function requireFreshWoolEntry(save: PracticeSave) {
    assert.equal(owned(save, WOOL) + owned(save, BALL), 0, 'entry wool or balls already owned');
    assert.equal(save.vars[SHEEP] ?? 0, 0, 'entry quest already started');
}

function preserveSaveAssets(before: PracticeSave, after: PracticeSave, bankStarterKit = false) {
    if (bankStarterKit) {
        assert.deepEqual(starterAssets(after), starterAssets(before), 'owned starter kit');
    } else {
        assert.deepEqual(otherPack(after), otherPack(before), 'other pack assets');
        assert.deepEqual(after.inventories[BANK], before.inventories[BANK], 'bank assets');
    }
    assert.deepEqual(after.inventories[WORN], before.inventories[WORN], 'worn assets');
    assert.deepEqual(after.skills.filter(s => s.index !== CRAFTING), before.skills.filter(s => s.index !== CRAFTING), 'unrelated skills and HP');
}

export function sheepQuestWitness(before: PracticeSave, spun: PracticeSave, after: PracticeSave, production: Production, bankStarterKit = false) {
    requireFreshWoolEntry(before);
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
    preserveSaveAssets(before, spun, bankStarterKit);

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
    preserveSaveAssets(spun, after);
    return { ...production, debited, retained: BALLS - DEBIT, qp, spinXp: SPIN_XP, questXp: QUEST_XP, coins, varp: after.vars[SHEEP] };
}

async function newSave(path: string, stamp: number, ready: (save: PracticeSave) => boolean, label: string) {
    const saved = await waitPracticeSave(path, state => statSync(path).mtimeMs > stamp && ready(state));
    assert.ok(saved.matched, `${label} logout save unobserved (${saved.reads} reads, ${saved.lastError})`);
    return saved.save;
}

async function prove(name: string, path: string, bankStarterKit: boolean) {
    const root = resolve(import.meta.dir, '../..');
    assert.match(name, /^aiob[a-z0-9]+$/i, 'bench fixture account required');
    assert.equal(basename(path).toLowerCase(), `${name.toLowerCase()}.sav`, 'same-account fixture required');
    assert.equal(dirname(realpathSync(path)), realpathSync(resolve(root, 'vendor/rs-sdk/server/engine/data/players/main')), 'local engine save required');
    const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8'));
    assert.ok(isLocalServer(server), 'practice server required');
    const before = readPracticeSave(path);
    requireFreshWoolEntry(before);
    if (bankStarterKit) {
        assert.deepEqual(before.position, { x: 3092, z: 3243, level: 0 }, 'Cook checkpoint at Draynor bank');
        assert.equal(before.vars[29], 2, 'Cook quest completion');
    }
    const beforeStamp = statSync(path).mtimeMs;
    const gather = await openBot(name);
    const production = await (async () => {
        if (bankStarterKit) {
            const bank = await gather.bot.openBank();
            assert.ok(bank.success, `starter kit bank: ${bank.message}`);
            await depositPack(gather, item => /^(?:bread|shrimps|shears|bronze axe)$/i.test(item.name));
            assert.ok((await gather.bot.closeBank()).success, 'starter kit bank close');
        }
        return runWool(gather, { cap: 2200, questBalls: BALLS });
    })().catch(async (err: unknown) => {
        await settle([gather], false, String(err));
        throw err;
    });
    assert.ok(await settle([gather], production.ok, `sheep wool ${JSON.stringify(production)}`), 'wool worker and logout');
    const spun = await newSave(path, beforeStamp, state => amount(state, BALL, PACK) === BALLS, 'wool');

    const spunStamp = statSync(path).mtimeMs;
    const turnIn = await openBot(name);
    try {
        const q = await openQuest({ session: turnIn, keepAlive: true, cap: 400, burst: true });
        const result = await runSheepShearer(q);
        await q.end(result.ok && result.woolLeft === BALLS - DEBIT, `woolLeft=${result.woolLeft}`);
    } catch (err) {
        await settle([turnIn], false, String(err));
        throw err;
    }
    assert.ok(await settle([turnIn], true, 'sheep Fred turn-in'), 'quest logout');
    const after = await newSave(path, spunStamp, state => state.vars[SHEEP] === 22, 'quest');
    const receipt = sheepQuestWitness(before, spun, after, {
        gathered: production.gathered, spun: production.spun, shears: production.shears,
    }, bankStarterKit);
    console.log(`RESULT ok ironman-sheep ${JSON.stringify(receipt)}`);
}

if (import.meta.main) {
    const [name, path, mode, ...extra] = process.argv.slice(2);
    try {
        if (!name || !path || (mode && mode !== '--bank-starter-kit') || extra.length) {
            throw Error('usage: ironman-sheep-proof <bench-account> <save> [--bank-starter-kit]');
        }
        await prove(name, path, mode === '--bank-starter-kit');
    } catch (err) {
        console.error(`RESULT fail ironman-sheep ${String(err)}`);
        process.exitCode = 1;
    }
}
