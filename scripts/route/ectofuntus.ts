// Worship bones at the Ectofuntus (packages/workers/src/gather/ectofuntus.ts): four times the Prayer XP of the burial.
// The way starts in Morytania. The Canifis bank gives the bones, the pots and the buckets, and Fidelio's shop in Canifis the
// buckets that the bank does not hold: before the bank with coins in the pack, else after it. The slime pool lies three floors below the temple, and the bone grinder stands one floor above it. The script
// ends beside the Ectofuntus with the runes of a Varrock Teleport in the pack (morytania-prep.ts exit casts it).
// Usage: bun scripts/route/ectofuntus.ts <account> [prayer level] [CAP=<ticks>] [PENDING_XP=quests|<xp>]
// Bench cases: extra:ectofuntus-bones (after Mort'ton), extra:ectofuntus-bones-no-coins, extra:ectofuntus-bones-nine (a second cellar
// trip or the shop), extra:ectofuntus-bones-in-cellar (a resume). extra:mortton-ectofuntus-before is the place in the plan,
// 417 to 517 ticks more than extra:mortton-ectofuntus-none, and extra:mortton-ectofuntus-after 565 to 586 more.
// PENDING_XP: the Prayer XP still to come, which needs no bone. `quests` reads it from the quest journal.
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { questFlags } from '../../packages/core/src/quest-status';
import { pendingQuestPrayerXp } from '../../packages/core/src/prayer-bones';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { atEctofuntus, ectoKit, BUCKET, ECTO_BONES, ECTO_LOADS, ECTO_POTS, ectoMove, ectoPlace, POT, SLIME, worshipMove, type EctoMove } from '../../packages/workers/src/gather/ectofuntus';
import { bankCounts, buyFromNpcShop, depositAllExcept, findNearestNpc, fromBank, openBankChecked, prepHandle, withdrawIdsChecked, type QuestPrepHandle } from '../../packages/workers/src/quest/prep-utils';
import { CANIFIS_BANK, crossMortMyreGateNorth, inMorytania, reachCanifisBank, reachStart } from '../../packages/workers/src/quest/sweep-travel';
import { openQuest } from '../generated/quest-lib';

const COINS = 995;
/** Fidelio's general store keeps three pots and two buckets, a few coins each. */
const FIDELIO = { x: 3475, z: 3496, level: 0, tol: 3 }, FIDELIO_POTS = 3, FIDELIO_BUCKETS = 2;
export const SHOP_COINS = 50;
const VARROCK_RUNES = [{ id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 554, amount: 1 }];
/** Beside the trapdoor (3653,3519) in the temple. */
const TEMPLE = { x: 3654, z: 3519, level: 0, tol: 2 };
const TRAPDOOR = 5267, TRAPDOOR_OPEN = 5268, CELLAR_LADDER = 5264, CELLAR_UP = 5262, CELLAR_DOWN = 5263;
const TOWER_UP = 5280, TOWER_DOWN = 5281, ECTOFUNTUS = 5282, GRINDER = 5284;
/** bone_grinder.rs2: the wind holds the player for its animation. */
const WIND_TICKS = 3;
const TRIES = 6;
const GHOSTSPEAK = 552, GHOSTSPEAK_NAME = /^(ghostspeak amulet|amulet of ghostspeak)$/i, ECTOTOKEN = 4278;
/** Worships until the disciples must pay out their tokens. */
const TOKEN_WORSHIPS = 12;
/** The tiles beside the stairs of each cellar floor (knowledge/shortcuts.json ahoy_cavern_stairs). */
const DOWN_STANDS: Readonly<Record<number, { x: number; z: number }>> = { 3: { x: 3691, z: 9886 }, 2: { x: 3672, z: 9886 }, 1: { x: 3686, z: 9886 } };
const UP_STANDS: Readonly<Record<number, { x: number; z: number }>> = { 0: { x: 3683, z: 9888 }, 1: { x: 3675, z: 9888 }, 2: { x: 3688, z: 9888 } };
const LADDER_STAND = { x: 3669, z: 9888 };

