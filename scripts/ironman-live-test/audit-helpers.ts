// Bank, quest point and inventory helpers that the strict Ironman stage modules share through the runner context.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { depositBatchFast, hasFastBankDirect, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { baseId } from '../../packages/core/src/obj-pack';
import { hasDirectChannel, tryDirectBankOpen, trySingleTickBankTurnaround } from '../../packages/workers/src/bank-artisan/burst';
import { questFlags, questJournalNames } from '../../packages/core/src/quest-status';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import type { openQuest } from '../../scripts/generated/quest-lib';

export type QuestCtx = Awaited<ReturnType<typeof openQuest>>;

const ROOT = resolve(import.meta.dir, '..', '..');
export const DISCREPANCIES_JSONL = process.env.DISCREPANCIES_FILE || join(ROOT, '.practice', 'ironman-live-test', 'discrepancies.jsonl');

const ITEMS_RAW = JSON.parse(readFileSync(join(ROOT, 'knowledge', 'items.json'), 'utf8')) as Array<{
    id: number;
    name: string;
    debugname: string;
    stackable?: boolean;
}>;
const BY_DEBUG = new Map<string, number>();
const BY_NAME = new Map<string, number[]>();
for (const item of ITEMS_RAW) {
    if (item.debugname) BY_DEBUG.set(item.debugname.toLowerCase(), item.id);
    if (item.name) {
        const key = item.name.toLowerCase();
        const arr = BY_NAME.get(key) ?? [];
        arr.push(item.id);
        BY_NAME.set(key, arr);
    }
}

export function itemId(debugOrName: string): number {
    const byDbg = BY_DEBUG.get(debugOrName.toLowerCase());
    if (byDbg !== undefined) return byDbg;
    const byName = BY_NAME.get(debugOrName.toLowerCase());
    if (byName && byName.length > 0) return byName[0]!;
    throw new Error(`Unknown item: ${debugOrName}`);
}

export interface Discrepancy {
    sweep: number;
    step: string;
    severity: 'bug' | 'detail' | 'route';
    guideClaim: string;
    observed: string;
    tick: number;
}

export function recordDiscrepancy(
    sweep: number,
    step: string,
    guideClaim: string,
    observed: string,
    severity: 'bug' | 'detail' | 'route' = 'detail',
    tick = -1,
): void {
    mkdirSync(dirname(DISCREPANCIES_JSONL), { recursive: true });
    const entry: Discrepancy = { sweep, step, severity, guideClaim, observed, tick };
    appendFileSync(DISCREPANCIES_JSONL, JSON.stringify(entry) + '\n');
    console.log(`[DISCREPANCY][S${sweep}][${severity}][t=${tick}] ${step}: guide="${guideClaim}" | observed="${observed}"`);
}

export interface Tracker {
    peakSlots: number;
    minHp: number;
    minPrayer: number;
    sample(): void;
}

export function attachTracker(q: QuestCtx): Tracker {
    const t: Tracker = {
        peakSlots: q.inv().length,
        minHp: q.hp(),
        minPrayer: q.s.sdk.getSkill('Prayer')?.level ?? 1,
        sample() {
            const slots = q.inv().length;
            if (slots > t.peakSlots) t.peakSlots = slots;
            const h = q.hp();
            if (h > 0 && h < t.minHp) t.minHp = h;
            const pr = q.s.sdk.getSkill('Prayer')?.level ?? 1;
            if (pr < t.minPrayer) t.minPrayer = pr;
        },
    };
    q.s.onTick(() => t.sample());
    return t;
}

export function skillLvl(q: QuestCtx, name: string): number {
    return q.s.sdk.getSkill(name)?.baseLevel ?? 1;
}

export function skillCur(q: QuestCtx, name: string): number {
    return q.s.sdk.getSkill(name)?.level ?? 1;
}

export function questStateOf(q: QuestCtx, questName: string): 'not started' | 'started' | 'complete' | 'unknown' {
    return questFlags(q.s.client)?.find(f => f.name.toLowerCase() === questName.toLowerCase())?.state ?? 'unknown';
}

