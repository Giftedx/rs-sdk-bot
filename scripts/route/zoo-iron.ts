// Mining 99 for a strict account at the six Ardougne zoo iron rocks with the knife reset (planner row mine-zoo-iron).
// BANK_IRON=last keeps the final load after Digsite without intermediate bank trips. The knife cut sets the swing delay
// before the mining script reads the pickaxe rate (mining.rs2:76-79,200-204), so the bronze starter pickaxe mines as fast
// as rune here (hosted run 47657537329: 240/243/243 ticks for 75 ore against 241/239/239). BANK_IRON=1 banks every load.
// BANK_IRON=<count> banks loads until the bank holds the count with the final load, then drops the rest. A banked load costs
// its walk and bank visit (76 ticks). The same load costs the Smithing row 156 ticks, because it mines the ore again.
// The kit: a pickaxe, the knife (fletch-10-unlock takes it from its spawn) and one normal log, cut at a tree beside the
// rocks with any axe. What the pack lacks comes from the Ardougne south bank, the zoo site's bank.
// Usage: bun scripts/route/zoo-iron.ts <account> [level=99]
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { stoodIdle, waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { runBankedRotationMining, runMiningSession } from '../../packages/workers/src/gather/mining';
import { MINING_SITES } from '../../packages/workers/src/gather/mining-rotation';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';
import { AXES } from './fm-unlock';
import { IRON_ORE, PICKAXES, walk } from './smith-unlock';
import { countById } from '../../packages/core/src/inventory-count';

export const KNIFE = 946, NORMAL_LOG = 1511;
// An iron ore gives 35 Mining XP at the server's 25x (extra:mining-zoo-knife-99: 1,041 ores, 910,836 XP).
export const IRON_ORE_XP = 875;
// The rocks' stand tile in the bench cases (extra:mining-zoo-knife-*). Normal trees stand 5-6 tiles away
// (maps/m40_50.jm2 locs 1276 and 1278 at 2598,3238, 2608,3240 and 2597,3234).
export const ZOO_ROCKS = { x: 2603, z: 3234, level: 0 };
// The 9-rock site: the six zoo rocks and the three west of them. Alone the rotation waits for a zoo rock rather than
// walk west, so it mines like the 6-rock site (extra:mining-zoo9-knife-99 and extra:mining-zoo-knife-99, 3301/3301/3307
// ticks each). With rivals at the zoo rocks (live MoreHaggis plan-20: two rivals, 4.18 ticks an ore) the west rocks
// are three more rocks to take.
const SITE = MINING_SITES.find(t => t.key === 'ardougne-zoo-iron-9')!;
// The measured rate is 3.17 ticks an ore alone (six-rock respawn limit) and 5.0 with three rivals at the rocks (live
// NotHaggis plan-20). The rotation ends a run after 300 ticks with no ore, so the cap only has to bound a crowded run.
export const TICKS_PER_ORE_CAP = 8;
// The ore slots the drop keeps free: the ore lands, and the next one can land before the drop goes out.
export const ORE_SLOTS = 2;

// The iron ores that lift the Mining XP held to the level.
export const oresFor = (xp: number, level = 99) => Math.max(0, Math.ceil((xpForLevel(level) - xp) / IRON_ORE_XP));

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const owns = (s: Session, ids: readonly number[]) => ids.some(id => held(s, id) > 0) || s.sdk.getEquipment().some(e => ids.includes(e.id));
const miningXp = (s: Session) => s.sdk.getSkillXp('Mining') ?? 0;

// The kit items the pack and the worn items lack, best first in each list.
export function kitNeeds(owned: (ids: readonly number[]) => boolean, logs: number): (readonly number[])[] {
    const need: (readonly number[])[] = [];
    if (!owned(PICKAXES)) need.push(PICKAXES);
    if (!owned([KNIFE])) need.push([KNIFE]);
    if (logs === 0 && !owned(AXES)) need.push([...AXES].reverse());
    return need;
}

// Free pack slots the row needs: each kit item still to withdraw, the log when none is held, and the ore slots.
export const zooSlotsNeeded = (needs: number, logHeld: boolean) => needs + (logHeld ? 0 : 1) + ORE_SLOTS;

// A restart at the rocks holds the whole kit and some ore. Nothing else is in the pack, so the row skips the bank stop.
export function readyAtRocks(pack: readonly { id: number }[], needs: number): boolean {
    return needs === 0 && pack.some(i => i.id === NORMAL_LOG) && pack.length + ORE_SLOTS <= 28
        && pack.every(i => i.id === NORMAL_LOG || i.id === IRON_ORE || i.id === KNIFE || PICKAXES.includes(i.id) || AXES.includes(i.id));
}

async function takeKit(s: Session, clearPack: boolean) {
    const need = kitNeeds(ids => owns(s, ids), held(s, NORMAL_LOG));
    const slots = zooSlotsNeeded(need.length, held(s, NORMAL_LOG) > 0);
    const free = () => 28 - s.sdk.getInventory().length;
    if (!clearPack && need.length === 0 && free() >= slots) return;
    if (readyAtRocks(s.sdk.getInventory(), need.length)) return;
    await walk(s, SITE.bank, 'Ardougne south bank');
    if (!(await ensureBankOpen(s as any, { targetBank: SITE.bank, boundsRadius: 4 })).ok) throw Error('Ardougne south bank did not open');
    // Room for the kit, the log and the ore: bank what the mining does not use.
    if (clearPack || free() < slots) {
        await depositPack(s, i => PICKAXES.includes(i.id) || AXES.includes(i.id) || i.id === KNIFE || i.id === NORMAL_LOG);
        await waitUntil(s, () => free() >= slots, { timeoutTicks: 4 });
        if (free() < slots) throw Error(`pack has ${free()} free slots after the bank stop, the row needs ${slots}`);
    }
    for (const ids of need) {
        const rows = s.sdk.getState()?.bank?.items ?? [];
        const row = ids.map(id => rows.find(i => i.id === id)).find(Boolean);
        if (!row) throw Error(`no item of ${ids.join('/')} in the pack, the worn items or the bank`);
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error(`withdraw of ${row.id} refused`);
        await waitUntil(s, () => owns(s, ids), { timeoutTicks: 4 });
    }
    await s.bot.closeBank();
    console.log(`ZOO_IRON_KIT ${JSON.stringify({ took: need.map(ids => ids.find(id => owns(s, [id]))), pack: s.sdk.getInventory().length })}`);
}

// One normal log from the nearest tree beside the rocks; the level-up dialog of the first log is closed.
async function cutLog(s: Session) {
    if (held(s, NORMAL_LOG) > 0) return;
    const trees = () => (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => /^tree$/i.test(l.name) && l.distance <= 12 && (l as any).reachable !== false && l.optionsWithIndex.some(o => /chop/i.test(o.text)))
        .sort((a, b) => a.distance - b.distance);
    for (let tries = 0; tries < 8 && held(s, NORMAL_LOG) === 0; tries++) {
        if (s.sdk.getState()?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        const tree = trees()[0];
        if (!tree) throw Error('no normal tree within 12 tiles of the zoo rocks');
        const op = tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex;
        const hadDlg = Boolean(s.sdk.getDialog()?.isOpen);
        const sendTick = s.tick();
        const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op);
        if (!sent.success) throw Error(`chop refused at ${tree.x},${tree.z}: ${sent.message}`);
        const idle = stoodIdle(s);
        await waitUntil(s, st => held(s, NORMAL_LOG) > 0 || (Boolean(st.dialog?.isOpen) && (!hadDlg || s.tick() > sendTick)) || idle(), { timeoutTicks: 40 });
        console.log(`ZOO_IRON_LOG ${JSON.stringify({ tree: `${tree.x},${tree.z}`, logs: held(s, NORMAL_LOG) })}`);
    }
    if (held(s, NORMAL_LOG) === 0) throw Error('8 chops gave no normal log');
    const dlg = s.sdk.getDialog();
    if (dlg?.isOpen && !dlg.isWaiting) await s.direct({ type: 'closeModal', reason: 'SDK' });
}

/** What a pack holds at the end of the drop phase: 28 slots without the pickaxe, the knife, the log and the slot of the last cut. */
export const LAST_LOAD = 24;

/** The ores to bank before the drop phase: what the bank still lacks after the last load, and never more than Mining 99 needs. */
export const oresToBank = (want: number, banked: number, ores: number): number =>
    Math.max(0, Math.min(want - banked, ores) - LAST_LOAD);

/** The bank loads of BANK_IRON=<count>. The bank row says what an earlier try of this row left there. */
async function bankLoads(s: Session, want: number, ores: number): Promise<number> {
    await walk(s, SITE.bank, 'Ardougne south bank');
    if (!(await ensureBankOpen(s as any, { targetBank: SITE.bank, boundsRadius: 4 })).ok) throw Error('Ardougne south bank did not open');
    const stock = countById(s.sdk.getState()?.bank?.items, IRON_ORE);
    const target = oresToBank(want, stock, ores);
    console.log(`ZOO_IRON_BANK ${JSON.stringify({ want, stock, held: held(s, IRON_ORE), ores, target })}`);
    if (target === 0) return 0;
    const r = await runBankedRotationMining(s, { siteKey: SITE.key, targetOres: target, cap: 800 + target * 16, stop: () => false });
    if (!r.ok) throw Error(`zoo iron banked ${r.banked} of ${target} ores`);
    return r.banked;
}

export async function zooIron(s: Session, level = 99, bankIron: boolean | 'last' | number = false) {
    const start = s.tick(), xp0 = miningXp(s);
    let ores = oresFor(xp0, level);
    if (ores === 0) return { ok: true, mining: s.sdk.getSkill('Mining')?.baseLevel ?? 0, ores: 0, xp: 0, ticks: 0 };
    if (bankIron === true) {
        // bankedId excludes the opening deposit. Ore already in the pack
        // on a restart has already paid its Mining XP.
        const r = await runBankedRotationMining(s, {
            siteKey: SITE.key, bankedId: IRON_ORE, targetOres: ores, cap: 800 + ores * 10, stop: () => false,
        });
        const mining = s.sdk.getSkill('Mining')?.baseLevel ?? 0;
        return { ok: r.ok && mining >= level, mining, ores: r.mined, banked: r.banked, xp: miningXp(s) - xp0, ticks: s.tick() - start };
    }
    const last = bankIron !== false, all = ores;
    const loads = typeof bankIron === 'number' ? await bankLoads(s, bankIron, ores) : 0;
    if (loads > 0) ores = oresFor(miningXp(s), level);
    await takeKit(s, last && loads === 0);
    await walk(s, ZOO_ROCKS, 'Ardougne zoo iron rocks');
    await cutLog(s);
    const keep = [...PICKAXES, ...AXES, KNIFE, NORMAL_LOG].join(',');
    const r = await runMiningSession(s, normalizeGatherConfig({
        skill: 'mining', method: 'at-site', args: ['iron_rock_table', String(ores), String(ores * TICKS_PER_ORE_CAP + 300)],
        env: { MINING_ROTATE: '1', MINING_DROP: '1', MINING_SITE: SITE.key, MINING_KNIFE: '1', MINING_KEEP: keep, MINING_KEEP_LAST_LOAD: last ? '1' : '0', IDLE_TICKS: '300' },
    }), () => false);
    const lvl = s.sdk.getSkill('Mining')?.baseLevel ?? 0;
    console.log(`ZOO_IRON_MINE ${JSON.stringify({ ok: r.ok, ores, level: lvl, detail: String(r.detail ?? '').slice(0, 300) })}`);
    let banked = 0;
    if (last && r.ok && lvl >= level) {
        banked = held(s, IRON_ORE);
        if (!banked) throw Error('no iron in the last Mining load');
        await walk(s, SITE.bank, 'Ardougne south bank');
        if (!(await ensureBankOpen(s as any, { targetBank: SITE.bank, boundsRadius: 4 })).ok) throw Error('iron deposit bank did not open');
        const stock = () => countById(s.sdk.getState()?.bank?.items, IRON_ORE);
        const expected = stock() + banked;
        await depositPack(s, i => i.id !== IRON_ORE);
        if (!await waitUntil(s, () => stock() >= expected && held(s, IRON_ORE) === 0, { timeoutTicks: 5 })) throw Error('iron deposit unconfirmed');
        await s.bot.closeBank();
    }
    return { ok: r.ok && lvl >= level, mining: lvl, ores: all, banked: loads + banked, xp: miningXp(s) - xp0, ticks: s.tick() - start };
}

export function bankIronFromEnv(value: string | undefined): boolean | 'last' | number {
    if (value === undefined || value === '' || value === '0') return false;
    if (value === '1' || value === 'last') return value === '1' || 'last';
    const count = Number(value);
    if (!Number.isSafeInteger(count) || count <= LAST_LOAD) throw Error(`BANK_IRON is not 0, 1, last or a count above ${LAST_LOAD}: ${value}`);
    return count;
}

if (import.meta.main) {
    const [account, level = '99'] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/zoo-iron.ts <account> [level]'); process.exit(2); }
    const s = await openBot(account);
    try {
        const r = await zooIron(s, Number(level), bankIronFromEnv(process.env.BANK_IRON));
        const ok = await settle([s], r.ok, `zoo-iron ${JSON.stringify(r)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} zoo-iron ${JSON.stringify(r)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail zoo-iron ${String(err)}`);
        process.exitCode = 1;
    }
}