export async function buyAtFidelio(q: QuestPrepHandle): Promise<void> {
    await q.travel('to Fidelio', FIDELIO);
    await buyFromNpcShop(q, /^fidelio$/i, [
        { id: BUCKET, pattern: /^bucket$/i, wantTotal: Math.min(ECTO_LOADS - q.cnt(SLIME), q.cnt(BUCKET) + FIDELIO_BUCKETS) },
        { id: POT, pattern: /^pot$/i, wantTotal: Math.min(ECTO_POTS, q.cnt(POT) + FIDELIO_POTS) },
    ]);
}

/** The shelf of Fidelio costs a few coins, so a visit takes all of it. */
async function kitAtCanifis(q: QuestPrepHandle, shortXp: number): Promise<boolean> {
    const s = q.s, here = q.pos()!;
    if (!inMorytania(here)) await reachStart(s, await getWorld(), CANIFIS_BANK);
    const free = 28 - q.inv().length;
    if (q.cnt(COINS) >= SHOP_COINS && free >= FIDELIO_POTS + FIDELIO_BUCKETS && q.pos()!.worldX < CANIFIS_BANK.x) {
        const gate = await crossMortMyreGateNorth(s);
        if (!gate.ok) await q.fail(`Mort Myre gate: ${gate.detail}`);
        await buyAtFidelio(q);
    }
    const at = await reachCanifisBank(s);
    if (!at.ok) await q.fail(`Canifis bank: ${at.detail}`);
    await openBankChecked(q, 'Canifis bank', CANIFIS_BANK);
    await depositAllExcept(q, new Set());
    const bank = bankCounts(s), count = (id: number) => bank[id] ?? 0;
    const { take, worships, ...kit } = ectoKit(shortXp, count);
    const runes = VARROCK_RUNES.every(r => count(r.id) >= r.amount) ? VARROCK_RUNES : [];
    // One bucket short is a second way down to the pool and up again, about 125 ticks. The shop is 40 tiles behind the bank.
    const shop = kit.shop && count(COINS) >= SHOP_COINS;
    console.log(`ECTO_KIT ${JSON.stringify({ shortXp, take, worships, shop, ready: kit.ready, teleport: runes.length > 0 })}`);
    if (!kit.ready && !shop) return false;
    const amulet = count(GHOSTSPEAK) > 0 && shortXp > TOKEN_WORSHIPS * ECTO_BONES[0]!.xp ? [{ id: GHOSTSPEAK, amount: 1 }] : [];
    await withdrawIdsChecked(q, [...take, ...runes, ...amulet, ...(shop ? [{ id: COINS, amount: SHOP_COINS }] : [])]);
    if (shop) await fromBank(q, () => buyAtFidelio(q));
    await fromBank(q, () => q.travel('to the Ectofuntus', TEMPLE));
    return true;
}

/** One click on the stairs, the ladder or the trapdoor of `ids`, until the player stands on the other floor. The stairs of a
 *  cellar floor lie 9 to 19 tiles apart, out of sight of each other, so the walk to `stand` comes first. */
async function climb(q: QuestPrepHandle, label: string, ids: readonly number[], arrived: () => boolean, stand?: { x: number; z: number }): Promise<void> {
    for (let i = 0; i < TRIES && !arrived(); i++) {
        await q.guard(label);
        const find = () => q.findLoc((l: any) => ids.includes(l.id));
        const loc = find();
        if (!loc) {
            if (stand) await q.s.direct({ type: 'walkTo', x: stand.x, z: stand.z, running: true, reason: 'SDK' });
            await q.waitUntil(() => !!find(), stand ? 15 : 1);
            continue;
        }
        const opening = loc.id === TRAPDOOR;
        await q.opLoc(loc, 1);
        await q.waitUntil(() => arrived() || (opening && !!q.findLoc((l: any) => l.id === TRAPDOOR_OPEN)), (loc.distance ?? 10) + 6);
        if (opening) i--;
    }
    if (!arrived()) await q.fail(`ectofuntus: no way ${label}`);
}

async function toCellar(q: QuestPrepHandle): Promise<void> {
    const below = (level: number) => () => q.pos()!.worldZ > 6_400 && q.lvl() <= level;
    if (q.pos()!.worldZ < 6_400) await climb(q, 'down the trapdoor', [TRAPDOOR, TRAPDOOR_OPEN], below(3));
    while (q.lvl() > 0) await climb(q, 'down the cellar stairs', [CELLAR_DOWN], below(q.lvl() - 1), DOWN_STANDS[q.lvl()]);
}