export async function waitQuestState(
    q: QuestCtx,
    questName: string,
    expected: 'started' | 'complete',
    ticks = 25,
): Promise<boolean> {
    return await q.waitUntil(() => questStateOf(q, questName) === expected, ticks);
}

export async function ensureTutorialSkipped(q: QuestCtx, sweep: number): Promise<void> {
    const p = q.pos();
    if (!p) throw new Error('No player position after login');
    if (p.worldX < 3150 && p.worldZ < 3150) {
        console.log(`On Tutorial Island (${p.worldX},${p.worldZ},${p.level}); calling skipTutorial()...`);
        const res = await q.s.bot.skipTutorial({ randomizeAppearance: false });
        console.log(`skipTutorial result: ${JSON.stringify(res)}`);
        const ok = await q.waitUntil(() => {
            const cur = q.pos();
            return !!cur && cur.worldX >= 3215 && cur.worldZ >= 3215 && q.inv().length > 0;
        }, 40);
        if (!ok) {
            const cur = q.pos();
            throw new Error(`skipTutorial did not land in Lumbridge: at ${cur?.worldX},${cur?.worldZ},${cur?.level}`);
        }
        const landed = q.pos()!;
        if (landed.worldX !== 3222 || landed.worldZ !== 3222 || landed.level !== 0) {
            recordDiscrepancy(sweep, 'Tutorial Skip Spawn', '3222,3222,0', `${landed.worldX},${landed.worldZ},${landed.level}`, 'detail', q.T());
        }
    }
}

// Bank booths and chests only (pickNearestDirectBankLoc name rule). The direct path sends one OPLOC to a reachable
// booth within 14 tiles and lets the server route; bot.openBank first walks to 2 tiles, then interacts.
async function tryDirectOpenNearPlayer(q: QuestCtx): Promise<boolean> {
    if (!hasDirectChannel(q.s)) return false;
    const p = q.pos();
    if (!p) return false;
    try {
        return await tryDirectBankOpen(q.s, { x: p.worldX, z: p.worldZ, level: p.level }, {
            boundsRadius: 14,
            rangeRadius: 14,
            timeoutTicks: 15,
        });
    } catch {
        return false;
    }
}

export async function openBankChecked(q: QuestCtx): Promise<void> {
    if (q.st()?.bank?.isOpen) return;
    if (await tryDirectOpenNearPlayer(q)) return;
    if (q.st()?.bank?.isOpen) return;
    const res = await q.s.bot.openBank(15000);
    if (!res.success && !q.st()?.bank?.isOpen) {
        throw new Error(`openBank failed: ${res.message ?? res.reason ?? 'unknown'}`);
    }
    await q.waitUntil(() => !!q.st()?.bank?.isOpen, 15);
}

export async function closeBankChecked(q: QuestCtx): Promise<void> {
    if (!q.st()?.bank?.isOpen) return;
    await q.s.bot.closeBank(5000);
    await q.waitUntil(() => !q.st()?.bank?.isOpen, 10);
}

export async function depositAllExceptIds(q: QuestCtx, keepIds: ReadonlySet<number>): Promise<void> {
    await depositWhere(q, id => !keepIds.has(id));
}

async function depositWhere(q: QuestCtx, shouldDeposit: (id: number) => boolean): Promise<void> {
    await openBankChecked(q);
    const keepIds = { has: (id: number) => !shouldDeposit(id) };
    for (let pass = 0; pass < 3; pass++) {
        const inv = q.inv();
        const toDep = inv.filter(i => !keepIds.has(i.id));
        if (toDep.length === 0) break;
        const seen = new Set<number>();
        const reqs: { id: number; amount: number }[] = [];
        for (const item of toDep) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            reqs.push({ id: item.id, amount: -1 });
        }
        if (typeof q.waitUntil === 'function' && hasFastBankDirect(q.s)) {
            const batchRes = await depositBatchFast(q.s as any, reqs, (pred, t) => q.waitUntil(pred, t));
            if (batchRes.ok && q.inv().every(i => keepIds.has(i.id))) break;
        }
        for (const req of reqs) {
            const item = q.inv().find(i => i.id === req.id);
            if (!item) continue;
            const r = await q.s.bot.depositItem(item, -1);
            if (!r.success) {
                console.log(`WARN deposit ${item.name}(${item.id}): ${r.message ?? ''}`);
            }
            await waitTicks(q.s, 1);
        }
    }
}

export async function withdrawIds(q: QuestCtx, items: Array<{ id: number; amount: number }>): Promise<void> {
    await openBankChecked(q);
    const needed: Array<{ id: number; amount: number; expectedTotal: number }> = [];
    const bankItems: any[] = q.st()?.bank?.items ?? [];
    for (const { id, amount } of items) {
        const haveInv = q.cnt(id);
        const haveEq = (q.st()?.equipment ?? [])
            .filter((e: any) => e?.id === id)
            .reduce((a: number, e: any) => a + (e.count ?? 1), 0);
        const need = Math.max(0, amount - (haveInv + haveEq));
        if (need === 0) continue;
        const entry = bankItems.find(b => b.id === id);
        if (!entry || entry.count < need) {
            throw new Error(`Bank missing id=${id} x${need} (want total=${amount}, held=${haveInv + haveEq}, bank=${entry?.count ?? 0})`);
        }
        needed.push({ id, amount: need, expectedTotal: haveInv + need });
    }
    if (needed.length === 0) return;
    if (typeof q.waitUntil === 'function' && hasFastBankDirect(q.s)) {
        const batchRes = await withdrawBatchFast(
            q.s as any,
            needed.map(n => ({ id: n.id, amount: n.amount })),
            (pred, t) => q.waitUntil(pred, t),
            { timeoutTicks: 10 },
        );
        if (batchRes.ok && needed.every(n => q.cnt(n.id) >= n.expectedTotal)) return;
    }
    for (const { id, amount: need, expectedTotal } of needed) {
        const stillNeed = Math.max(0, expectedTotal - q.cnt(id));
        if (stillNeed === 0) continue;
        const entry = (q.st()?.bank?.items ?? []).find((b: any) => b.id === id);
        if (!entry || entry.count < stillNeed) {
            throw new Error(`Bank missing id=${id} x${stillNeed} (bank=${entry?.count ?? 0})`);
        }
        const r = await q.s.bot.withdrawItem(entry, stillNeed);
        if (!r.success) throw new Error(`withdraw id=${id} x${stillNeed} failed: ${r.message ?? ''}`);
        await q.waitUntil(() => q.cnt(id) >= expectedTotal, 10);
    }
}

const STACKABLE_IDS = new Set(ITEMS_RAW.filter(i => i.stackable).map(i => i.id));
function isStackableId(id: number): boolean {
    if (STACKABLE_IDS.has(id)) return true;
    try {
        return baseId(id) !== id; // banknotes stack
    } catch {
        return false;
    }
}

function equippedCount(q: QuestCtx, id: number): number {
    return (q.st()?.equipment ?? [])
        .filter((e: any) => e?.id === id)
        .reduce((a: number, e: any) => a + (e.count ?? 1), 0);
}

export interface BankTurnaroundOpts {
    /** Deposit every inventory item whose id is not in this set (depositAllExceptIds semantics). */
    depositAllExcept?: ReadonlySet<number>;
    /** Deposit all of each listed id that the inventory holds. */
    deposits?: readonly number[];
    /** withdrawIds semantics: amount is the total wanted in inventory plus equipment after the deposits. */
    withdraws: ReadonlyArray<{ id: number; amount: number }>;
    /** Close the bank at the end (closeBankChecked). */
    close: boolean;
}

/**
 * One bank visit: open, deposit, withdraw, optional close. When the bank opens and every deposit, withdraw and the
 * close fit in BANK_BATCH_MAX instant packets, all go in one tick (trySingleTickBankTurnaround). On any refusal or
 * failure it runs the step path: depositAllExceptIds / deposit ids, withdrawIds, closeBankChecked. The end state
 * matches the step path; the step path throws the same errors (for example a bank shortage).
 */