async function toGround(q: QuestPrepHandle): Promise<void> {
    if (q.pos()!.worldZ < 6_400) return climb(q, 'down the tower stairs', [TOWER_DOWN], () => q.lvl() === 0);
    while (q.lvl() < 3) {
        const level = q.lvl();
        await climb(q, 'up the cellar stairs', [CELLAR_UP], () => q.lvl() > level, UP_STANDS[level]);
    }
    await climb(q, 'up the cellar ladder', [CELLAR_LADDER], () => q.pos()!.worldZ < 6_400, LADDER_STAND);
}

/** One bone through the grinder. A bone that a stopped run left in it comes out first. */
async function grind(q: QuestPrepHandle): Promise<boolean> {
    const meals = () => ECTO_BONES.reduce((n, b) => n + q.cnt(b.meal), 0), before = meals();
    const bone = ECTO_BONES.find(b => q.has(b.bone))!.bone, had = q.cnt(bone);
    const machine = () => q.findLoc((l: any) => l.id === GRINDER);
    if (!machine()) { await q.waitTicks(1); return false; }
    await q.useOnLoc(bone, machine());
    await q.waitUntil(() => q.cnt(bone) < had, 8);
    await q.opLoc(machine(), q.opIndex(machine(), /^wind$/i));
    await q.waitTicks(WIND_TICKS);
    await q.opLoc(machine(), q.opIndex(machine(), /^empty$/i));
    return q.waitUntil(() => meals() > before, 6);
}

async function change(q: QuestPrepHandle, id: number, act: () => Promise<unknown>, ticks: number): Promise<boolean> {
    const had = q.cnt(id);
    await act();
    return q.waitUntil(() => q.cnt(id) !== had, ticks);
}

/** Ectofuntus.rs2 takes no more bones while 60 tokens (12 worships) wait. A ghost disciple beside it pays them out to a player
 *  with the amulet of ghostspeak. */
async function collectTokens(q: QuestPrepHandle): Promise<void> {
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    if (q.has(GHOSTSPEAK)) await q.s.bot.equipItem(GHOSTSPEAK_NAME);
    const had = q.cnt(ECTOTOKEN), ghost = findNearestNpc(q, (n: any) => /^ghost disciple$/i.test(n.name ?? ''));
    if (!ghost) return;
    await q.talkTo(ghost);
    await q.waitUntil(() => q.dialogOpen(), 12);
    await (q as unknown as Pick<Awaited<ReturnType<typeof openQuest>>, 'converse'>).converse([], () => q.cnt(ECTOTOKEN) > had && !q.dialogOpen(), 12);
    console.log(`ECTO_TOKENS ${q.cnt(ECTOTOKEN)}`);
}

/** Plays one move of ectoMove or worshipMove. False: it had no effect. */
export async function ectoAct(q: QuestPrepHandle, move: EctoMove): Promise<boolean> {
    if (move === 'to-cellar') await toCellar(q);
    else if (move === 'to-ground') await toGround(q);
    else if (move === 'to-loft') await climb(q, 'up the tower stairs', [TOWER_UP], () => q.lvl() === 1);
    else if (move === 'fill') {
        const pool = q.findLoc((l: any) => /^pool of slime$/i.test(l.name ?? ''));
        return !!pool && change(q, SLIME, () => q.useOnLoc(BUCKET, pool), 6);
    } else if (move === 'grind') return grind(q);
    else if (move === 'worship') {
        const loc = q.findLoc((l: any) => l.id === ECTOFUNTUS), had = q.cnt(SLIME);
        if (!loc) return false;
        await q.opLoc(loc, 1);
        const full = () => /isn't room/i.test(JSON.stringify(q.st()?.dialog ?? ''));
        await q.waitUntil(() => q.cnt(SLIME) !== had || full(), 12);
        if (q.cnt(SLIME) !== had) return true;
        if (full()) await collectTokens(q);
        return false;
    }
    return true;
}

/** `worships` worships with the pack, which keeps `spare` full buckets. Returns the worships that were played. */
export async function worshipWithPack(q: QuestPrepHandle, worships: number, spare = 0): Promise<{ played: number; stop: string }> {
    for (let played = 0, failed = 0; ;) {
        await q.guard('ectofuntus');
        const move = worshipMove(ectoPlace(q.pos()!), id => q.cnt(id), worships - played, spare);
        if (move === 'done' || move === 'no-pot' || move === 'no-bucket') return { played, stop: move };
        const ok = await ectoAct(q, move);
        if (ok && move === 'worship') played++;
        failed = ok ? 0 : failed + 1;
        if (!ok) await q.waitTicks(1);
        if (failed > TRIES) await q.fail(`ectofuntus: stuck ${move}`);
    }
}