export async function bankTurnaround(q: QuestCtx, opts: BankTurnaroundOpts): Promise<'single-tick' | 'steps'> {
    await openBankChecked(q);
    const keep = opts.depositAllExcept;
    const explicit = new Set(opts.deposits ?? []);
    const shouldDeposit = (id: number) => explicit.has(id) || (keep !== undefined && !keep.has(id));
    const hasDeposits = keep !== undefined || explicit.size > 0;

    const runSteps = async (): Promise<'steps'> => {
        if (hasDeposits) await depositWhere(q, shouldDeposit);
        if (opts.withdraws.length > 0) await withdrawIds(q, [...opts.withdraws]);
        if (opts.close) await closeBankChecked(q);
        return 'steps';
    };

    const st = q.st();
    if (!hasDirectChannel(q.s) || !st?.bank?.isOpen || st.bank.noteMode === true) return await runSteps();
    const depositIds: number[] = [];
    for (const row of q.inv()) {
        if (shouldDeposit(row.id) && !depositIds.includes(row.id)) depositIds.push(row.id);
    }
    // trySingleTickBankTurnaround never deposits coins; the step path does.
    if (depositIds.includes(995)) return await runSteps();
    const depSet = new Set(depositIds);
    const withdraws: { id: number; amount: number }[] = [];
    for (const { id, amount } of opts.withdraws) {
        // A deposited id leaves the inventory first, so only equipment counts as held (withdrawIds after deposit).
        const held = equippedCount(q, id) + (depSet.has(id) ? 0 : q.cnt(id));
        const need = Math.max(0, amount - held);
        if (need > 0) withdraws.push({ id, amount: need });
    }
    let res: 'ok' | 'fallback' | 'failed';
    try {
        res = await trySingleTickBankTurnaround(q.s, {
            depositIds,
            withdraws,
            closeBank: opts.close,
            isStackable: isStackableId,
            timeoutTicks: 8,
        });
    } catch {
        res = 'failed';
    }
    if (res !== 'ok') return await runSteps();
    for (const { id, amount } of opts.withdraws) {
        if (q.cnt(id) + equippedCount(q, id) < amount) return await runSteps();
    }
    if (q.inv().some(i => shouldDeposit(i.id) && !opts.withdraws.some(w => w.id === i.id))) return await runSteps();
    return 'single-tick';
}