export async function runEctofuntus(account: string, level = 99, cap = 2_500, pending: 'quests' | number = 0): Promise<void> {
    const s = await openBot(account);
    const start = s.tick(), startXp = s.sdk.getSkillXp('Prayer') ?? 0;
    const pendingXp = () => (pending === 'quests' ? pendingQuestPrayerXp(questFlags(s.client)) : pending);
    const short = () => xpForLevel(level) - (s.sdk.getSkillXp('Prayer') ?? 0) - pendingXp();
    const done = { worships: 0, buried: 0, stop: '' };
    const at: Record<string, number> = {};
    const q = prepHandle(await openQuest({ session: s, ownsSession: false, name: account, cap: cap + 200, eatAt: 40 }));
    try {
        // The server colours the journal after the login. Read before that, each quest counts as open and no bone is short.
        if (pending === 'quests') await q.waitUntil(() => (questFlags(s.client) ?? []).some(f => f.state === 'complete'), 10);
        const held = (id: number) => q.cnt(id);
        const ready = atEctofuntus(q.pos()!) && ECTO_BONES.some(b => held(b.meal) + held(b.bone) > 0) && held(SLIME) + held(BUCKET) > 0;
        if (short() <= 0) done.stop = 'target';
        else if (!ready && !await kitAtCanifis(q, short())) done.stop = 'no kit';
        at.temple = s.tick() - start;
        for (let failed = 0; !done.stop;) {
            await q.guard('ectofuntus');
            if (s.tick() - start > cap) { done.stop = 'cap'; break; }
            const move = ectoMove(ectoPlace(q.pos()!), held, short());
            let ok = true;
            if (move !== 'bury' && move !== 'done' && move !== 'no-pot' && move !== 'no-bucket') {
                ok = await ectoAct(q, move);
                if (move === 'to-cellar') at.pool ??= s.tick() - start;
                else if (move === 'to-ground') at.up ??= s.tick() - start;
                else if (move === 'to-loft') at.loft ??= s.tick() - start;
                else if (move === 'grind') at.ground = s.tick() - start;
                else if (move === 'worship' && ok) done.worships++;
            } else if (move === 'bury') {
                const bone = [...ECTO_BONES].map(b => q.inv().find(i => i.id === b.bone)).find(Boolean)!;
                ok = await change(q, bone.id, () => s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: bone.optionsWithIndex?.find(o => /^bury$/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' }), 4);
                if (ok) done.buried++;
            } else done.stop = move === 'done' ? 'target' : move;
            failed = ok ? 0 : failed + 1;
            if (!ok) await q.waitTicks(1);
            if (failed > TRIES) done.stop = `stuck ${move}`;
        }
    } catch (e) {
        done.stop = String(e).slice(0, 300);
    } finally {
        await (q as unknown as { dispose: () => Promise<void> }).dispose();
    }
    // A short kit is no failure: the bones that are left are buried in the row that finishes Prayer.
    const ok = ['target', 'no kit', 'no-pot', 'no-bucket'].includes(done.stop);
    await finish([s], ok, `ectofuntus ${JSON.stringify({ ...done, gained: (s.sdk.getSkillXp('Prayer') ?? 0) - startXp, shortXp: Math.max(0, short()), at, ticks: s.tick() - start })}`);
}

if (import.meta.main) {
    const [account, ...rest] = process.argv.slice(2);
    // A step text puts its settings into the environment, a command line into the arguments.
    const setting = (name: string) => rest.find(a => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? process.env[name];
    const level = rest.find(a => /^\d+$/.test(a)), pending = setting('PENDING_XP');
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/ectofuntus.ts <account> [prayer level] [CAP=<ticks>] [PENDING_XP=quests|<xp>]');
        process.exit(2);
    }
    await runEctofuntus(account, level ? Number(level) : 99, Number(setting('CAP') ?? 2_500), pending === 'quests' ? 'quests' : Number(pending ?? 0));
}