export async function buyChecked(
    q: QuestCtx,
    sweep: number,
    step: string,
    npcPattern: RegExp,
    buys: Array<{ nameOrRe: string | RegExp; id: number; amount: number; expectedMaxTotalGp?: number }>,
): Promise<number> {
    const liveShopWait = process.env.LIVE_SHOP_WAIT === '1';
    const openOrReopen = async () => {
        if (q.st()?.shop?.isOpen) return;
        const shopRes = await q.s.bot.openShop(npcPattern);
        if (!shopRes.success && !q.st()?.shop?.isOpen) {
            throw new Error(`openShop ${npcPattern} failed: ${shopRes.message ?? shopRes.reason ?? ''}`);
        }
        await q.waitUntil(() => !!q.st()?.shop?.isOpen, 15);
    };
    await openOrReopen();
    const gpBefore = q.cnt(995);
    for (const b of buys) {
        let remaining = b.amount;
        let waitedTicks = 0;
        const maxWaitTicks = 150;
        const itemMeta = ITEMS_RAW.find(i => i.id === b.id);
        while (remaining > 0) {
            await openOrReopen();
            const shopItems: any[] = q.st()?.shop?.shopItems ?? [];
            const found = shopItems.find(i => i.id === b.id)
                ?? shopItems.find(i => (typeof b.nameOrRe === 'string' ? i.name.toLowerCase() === b.nameOrRe.toLowerCase() : b.nameOrRe.test(i.name)));
            const available = found?.count ?? 0;
            if (q.inv().length >= 28 && (!itemMeta?.stackable || !q.has(b.id))) {
                throw new Error(`Insufficient inventory space to buy ${b.nameOrRe} (id=${b.id}, slots=${q.inv().length}/28)`);
            }
            if (!found || available <= 0) {
                if (!liveShopWait || waitedTicks >= maxWaitTicks) {
                    recordDiscrepancy(sweep, step, `${b.nameOrRe} x${b.amount} in stock`, `stock=${available} id=${found?.id ?? 'none'} (remaining=${remaining})`, 'bug', q.T());
                    throw new Error(`Shop ${npcPattern} short on ${b.nameOrRe} (want ${remaining}, stock ${available})`);
                }
                if (q.st()?.shop?.isOpen) {
                    await q.s.bot.closeShop(5000).catch(() => {});
                    await q.waitUntil(() => !q.st()?.shop?.isOpen, 5);
                }
                await waitTicks(q.s, 10);
                waitedTicks += 10;
                continue;
            }
            if (!liveShopWait && available < remaining) {
                recordDiscrepancy(sweep, step, `${b.nameOrRe} x${b.amount} in stock`, `stock=${available} id=${found.id}`, 'bug', q.T());
                throw new Error(`Shop ${npcPattern} short on ${b.nameOrRe} (want ${remaining}, stock ${available})`);
            }
            const buyNow = Math.min(remaining, available);
            const beforeCnt = q.cnt(b.id);
            const res = await q.s.bot.buyFromShop(found, buyNow);
            if (!res.success) {
                if (!liveShopWait || waitedTicks >= maxWaitTicks) {
                    recordDiscrepancy(sweep, step, `buy ${b.nameOrRe} x${buyNow}`, `failed: ${res.reason ?? res.message}`, 'bug', q.T());
                    throw new Error(`buyFromShop ${b.nameOrRe} failed: ${res.reason ?? res.message}`);
                }
                await waitTicks(q.s, 5);
                waitedTicks += 5;
                continue;
            }
            await q.waitUntil(() => q.cnt(b.id) >= beforeCnt + buyNow, 10);
            const got = Math.max(0, q.cnt(b.id) - beforeCnt);
            remaining -= got;
            if (remaining > 0) {
                if (waitedTicks >= maxWaitTicks) {
                    recordDiscrepancy(sweep, step, `${b.nameOrRe} x${b.amount} in stock`, `stock=${available} id=${found.id} (remaining=${remaining})`, 'bug', q.T());
                    throw new Error(`Shop ${npcPattern} short on ${b.nameOrRe} (want ${remaining} more, waited ${waitedTicks}t)`);
                }
                await waitTicks(q.s, 5);
                waitedTicks += 5;
            }
        }
    }
    await q.s.bot.closeShop(5000);
    await q.waitUntil(() => !q.st()?.shop?.isOpen, 10);
    const spent = gpBefore - q.cnt(995);
    for (const b of buys) {
        if (b.expectedMaxTotalGp !== undefined && buys.length === 1 && spent > b.expectedMaxTotalGp) {
            recordDiscrepancy(sweep, step, `cost <= ${b.expectedMaxTotalGp} gp`, `spent ${spent} gp`, 'detail', q.T());
        }
    }
    return spent;
}

const EQUIPPED_ID_ALIASES: Readonly<Record<number, readonly number[]>> = {
    88: [88, 89], // ikov_bootsoflightness -> ikov_bootsoflightnessworn in P2P (equip.rs2:453)
    89: [88, 89],
};

export async function equipById(q: QuestCtx, id: number): Promise<void> {
    const acceptedIds = EQUIPPED_ID_ALIASES[id] ?? [id];
    const isWorn = () => q.s.sdk.getEquipment().some((e: any) => acceptedIds.includes(e.id));
    if (isWorn()) return;
    const item = q.inv().find((i: any) => i.id === id);
    if (!item) throw new Error(`equipById missing id=${id} in inventory`);
    await q.s.bot.equipItem(item);
    if (!await q.waitUntil(isWorn, 10)) {
        throw new Error(`equipById id=${id} not observed worn`);
    }
}

export async function dropAllId(q: QuestCtx, id: number): Promise<void> {
    for (let i = 0; i < 30 && q.has(id); i++) {
        const item = q.inv().find((x: any) => x.id === id);
        if (!item) break;
        await q.s.bot.dropItem(item);
        await waitTicks(q.s, 1);
    }
}

export function sumQp(q: QuestCtx): { qp: number; completed: string[]; started: string[] } {
    const flags = questFlags(q.s.client) ?? [];
    const completed = flags.filter(f => f.state === 'complete').map(f => f.name);
    const started = flags.filter(f => f.state === 'started').map(f => f.name);
    const questsJson = JSON.parse(readFileSync(join(ROOT, 'knowledge', 'quests.json'), 'utf8')) as Array<{ folder: string; questPoints: number }>;
    const folderToQp = new Map(questsJson.map(e => [e.folder, e.questPoints]));
    const journalMap = questJournalNames(ROOT);
    const nameToQp = new Map<string, number>();
    for (const [folder, jName] of journalMap.entries()) {
        const val = folderToQp.get(folder);
        if (typeof val === 'number') nameToQp.set(jName.toLowerCase(), val);
    }
    let qp = 0;
    for (const name of completed) qp += nameToQp.get(name.toLowerCase()) ?? 0;
    return { qp, completed, started };
}

export interface CheckpointSpec {
    expectedQp: number;
    expectedCompleted: readonly string[];
    expectedStarted: readonly string[];
    expectedMinLevels: Record<string, number>;
    maxExitSlots?: number;
}

export function logCheckpoint(q: QuestCtx, sweep: number, tracker: Tracker, spec: CheckpointSpec): void {
    const { qp, completed, started } = sumQp(q);
    const skills = Object.fromEntries(
        ['Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Runecraft']
            .map(s => [s, { level: skillLvl(q, s), xp: q.xp(s) }]),
    );
    const invSummary = q.inv().map((i: any) => `${i.name}(${i.id})x${i.count}`);
    console.log(`CHECKPOINT_S${sweep} ${JSON.stringify({
        tick: q.T(),
        qp,
        completedCount: completed.length,
        completed,
        started,
        invCount: q.inv().length,
        peakSlots: tracker.peakSlots,
        minHp: tracker.minHp,
        minPrayer: tracker.minPrayer,
        coins: q.cnt(995),
        skills: Object.fromEntries(Object.entries(skills).filter(([, v]) => v.xp > 0 || v.level > 1)),
        inv: invSummary,
    })}`);

    if (qp !== spec.expectedQp) {
        recordDiscrepancy(sweep, `Sweep ${sweep} Exit QP`, `${spec.expectedQp} QP`, `${qp} QP`, 'bug', q.T());
    }
    const compSet = new Set(completed.map(s => s.toLowerCase()));
    for (const req of spec.expectedCompleted) {
        if (!compSet.has(req.toLowerCase())) {
            recordDiscrepancy(sweep, `Sweep ${sweep} Completed`, req, `NOT complete (started=${started.includes(req)})`, 'bug', q.T());
        }
    }
    const startSet = new Set(started.map(s => s.toLowerCase()));
    for (const req of spec.expectedStarted) {
        if (!startSet.has(req.toLowerCase()) && !compSet.has(req.toLowerCase())) {
            recordDiscrepancy(sweep, `Sweep ${sweep} Started`, req, `NOT started`, 'bug', q.T());
        }
    }
    for (const [skill, minLvl] of Object.entries(spec.expectedMinLevels)) {
        const obs = skillLvl(q, skill);
        if (obs !== minLvl) {
            recordDiscrepancy(
                sweep,
                `Sweep ${sweep} Exit Level ${skill}`,
                `Lvl ${minLvl}`,
                `Lvl ${obs} (${q.xp(skill)} XP)`,
                obs < minLvl ? 'bug' : 'detail',
                q.T(),
            );
        }
    }
    if (spec.maxExitSlots !== undefined && q.inv().length > spec.maxExitSlots) {
        recordDiscrepancy(sweep, `Sweep ${sweep} Exit Slots`, `<= ${spec.maxExitSlots}`, `${q.inv().length}/28`, 'detail', q.T());
    }
    if (!existsSync(DISCREPANCIES_JSONL)) {
        mkdirSync(dirname(DISCREPANCIES_JSONL), { recursive: true });
    }
}
