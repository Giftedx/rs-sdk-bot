// Offline audit of the Ironman plan stages that an account has not passed yet. It finds waste in code before the
// account reaches a stage: other sources of each item a stage farms, makes or buys (drop tables, shops, the run's own
// kills), the pickup filters of the run's fights, the owned kit against the worn kit, the live logged-in ticks of the
// passed stages against the planner, the bench start of each stage against the live account, and the dead XP of each
// open row (XP on a skill already at 99, or QP only, while many boards are open).
// Usage: bun tools/ironman-stage-audit.ts [--account <name>] [--root <checkout>] [--from <stage index>] [--no-write]
// Reads the main checkout's .practice (receipts, stage logs, the status file) and the game data under knowledge/.
// Writes .practice/live/ironman-stage-audit/<account>.json, which tools/now.ts shows on its alerts line.
// Static imports stay light: tools/now.ts imports readStageAudits and stageAuditAlert from this file.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { countById } from '../packages/core/src/inventory-count';
import { runsInPlay } from '../packages/core/src/needs';
import type { Race, RaceRun } from '../packages/planner/src/race-splits';
import publicHiscores from '../packages/planner/src/public-hiscores.json';

export type Check = 'source' | 'pickup' | 'kit' | 'ticks' | 'bench' | 'deadxp';
/** waste: the run loses ticks as planned. lever: a plan or order change can save ticks. info: a fact to weigh. */
export type Severity = 'waste' | 'lever' | 'info';
export interface Finding { check: Check; severity: Severity; stage: string; text: string; evidence: string }

export const findingLine = (f: Finding): string => `AUDIT ${f.severity} ${f.check} ${f.stage} ${f.text} [${f.evidence}]`;

export function summaryLine(account: string, stages: number, findings: readonly Finding[]): string {
    const n = (s: Severity) => findings.filter(f => f.severity === s).length;
    const top = [...new Set(findings.filter(f => f.severity === 'waste').map(f => `${f.check}:${f.stage}`))].slice(0, 3);
    return `IRONMAN_STAGE_AUDIT account=${account} stages=${stages} waste=${n('waste')} lever=${n('lever')} info=${n('info')}`
        + (top.length ? ` top=${top.join(',')}` : '');
}

// ---------------------------------------------------------------------------------------------------------------
// Items of a stage

export interface ItemRef { id: number; name: string; debugname: string }
export interface ItemIndex { byId(id: number): ItemRef | undefined; byName(name: string): ItemRef | undefined; matching(re: RegExp): ItemRef[] }

/** Looks items up by id, by name (any case) and by pattern. A name with more ids (a noted copy) takes the lowest id. */
export function itemIndex(items: readonly ItemRef[]): ItemIndex {
    const ids = new Map(items.map(i => [i.id, i]));
    const names = new Map<string, ItemRef>();
    for (const i of [...items].sort((a, b) => a.id - b.id)) if (!names.has(i.name.toLowerCase())) names.set(i.name.toLowerCase(), i);
    return {
        byId: id => ids.get(id),
        byName: name => names.get(name.trim().toLowerCase()),
        matching: re => [...names.values()].filter(i => re.test(i.name)),
    };
}

export type ItemRole = 'farms' | 'makes' | 'consumes' | 'buys';
export interface StageItem { item: ItemRef; role: ItemRole; step: number; shop?: string }
export interface StepLike { text: string; skipIfOwnedIds?: readonly number[]; needsOwnedId?: number }

/**
 * The items of a stage: `items` (the stage outputs) and each UNTIL_ITEM it farms, the skipIfOwnedIds of a step (what
 * the step makes), the needsOwnedId (what it consumes) and the ITEMS pattern of a shop-buy step.
 */
export function stageItems(spec: { items?: readonly string[]; steps: readonly StepLike[] }, idx: ItemIndex): StageItem[] {
    const out: StageItem[] = [];
    const add = (item: ItemRef | undefined, role: ItemRole, step: number, shop?: string) => {
        if (item && !out.some(o => o.item.id === item.id && o.role === role)) out.push({ item, role, step, ...(shop ? { shop } : {}) });
    };
    for (const name of spec.items ?? []) add(idx.byName(name), 'farms', -1);
    spec.steps.forEach((s, i) => {
        const until = /"UNTIL_ITEM=([^"]+)"|\bUNTIL_ITEM=(\S+)/.exec(s.text);
        if (until) add(idx.byName((until[1] ?? until[2])!), 'farms', i);
        const shop = /\bshop-buy\s+(\S+)/.exec(s.text)?.[1];
        const pattern = /\bITEMS=(\S+)/.exec(s.text)?.[1];
        if (shop && pattern) for (const item of idx.matching(new RegExp(pattern, 'i'))) add(item, 'buys', i, shop);
        for (const id of s.skipIfOwnedIds ?? []) add(idx.byId(id), 'makes', i);
        if (s.needsOwnedId !== undefined) add(idx.byId(s.needsOwnedId), 'consumes', i);
    });
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Fights of a stage

export interface Fight {
    label: string; npc: RegExp; pickup: ((item: ItemRef) => boolean) | null; pickupSrc: string; maxKills?: number; step: number;
    /** The melee-gather.ts target key, and whether its config or the step asks for the loadout step (combatLoadoutWanted). */
    target?: string; loadoutAsked?: boolean;
}
export interface FightTables {
    /** packages/workers/src/combat/melee-gather.ts CONFIGS: the target's npc name and its pickup filter. */
    configs: Readonly<Record<string, { npc: RegExp; drops: RegExp; reconcileLoadout?: boolean }>>;
    /** melee-gather.ts DUNGEON_GIANT_DROPS: a giant job with MAX_KILLS fights in the Edgeville dungeon with this filter. */
    dungeonGiantDrops: RegExp;
    /** packages/workers/src/bank-artisan/herblore-druids.ts DRUID_LOOT_IDS. */
    druidLootIds: ReadonlySet<number>;
}

/** The fight that a step text starts, or null for a step that fights nothing this audit knows. */
export function stepFight(text: string, step: number, t: FightTables): Fight | null {
    const kills = /\bMAX_KILLS=(\d+)/.exec(text);
    const maxKills = kills ? Number(kills[1]) : undefined;
    const withKills = maxKills !== undefined ? { maxKills } : {};
    if (/scripts\/route\/herb-druids\.ts\b/.test(text)) {
        // HERB_SOURCE=goutweed takes its herbs from Sanfew's swap (bank-artisan/goutweed.ts) and kills no druid.
        if (/\bHERB_SOURCE=goutweed\b/.test(text)) return null;
        return { label: 'herb-druids', npc: /^chaos druid$/i, pickup: i => t.druidLootIds.has(i.id), pickupSrc: 'DRUID_LOOT_IDS packages/workers/src/bank-artisan/herblore-druids.ts', step };
    }
    if (/scripts\/route\/ranged-dragons\.ts\b/.test(text)) {
        return { label: 'ranged-dragons', npc: /^blue dragon$/i, pickup: null, pickupSrc: 'not modelled: packages/workers/src/combat/ranged-dragons.ts', step, ...withKills };
    }
    const target = /scripts\/aio-fighter\.ts\s+(\w+)/.exec(text)?.[1];
    if (!target) return null;
    if (target === 'ranged') {
        const site = /\bRANGED_SITE=(\w+)/.exec(text)?.[1];
        if (site !== 'chickens') return null;
        const noLoot = /\bRANGED_LOOT=0\b/.test(text);
        return { label: 'ranged:chickens', npc: /^chicken$/i, pickup: noLoot ? () => false : null, pickupSrc: noLoot ? 'RANGED_LOOT=0 in the step' : 'not modelled: packages/workers/src/combat/ranged.ts', step, ...withKills };
    }
    const conf = t.configs[target];
    if (!conf) return null;
    const dungeon = target === 'giant' && maxKills !== undefined;
    const drops = dungeon ? t.dungeonGiantDrops : conf.drops;
    return {
        label: dungeon ? 'giant (Edgeville dungeon)' : target, npc: conf.npc, pickup: i => drops.test(i.name),
        pickupSrc: dungeon ? 'DUNGEON_GIANT_DROPS packages/workers/src/combat/melee-gather.ts' : `CONFIGS.${target}.drops packages/workers/src/combat/melee-gather.ts`,
        step, ...withKills, target, loadoutAsked: !!conf.reconcileLoadout || /\bRECONCILE_LOADOUT=1\b/.test(text),
    };
}

/** One fight for each label: steps that repeat a fight (pray-finish runs three giant steps) add their kill caps. */
export function mergeFights(fights: readonly Fight[]): Fight[] {
    const out: Fight[] = [];
    for (const f of fights) {
        const same = out.findIndex(o => o.label === f.label);
        if (same < 0) { out.push(f); continue; }
        const o = out[same]!;
        const maxKills = o.maxKills !== undefined && f.maxKills !== undefined ? o.maxKills + f.maxKills : undefined;
        const { maxKills: _drop, ...rest } = o;
        out[same] = maxKills !== undefined ? { ...rest, maxKills } : rest;
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Check 1 and 2: item sources and pickup filters

export interface DropSrc { npcs: readonly { name: string; spawns: number }[]; chance: number; src: string; conditional: boolean; /** Mean stack size. */ count?: number }
export interface ShopSrc { shop: string; price: number; src: string }
export interface Sources { drops: readonly DropSrc[]; shops: readonly ShopSrc[] }
export interface AuditStage {
    id: string; index: number; row: string; items: StageItem[]; fights: Fight[];
    train?: { skill: string; level: number }; steps: readonly string[];
}

/** A chance as kills in 128 (the drop table die), or `always`. */
export const odds = (c: number): string => (c >= 1 ? 'always' : `${+(c * 128).toFixed(2)}/128`);

const dropChance = (drops: readonly DropSrc[], f: Fight) => {
    const hit = drops.filter(d => d.npcs.some(n => n.spawns > 0 && f.npc.test(n.name)));
    return { chance: hit.reduce((n, d) => n + d.chance, 0), units: hit.reduce((n, d) => n + d.chance * (d.count ?? 1), 0), src: hit.map(d => d.src).join(', '), hit };
};

/**
 * For each item of each open stage: the open fights elsewhere in the run that drop it (earlier: a supply the stage can
 * take; later: an order lever), a fight that drops it but does not pick it up, a shop that sells an item the stage
 * farms by kills, a better drop rate than the stage's own fight, and an earlier stage that buys it at the same shop.
 * `priced(row, supplier)` says the planner already counts that supplier for the row (ironman-boards.json suppliedBy).
 */
export function sourceFindings(
    stages: readonly AuditStage[], from: number, sourcesOf: (item: ItemRef) => Sources,
    priced: (row: string, supplier: string) => boolean = () => false,
): Finding[] {
    const out: Finding[] = [];
    const open = stages.filter(s => s.index >= from);
    // The kills a fight makes: a fight that farms an item (UNTIL_ITEM) stops at the first one, about 1/chance kills.
    const killsOf = (t: AuditStage, f: Fight): { kills: number; capOnly: boolean } | undefined => {
        const own = t.items.filter(i => i.role === 'farms').map(i => dropChance(sourcesOf(i.item).drops, f).chance).filter(c => c > 0);
        const until = own.length ? 1 / Math.max(...own) : undefined;
        if (until === undefined) return f.maxKills !== undefined ? { kills: f.maxKills, capOnly: true } : undefined;
        return { kills: f.maxKills !== undefined ? Math.min(until, f.maxKills) : until, capOnly: false };
    };
    for (const s of open) {
        for (const it of s.items) {
            if (it.role === 'consumes') continue;
            const src = sourcesOf(it.item);
            const name = it.item.name;
            if (it.role === 'farms') {
                for (const f of s.fights) {
                    if (f.pickup && !f.pickup(it.item)) {
                        out.push({ check: 'pickup', severity: 'waste', stage: s.id, text: `farms ${name} with ${f.label}, but the pickup filter skips it`, evidence: f.pickupSrc });
                    }
                }
            }
            for (const t of open) {
                if (t === s) continue;
                for (const f of t.fights) {
                    const { chance, units, src: dsrc, hit } = dropChance(src.drops, f);
                    if (!hit.length) continue;
                    const picks = f.pickup ? f.pickup(it.item) : null;
                    const k = killsOf(t, f);
                    const expected = k ? `, ${k.capOnly ? 'up to' : 'about'} ${Math.round(k.kills)} kills: ${k.capOnly ? 'at most ' : ''}${(k.kills * units).toFixed(1)} expected` : '';
                    if (picks === false) {
                        out.push({ check: 'pickup', severity: 'waste', stage: t.id, text: `${f.label} kills drop ${name} (${odds(chance)}), which ${s.id} ${it.role}, but the pickup filter skips it`, evidence: `${dsrc}; ${f.pickupSrc}` });
                        continue;
                    }
                    const earlier = t.index < s.index;
                    const known = priced(s.row, t.row);
                    // A made item comes from a step with skipIfOwnedIds: the row runner skips that step when the item is owned.
                    const skips = earlier && it.role === 'makes';
                    out.push({
                        check: 'source', severity: known || skips ? 'info' : 'lever', stage: s.id,
                        text: `${it.role} ${name}: ${earlier ? 'earlier' : 'later'} ${t.id} (${f.label}) kills drop it (${odds(chance)}${expected}), pickup ${picks === null ? 'not modelled' : 'yes'}`
                            + (known ? '; the planner counts it (suppliedBy)' : skips ? '; the runner skips the step when owned (skipIfOwnedIds)' : earlier ? `; ${s.row} can skip when owned` : `; run ${t.row} first or let it supply ${s.row}`),
                        evidence: dsrc,
                    });
                }
            }
            const own = s.fights.map(f => dropChance(src.drops, f)).filter(d => d.hit.length);
            if (it.role === 'farms' && own.length) {
                const ownChance = Math.max(...own.map(d => d.chance));
                for (const sh of src.shops.slice(0, 2)) {
                    out.push({ check: 'source', severity: 'lever', stage: s.id, text: `farms ${name} by kills (${odds(ownChance)}), but shop ${sh.shop} sells it at ${sh.price} coins`, evidence: sh.src });
                }
                const better = src.drops.filter(d => !d.conditional && d.chance > ownChance && d.npcs.some(n => n.spawns > 0))
                    .sort((a, b) => b.chance - a.chance).slice(0, 2);
                for (const d of better) {
                    const npc = d.npcs.filter(n => n.spawns > 0).map(n => `${n.name} x${n.spawns}`).join('/');
                    out.push({ check: 'source', severity: 'info', stage: s.id, text: `farms ${name} at ${odds(ownChance)} a kill; ${npc} drop it at ${odds(d.chance)}`, evidence: d.src });
                }
            }
            if (it.role === 'buys' && it.shop) {
                const prior = open.find(t => t.index < s.index && t.items.some(o => o.role === 'buys' && o.item.id === it.item.id && o.shop === it.shop));
                if (prior) out.push({ check: 'source', severity: 'lever', stage: s.id, text: `buys ${name} at ${it.shop}; ${prior.id} buys it at the same shop: buy both there in one visit`, evidence: `plan-stages.ts PLAN_ROWS.${s.row}` });
            }
        }
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Check 3: kit

export interface GearRec { id: number; name: string; slot: string; covers?: readonly string[]; bonuses: Record<string, number>; requires: { skills: Record<string, number> } }
export interface ToolTier { item: string; id: number; rank: number; level: number }
export interface Owned {
    /** Skill levels by lower-case skill name. */
    levels: Record<string, number>;
    /** Worn items; `slot` is the equipment slot of the status file (3 = weapon). */
    worn: readonly { id: number; slot?: number }[];
    /** Pack and bank. */
    held: readonly { id: number; count: number }[];
}

const meleeScore = (g: GearRec) => Math.max(g.bonuses.stabAttack ?? 0, g.bonuses.slashAttack ?? 0, g.bonuses.crushAttack ?? 0) + (g.bonuses.strength ?? 0);
const defenceScore = (g: GearRec) => (g.bonuses.stabDefence ?? 0) + (g.bonuses.slashDefence ?? 0) + (g.bonuses.crushDefence ?? 0);
const ARMOUR_SLOTS = ['hat', 'torso', 'legs', 'hands', 'feet', 'lefthand'] as const;
const canWear = (g: GearRec, levels: Record<string, number>) => Object.entries(g.requires.skills).every(([s, n]) => (levels[s] ?? 1) >= n);

/** The best tool of a family that the account owns (worn, pack or bank) and can use at its skill level. */
export function bestOwnedTool(tiers: readonly ToolTier[], owned: Owned, level: number): ToolTier | undefined {
    const have = new Set([...owned.worn, ...owned.held].map(i => i.id));
    return [...tiers].sort((a, b) => a.rank - b.rank).find(t => have.has(t.id) && level >= t.level);
}

/**
 * Kit of each open stage against what the account owns now: a melee fight that keeps its worn kit (no loadout step,
 * `loadoutWanted`: melee-gather.ts combatLoadoutWanted) while the account owns a better weapon (waste) or armour
 * (info), a ranged step that pins an arrow while the account owns stronger arrows, and a woodcutting or mining stage
 * whose best owned tool a later stage replaces.
 */
export function kitFindings(
    stages: readonly AuditStage[], from: number, owned: Owned, gear: ReadonlyMap<number, GearRec>,
    tools: { axes: readonly ToolTier[]; pickaxes: readonly ToolTier[] },
    loadoutWanted: (f: Fight, worn: Owned['worn']) => boolean = f => !!f.loadoutAsked,
): Finding[] {
    const out: Finding[] = [];
    const open = stages.filter(s => s.index >= from);
    const ownedGear = [...new Set([...owned.worn, ...owned.held].map(i => i.id))].map(id => gear.get(id)).filter((g): g is GearRec => !!g && canWear(g, owned.levels));
    const worn = owned.worn.map(i => gear.get(i.id)).filter((g): g is GearRec => !!g);
    const wornIn = (slot: string) => worn.find(g => g.slot === slot);
    const bestIn = (slot: string, score: (g: GearRec) => number) => ownedGear.filter(g => g.slot === slot).sort((a, b) => score(b) - score(a) || a.id - b.id)[0];
    for (const s of open) {
        const kept = s.fights.filter(f => !/^ranged/.test(f.label) && !loadoutWanted(f, owned.worn));
        if (kept.length) {
            const fights = kept.map(f => f.label).join(', ');
            const w = wornIn('righthand'), best = bestIn('righthand', meleeScore);
            if (best && (!w || meleeScore(best) > meleeScore(w))) {
                out.push({ check: 'kit', severity: 'waste', stage: s.id, text: `${fights} keeps the worn ${w?.name ?? 'no weapon'} (${w ? meleeScore(w) : 0}); owned ${best.name} scores ${meleeScore(best)} (best attack + strength)`, evidence: 'knowledge/gear.json; status equipment, inventory and bank; melee-gather.ts combatLoadoutWanted' });
            }
            const twoHanded = !!w?.covers?.includes('lefthand');
            const armour: string[] = [];
            for (const slot of ARMOUR_SLOTS) {
                if (slot === 'lefthand' && twoHanded) continue;
                const on = wornIn(slot), top = bestIn(slot, defenceScore);
                if (top && defenceScore(top) > 0 && (!on || defenceScore(top) > defenceScore(on))) armour.push(`${slot} ${on?.name ?? 'empty'} (${on ? defenceScore(on) : 0}) < ${top.name} (${defenceScore(top)})`);
            }
            if (armour.length) out.push({ check: 'kit', severity: 'info', stage: s.id, text: `${fights} keeps the worn armour; owned armour has more stab+slash+crush defence: ${armour.join(', ')}`, evidence: 'knowledge/gear.json; status equipment, inventory and bank; melee-gather.ts combatLoadoutWanted' });
        }
        for (const text of s.steps) {
            const arrow = /\bARROW=(\w+)/.exec(text)?.[1];
            if (!arrow) continue;
            const pinned = [...gear.values()].find(g => g.slot === 'quiver' && g.name.toLowerCase().replace(/ /g, '_') === arrow.toLowerCase());
            const better = ownedGear.filter(g => g.slot === 'quiver' && /arrow$/i.test(g.name) && (g.bonuses.rangeStrength ?? 0) > (pinned?.bonuses.rangeStrength ?? 0))
                .sort((a, b) => (b.bonuses.rangeStrength ?? 0) - (a.bonuses.rangeStrength ?? 0))[0];
            if (better) out.push({ check: 'kit', severity: 'info', stage: s.id, text: `step pins ARROW=${arrow}; the account owns ${better.name} (range strength ${better.bonuses.rangeStrength}); the bow tier is not checked`, evidence: 'knowledge/gear.json; status inventory and bank' });
        }
        const family = s.train?.skill === 'Woodcutting' || s.steps.some(t => /\bwoodcutting\b/.test(t)) ? { tiers: tools.axes, skill: 'woodcutting' }
            : s.train?.skill === 'Mining' || s.steps.some(t => /\bmining\b/.test(t)) ? { tiers: tools.pickaxes, skill: 'mining' } : undefined;
        if (family) {
            const have = bestOwnedTool(family.tiers, owned, owned.levels[family.skill] ?? 1);
            const later = open.filter(t => t.index > s.index).flatMap(t => family.tiers
                .filter(tier => (!have || tier.rank < have.rank) && (t.row.includes(tier.item.replace(/_/g, '-')) || t.items.some(i => i.item.id === tier.id && i.role !== 'consumes')))
                .map(tier => ({ t, tier })))[0];
            if (later) {
                out.push({ check: 'kit', severity: 'lever', stage: s.id, text: `${family.skill} uses the best owned ${have?.item ?? 'no tool'}; later ${later.t.id} gets ${later.tier.item} (level ${later.tier.level}): get it first`, evidence: 'knowledge/skill-tools.json; status inventory and bank' });
            }
        }
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Check 4: live ticks of the passed stages against the planner

export interface LedgerSum { ticks: number; idle: number; move: number; standStill: number; idleBy: Record<string, number> }
/** A session tick in a stage log line: `[LIVE_HEALTH] tick=N` (live-runner.ts) or a receipt's `"tick":N` (DEPOSIT_RECEIPT). */
const TICK_SAMPLE = /\[LIVE_HEALTH\] tick=(\d+)|^[A-Z_]+ \{.*?"tick":(\d+)/;
/** Lines whose `"tick"` counts from the start of a trip or a wait (combat/ranged-dragons.ts, combat/ranged-train.ts), not from the login. */
const TRIP_CLOCK = /^(?:COMBAT_TRIP|RANGED_DRAGONS_WAIT|RANGED_TRAIN_[A-Z]+) \{/;
export interface StageLive {
    stage: string; row: string; ticks: number; logins: number; attempts: number; ledger: LedgerSum | null;
    /** The stage log the evidence names, below the checkout; the shared `logs/<stage>.log` when not set. */
    log?: string;
}

/**
 * The live run of one stage for one account, from its stage log (live-runner.ts): the sections that start
 * `=== [time] START <stage> account=<account>`. A login is a `START x z level` line (packages/core/src/bot/open.ts) and
 * starts a session at tick 0. A session carried in from the stage before starts at its first tick sample here. The
 * session's LEDGER line (packages/core/src/ledger.ts, every logged-in tick since login) ends it; a session that the
 * stage hands on ends at its last tick sample, so up to one sample gap of it is not counted, unless a STAGE_LEDGER line
 * (live-runner.ts) gives the stage's own ticks of its last session. The waste counters sum
 * the LEDGER lines of the sessions that logged in here (`deps.ledgers`: route-chain.ts parseLedgers).
 */
export function parseStageLog(
    stage: string, text: string, account: string,
    deps: { ledgers: (lines: string) => LedgerSum | null },
): StageLive | null {
    const want = account.toLowerCase();
    let ticks = 0, logins = 0, attempts = 0, inSection = false;
    const kept: string[] = [];
    // One session at a time: `base` is the session tick where this stage's part starts (0 after a login here, the first
    // sample for a session carried in), `last` the newest tick seen.
    type LogSession = { base: number; last: number; fresh: boolean; health?: number };
    let session: LogSession | null = null;
    // The ticks that the newest ended session of this section added: its STAGE_LEDGER line comes after its LEDGER line.
    let ended = 0;
    // The session that a START line followed with no LEDGER line between: a worker of the same session prints START too.
    let open: LogSession | null = null;
    const endSession = () => {
        const own = session ? Math.max(0, session.last - session.base) : 0;
        // A health line after the LEDGER line opens an empty session: the closed one stays the last.
        if (own) ticks += ended = own;
        session = null;
        open = null;
    };
    for (const line of text.split(/\r?\n/)) {
        const head = /^=== \[[^\]]+\] START (\S+) account=(\S+)/.exec(line);
        if (head) {
            endSession();
            ended = 0;
            inSection = head[1] === stage && head[2]!.toLowerCase() === want;
            if (inSection) attempts++;
            continue;
        }
        if (!inSection) continue;
        if (/^START -?\d+ -?\d+ \d+\s*$/.test(line)) {
            const before: LogSession | null = session;
            endSession();
            logins++;
            session = { base: 0, last: 0, fresh: true };
            open = before;
            continue;
        }
        if (line.startsWith('STAGE_LEDGER {')) {
            let own: { stage?: string; bot?: string; ticks?: number };
            try { own = JSON.parse(line.slice('STAGE_LEDGER '.length)); } catch { continue; }
            if (own.stage !== stage || own.bot?.toLowerCase() !== want || !Number.isFinite(own.ticks)) continue;
            endSession();
            ticks += own.ticks! - ended;
            ended = own.ticks!;
            continue;
        }
        const sample = TRIP_CLOCK.test(line) ? null : TICK_SAMPLE.exec(line);
        if (sample) {
            const t = Number(sample[1] ?? sample[2]);
            // The health snapshot can trail a worker action, and a worker line can carry a clock of its own. Only a rewind
            // of the health clock indicates a child session without an explicit START.
            const health = sample[1] !== undefined;
            const earlier = open as LogSession | null;
            if (health && earlier) {
                // The health clock goes on past the START line: the same session, so take its end and its login back.
                if (t >= (earlier.health ?? Infinity)) {
                    ticks -= Math.max(0, earlier.last - earlier.base);
                    logins--;
                    session = earlier;
                }
                open = null;
            }
            if (health && session && t < (session.health ?? 0)) {
                endSession();
                session = { base: 0, last: t, fresh: true };
            }
            session ??= { base: t, last: t, fresh: false };
            if (health) session.health = t;
            session.last = Math.max(session.last, t);
            continue;
        }
        if (/^LEDGER ticks=\d+/.test(line)) {
            const bot = / bot=(\S+)/.exec(line)?.[1];
            if (bot && bot.toLowerCase() !== want) continue;
            // The LEDGER line ends a session and counts all its logged-in ticks from its login.
            const all = Number(/^LEDGER ticks=(\d+)/.exec(line)![1]);
            // No login and no tick here first: a session carried in that ends at once. Its start tick in this stage is
            // not known, so it counts nothing rather than the earlier stages' ticks.
            if (!session) continue;
            session.last = Math.max(session.last, all);
            // A carried session's ledger also counts stages before this one: its counters do not describe this stage.
            if (session.fresh) kept.push(line);
            endSession();
        }
    }
    endSession();
    if (!attempts) return null;
    return { stage, row: stage.replace(/^plan-\d+-/, ''), ticks, logins, attempts, ledger: kept.length ? deps.ledgers(kept.join('\n')) : null };
}

/** Each passed stage whose live ticks pass `factor` times the planner's realistic ticks, with its biggest waste counters. */
export function tickFindings(lives: readonly StageLive[], planned: (row: string) => number | undefined, factor = 1.5): Finding[] {
    const out: Finding[] = [];
    const byRow = new Map<string, StageLive[]>();
    for (const l of lives) byRow.set(l.row, [...(byRow.get(l.row) ?? []), l]);
    for (const [row, list] of byRow) {
        const ticks = list.reduce((n, l) => n + l.ticks, 0);
        if (ticks <= 0) continue;
        const stages = list.map(l => l.stage).join('+');
        const logins = list.reduce((n, l) => n + l.logins, 0), attempts = list.reduce((n, l) => n + l.attempts, 0);
        const p = planned(row);
        const led = list.map(l => l.ledger).filter((l): l is LedgerSum => !!l);
        const lt = led.reduce((n, l) => n + l.ticks, 0);
        const pct = (k: 'idle' | 'move' | 'standStill') => (lt ? `${(100 * led.reduce((n, l) => n + l[k], 0) / lt).toFixed(0)}%` : '?');
        const idleBy: Record<string, number> = {};
        for (const l of led) for (const [k, v] of Object.entries(l.idleBy)) idleBy[k] = (idleBy[k] ?? 0) + v;
        const topIdle = Object.entries(idleBy).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k}:${v}`).join(',');
        const counters = `logins ${logins} in ${attempts} attempt${attempts === 1 ? '' : 's'}; ledger ${lt} t: idle ${pct('idle')}, move ${pct('move')}, standing still ${pct('standStill')}${topIdle ? `, idle by ${topIdle}` : ''}`;
        if (!p) {
            out.push({ check: 'ticks', severity: 'info', stage: stages, text: `live ${ticks} t; the planner gives the row no ticks (${counters})`, evidence: list[0]!.log ?? `.practice/ironman-live-run/logs/${list[0]!.stage}.log` });
            continue;
        }
        const ratio = ticks / p;
        if (ratio <= factor) continue;
        out.push({ check: 'ticks', severity: 'waste', stage: stages, text: `live ${ticks} t against planned ${p} t (${ratio.toFixed(1)}x, ${ticks - p} t over); ${counters}`, evidence: list[0]!.log ?? `.practice/ironman-live-run/logs/${list[0]!.stage}.log` });
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Check 5: bench parity

export interface BenchStart {
    key: string;
    skills?: Record<string, number>;
    inventory?: readonly { id: number; count: number }[];
    equipment?: readonly { id: number; count: number }[];
    bank?: readonly { id: number; count: number }[];
    coins?: number;
}

/** Skills whose level changes how fast a fight goes. */
const COMBAT_SKILLS = new Set(['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic', 'prayer']);

/**
 * The bench cases behind an open stage's planner ticks against the live account, one line each: the skills the bench
 * starts higher than the account has at the stage (the level now, or the level an earlier open stage trains to), the
 * train skill that the bench starts 10 or more levels lower, and the items and coins the bench holds that the account
 * does not own now. Higher skills are waste when the stage trains or names that skill, or fights with it.
 */
export function benchFindings(
    stages: readonly AuditStage[], from: number, casesFor: (row: string) => readonly BenchStart[], owned: Owned,
    nameOf: (id: number) => string,
): Finding[] {
    const out: Finding[] = [];
    const open = stages.filter(s => s.index >= from);
    const have = new Map<number, number>();
    for (const i of [...owned.worn.map(w => ({ id: w.id, count: 1 })), ...owned.held]) have.set(i.id, (have.get(i.id) ?? 0) + i.count);
    for (const s of open) {
        const trainedBefore = (skill: string) => Math.max(0, ...open.filter(t => t.index < s.index && t.train?.skill.toLowerCase() === skill).map(t => t.train!.level));
        const live = (skill: string) => Math.max(owned.levels[skill.toLowerCase()] ?? 1, trainedBefore(skill.toLowerCase()));
        const matters = (skill: string) => {
            const k = skill.toLowerCase();
            return s.train?.skill.toLowerCase() === k || s.steps.some(t => t.toLowerCase().includes(k)) || (s.fights.length > 0 && COMBAT_SKILLS.has(k));
        };
        for (const c of casesFor(s.row)) {
            const evidence = `bench case ${c.key} presetConfig (scripts/measure/*bench-cases.ts)`;
            const higher = Object.entries(c.skills ?? {}).filter(([skill, level]) => live(skill) < level);
            if (higher.length) {
                out.push({
                    check: 'bench', severity: higher.some(([k]) => matters(k)) ? 'waste' : 'info', stage: s.id, evidence,
                    text: `bench ${c.key} starts higher than the account at this stage: ${higher.map(([k, v]) => `${k} ${v}>${live(k)}`).join(', ')}`,
                });
            }
            if (s.train && !higher.some(([k]) => k === s.train!.skill)) {
                const benchLevel = c.skills?.[s.train.skill] ?? 1, liveLevel = live(s.train.skill);
                if (liveLevel - benchLevel >= 10) out.push({ check: 'bench', severity: 'info', stage: s.id, evidence, text: `bench ${c.key} starts ${s.train.skill} ${benchLevel}; the account starts it at ${liveLevel}` });
            }
            const missing = [...new Set([...(c.equipment ?? []), ...(c.inventory ?? []), ...(c.bank ?? [])].filter(i => i.id !== 995 && !have.get(i.id)).map(i => i.id))];
            const coins = (c.coins ?? 0) + countById([...(c.inventory ?? []), ...(c.bank ?? [])], 995);
            const parts = missing.slice(0, 5).map(nameOf).concat(coins > (have.get(995) ?? 0) ? [`${coins} coins (the account has ${have.get(995) ?? 0})`] : []);
            if (parts.length) out.push({ check: 'bench', severity: 'info', stage: s.id, evidence, text: `bench ${c.key} holds what the account does not own now: ${parts.join(', ')}${missing.length > 5 ? ', ...' : ''}` });
        }
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The saved summary that tools/now.ts reads

// ---------------------------------------------------------------------------------------------------------------
// Dead XP: the board ticks a row costs against the boards it moves

export interface XpRow {
    stage: string;
    index: number;
    row: string;
    /** Planner logged-in ticks of the row (planRowTicks). */
    ticks: number | undefined;
    /** Quest journal names of the row's steps (RowStep.quest). */
    quests: readonly string[];
    /** Planner train target (lowercase skill) and its side XP for each train XP (ironman-boards.json `train`). */
    train?: { skill: string; level: number; side?: Readonly<Record<string, number>> };
    /** Planner XP and QP (ironman-boards.json `xp`, `qp`). A quest row uses `xp` when it has no measured XP: it is the
     *  reward table plus the picks of a reward choice (Legends Quest). */
    xp?: Readonly<Record<string, number>>;
    qp?: number;
    /** XP a live run gained in the row (measuredRowXp), lowercase skills: the quest rewards and the fights inside them. */
    measured?: { xp: Readonly<Record<string, number>>; src: string; quests?: readonly string[] };
}

/** A live stage receipt (live-runner.ts writeReceipt): `state.skills` is the skill XP at the end of the stage. */
export interface ReceiptLike {
    stage: string; account: string; finishedAt: string; pass?: boolean; state?: { skills?: Readonly<Record<string, number>> };
    /** The row's quests when the stage ran (StageDef outputs): a later split of the row changes them. */
    outputs?: { questsComplete?: readonly string[] };
}

/**
 * The XP each plan row gained in live runs. For each account in finish order, a receipt's skill XP minus that of the
 * receipt before it is the XP of the receipt's row; a row's failed attempts add to it. A row takes the latest account
 * run that passed it, so the measure follows the current scripts.
 */
export function measuredRowXp(receipts: readonly ReceiptLike[]): Map<string, { xp: Record<string, number>; src: string; quests?: readonly string[] }> {
    const latest = new Map<string, { xp: Record<string, number>; src: string; at: string; quests?: readonly string[] }>();
    const accounts = [...new Set(receipts.map(r => r.account))];
    for (const account of accounts) {
        const own = receipts.filter(r => r.account === account && r.state?.skills).sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
        const runs = new Map<string, { xp: Record<string, number>; pass: boolean; at: string; stage: string; quests?: readonly string[] }>();
        let prev: Readonly<Record<string, number>> | null = null;
        for (const r of own) {
            const skills = r.state!.skills!;
            const row = r.stage.replace(/^plan-\d+-/, '');
            if (prev) {
                const run = runs.get(row) ?? { xp: {}, pass: false, at: '', stage: r.stage };
                for (const [k, v] of Object.entries(skills)) {
                    const d = v - (prev[k] ?? 0);
                    if (d > 0) run.xp[k.toLowerCase()] = (run.xp[k.toLowerCase()] ?? 0) + d;
                }
                run.pass ||= r.pass === true;
                run.at = r.finishedAt;
                run.stage = r.stage;
                if (r.outputs?.questsComplete) run.quests = r.outputs.questsComplete;
                runs.set(row, run);
            }
            prev = skills;
        }
        for (const [row, run] of runs) {
            if (!run.pass || (latest.get(row)?.at ?? '') >= run.at) continue;
            latest.set(row, { xp: run.xp, src: `live receipts ${account} ${run.stage}`, at: run.at, ...(run.quests ? { quests: run.quests } : {}) });
        }
    }
    return new Map([...latest].map(([row, { at: _, ...m }]) => [row, m]));
}
/** A quest's reward at the server's XP rate (packages/dashboard/client-assets/quest-rewards.json, from stat_advance). */
export interface QuestReward { qp: number; xp: readonly (readonly [string, number])[] }
/** The account now: XP by lowercase skill and the journal names of its complete quests. */
export interface XpAccount { xp: Readonly<Record<string, number>>; questsDone: ReadonlySet<string> }
export interface XpModel { skills: readonly string[]; xp99: number; xpAt(level: number): number; maxQp: number }

// Live accounts race every public board even when an activity has no measured price yet.
export const auditBoards = {
    skills: publicHiscores.categoriesAfterOverall.flatMap(name => name ? [name.toLowerCase()] : []),
    maxQp: publicHiscores.maxQuestPoints,
};

const kxp = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));

/**
 * Walks the open rows in plan order from the account's XP and quests now. Each row costs its planner ticks on every open
 * board (the skills below 99, Overall while one is open, Quest Points below the cap). XP that lands on a skill at 99
 * moves no board. A row is a candidate to split and move late (fewer boards are open late in the run, so its ticks cost
 * less) when its XP is mostly dead or it gives only QP, it moves fewer than half of the open boards, and the boards it
 * does not move take at least `minBoardTicks` of its board ticks.
 */
export function deadXpFindings(
    rows: readonly XpRow[], from: number, account: XpAccount, rewards: ReadonlyMap<string, QuestReward>, m: XpModel,
    minBoardTicks = 10_000,
): Finding[] {
    const xp: Record<string, number> = Object.fromEntries(m.skills.map(s => [s, account.xp[s] ?? 0]));
    const done = new Set(account.questsDone);
    let qp = 0;
    for (const q of done) qp += rewards.get(q)?.qp ?? 0;
    const out: Finding[] = [];
    for (const r of rows) {
        if (r.index < from) continue;
        const openSkills = m.skills.filter(s => xp[s]! < m.xp99).length;
        const open = openSkills + (openSkills > 0 ? 1 : 0) + (qp < m.maxQp ? 1 : 0);
        const gain = new Map<string, number>();
        const add = (s: string, v: number) => { if (v > 0 && s in xp) gain.set(s, (gain.get(s) ?? 0) + v); };
        let qpGain = 0;
        const unknown: string[] = [];
        // A whole quest row gives its measured XP, else its planner XP; a row with a quest done before gives the table
        // XP of its other quests.
        const whole = r.quests.length > 0 && !r.train && r.quests.every(q => !done.has(q));
        // A measure from an older shape of the row (other quests) does not count: the row's split moved them.
        const sameShape = !r.measured?.quests || (r.measured.quests.length === r.quests.length && r.quests.every(q => r.measured!.quests!.includes(q)));
        const rowXp = whole ? ((sameShape ? r.measured : undefined) ?? (r.xp ? { xp: r.xp, src: `ironman-boards.json ${r.row}` } : undefined)) : undefined;
        for (const q of r.quests) {
            if (done.has(q)) continue;
            done.add(q);
            const rw = rewards.get(q);
            if (!rw) { unknown.push(q); continue; }
            qpGain += rw.qp;
            if (!rowXp) for (const [s, v] of rw.xp) add(s.toLowerCase(), v);
        }
        for (const [s, v] of Object.entries(rowXp?.xp ?? {})) add(s, v);
        if (r.train) {
            const main = Math.max(0, m.xpAt(r.train.level) - xp[r.train.skill]! - (gain.get(r.train.skill) ?? 0));
            add(r.train.skill, main);
            for (const [s, k] of Object.entries(r.train.side ?? {})) add(s, main * k);
        }
        if (!r.quests.length && !r.train) {
            for (const [s, v] of Object.entries(r.xp ?? {})) add(s, v);
            qpGain += r.qp ?? 0;
        }
        let live = 0, dead = 0, fed = 0;
        const deadBy: string[] = [];
        for (const [s, v] of gain) {
            const room = Math.max(0, m.xp99 - xp[s]!);
            live += Math.min(room, v);
            if (v > room) { dead += v - room; deadBy.push(`${s} ${kxp(v - room)}`); }
            if (room > 0) fed++;
            xp[s] = xp[s]! + v;
        }
        if (live > 0) fed++;
        if (qpGain > 0 && qp < m.maxQp) fed++;
        qp += qpGain;
        if (r.ticks === undefined || (live === 0 && dead === 0 && qpGain === 0)) continue;
        const boardTicks = r.ticks * open, idleTicks = r.ticks * (open - fed);
        if (idleTicks < minBoardTicks || fed * 2 >= open || (live >= dead && live > 0)) continue;
        const what = live === 0 && dead === 0 ? `QP only (${qpGain} QP)` : `${qpGain} QP, live XP ${kxp(live)}, dead XP ${kxp(dead)}${deadBy.length ? ` (${deadBy.join(', ')})` : ''}`;
        out.push({
            check: 'deadxp', severity: 'lever', stage: r.stage,
            text: `${r.ticks} t x ${open} open boards = ${boardTicks} board ticks; moves ${fed} of them, `
                + `so ${idleTicks} board ticks go to the ${open - fed} it does not move: ${what}; `
                + (r.train ? `its ${r.train.skill} work makes dead side XP: a method without it can be faster` : 'split it and move it late')
                + (unknown.length ? `; no reward row for ${unknown.join(', ')}` : ''),
            evidence: `planRowTicks(${r.row}); ${rowXp?.src ?? (r.quests.length ? 'packages/dashboard/client-assets/quest-rewards.json' : `ironman-boards.json ${r.row}`)}`,
        });
    }
    return out;
}

export interface StageAuditSummary { account: string; at: number; from: string; stages: number; waste: number; lever: number; info: number; line: string }

export const stageAuditDir = (root: string): string => join(root, '.practice', 'live', 'ironman-stage-audit');

export function readStageAudits(dir: string): StageAuditSummary[] {
    if (!existsSync(dir)) return [];
    const out: StageAuditSummary[] = [];
    for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
        try {
            const j = JSON.parse(readFileSync(join(dir, f), 'utf8')) as StageAuditSummary;
            if (typeof j.account === 'string' && Number.isFinite(j.at) && Number.isFinite(j.waste)) out.push(j);
        } catch { /* a partial file is not a summary */ }
    }
    return out;
}

/** The alerts-line part for saved audits with waste, or null. */
export function stageAuditAlert(audits: readonly StageAuditSummary[], now: number): string | null {
    const hits = audits.filter(a => a.waste > 0);
    if (!hits.length) return null;
    const hours = (ms: number) => `${(Math.max(0, ms) / 3_600_000).toFixed(1)} h`;
    return 'stage audit ' + hits.map(a => `${a.account} waste ${a.waste}, lever ${a.lever} from ${a.from} (${hours(now - a.at)} old)`).join('; ');
}

// ---------------------------------------------------------------------------------------------------------------
// CLI

function mainCheckout(here: string): string {
    const r = Bun.spawnSync(['git', '-C', here, 'worktree', 'list', '--porcelain'], { windowsHide: true });
    return resolve(/^worktree (.+)$/m.exec(r.stdout.toString())?.[1] ?? here);
}

/** The run that the audit reads when nobody names one: the run that plays, else a run that still has open boards, else our best finished run. */
export function defaultRun(race: { runs: readonly Pick<RaceRun, 'account' | 'state' | 'note'>[]; best: Pick<NonNullable<Race['best']>, 'account'> | null }): string | null {
    const open = runsInPlay(race.runs);
    return (open.find(r => r.state === 'playing') ?? open[0] ?? race.best)?.account ?? null;
}

async function main(argv: readonly string[]) {
    const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
    const here = resolve(import.meta.dir, '..');
    const root = resolve(arg('--root') ?? mainCheckout(here));
    const knowledge = (f: string) => JSON.parse(readFileSync(join(here, 'knowledge', f), 'utf8'));

    const account = arg('--account') ?? defaultRun((await import('./race-read')).readRace(root, Date.now()));
    if (!account) throw Error('No run plays and none has finished. Name one with --account.');
    console.log(`AUDIT ${account}`);

    // Each run has its own order of the plan rows.
    const { planStages, planRowInfo, planRowTicks, usePlanAccount } = await import('../scripts/ironman-live-run/plan-stages');
    usePlanAccount(account);
    const stagesDef = planStages();

    // Passed stages: a passing receipt of this account (live-runner.ts writeReceipt), as resumeIndex reads them.
    const receiptDir = join(root, '.practice', 'ironman-live-run', 'receipts', account);
    const passed = new Set<string>();
    if (existsSync(receiptDir)) {
        for (const f of readdirSync(receiptDir).filter(f => f.endsWith('.json'))) {
            try { const r = JSON.parse(readFileSync(join(receiptDir, f), 'utf8')); if (r.pass === true && r.account === account) passed.add(r.stage); } catch { /* skip */ }
        }
    }
    const fromArg = arg('--from');
    // The number in a stage ID moves when the plan gets a row, so a stage has passed when its row has.
    const { stageRowId } = await import('../scripts/ironman-live-run/ready-gate');
    const passedRows = new Set([...passed].map(stageRowId)), firstOpen = stagesDef.findIndex(s => !passedRows.has(stageRowId(s.id)));
    const from = fromArg !== undefined ? Number(fromArg) : firstOpen < 0 ? stagesDef.length : firstOpen;
    // A row that waits for other players leaves passed rows after it. With --from the caller asks for each row.
    const behind = fromArg !== undefined ? new Set<string>() : passedRows;

    const items = itemIndex(knowledge('items.json') as ItemRef[]);
    const { CONFIGS, DUNGEON_GIANT_DROPS, combatLoadoutWanted } = await import('../packages/workers/src/combat/melee-gather');
    const { DRUID_LOOT_IDS } = await import('../packages/workers/src/bank-artisan/herblore-druids');
    const tables: FightTables = { configs: CONFIGS, dungeonGiantDrops: DUNGEON_GIANT_DROPS, druidLootIds: DRUID_LOOT_IDS };
    const stages: AuditStage[] = stagesDef.map((s, index) => {
        const info = planRowInfo(s.id)!;
        const steps = 'steps' in info.spec ? info.spec.steps : [];
        return {
            id: s.id, index, row: info.row, steps: steps.map(st => st.text),
            items: 'steps' in info.spec ? stageItems({ items: info.spec.items, steps }, items) : [],
            fights: mergeFights(steps.map((st, i) => stepFight(st.text, i, tables)).filter((f): f is Fight => !!f)),
            ...(info.train ? { train: info.train } : {}),
        };
    });

    // Every drop and shop source of every item (the item-sources builder over the whole item list).
    const { loadSourceCatalog } = await import('../packages/knowledge/src/item-sources/lookup');
    const { buildDropSources } = await import('../packages/knowledge/src/item-sources/drops');
    const { shopUnitPrice } = await import('../packages/knowledge/src/item-sources/model');
    const catalog = loadSourceCatalog();
    const allItems = knowledge('items.json') as (ItemRef & { cost: number })[];
    const drops = buildDropSources({ ...catalog, needed: new Map(allItems.map(i => [i.debugname, new Set<string>()])) });
    const npcNames = new Map((knowledge('npcs.json') as { debugname: string; name: string }[]).map(n => [n.debugname, n.name]));
    const shops = knowledge('shops.json') as { inv: string; src: string; stock: { item: string; count: number; src: string }[] }[];
    const costOf = new Map(allItems.map(i => [i.debugname, i.cost]));
    const sourcesOf = (item: ItemRef): Sources => ({
        drops: (drops.get(item.debugname) ?? []).map(d => ({
            chance: d.chance, src: d.src, conditional: d.conditional, count: (d.countMin + d.countMax) / 2,
            npcs: d.places.map(p => ({ name: npcNames.get(p.npc ?? '') ?? p.npc ?? 'unknown', spawns: p.spawns })),
        })),
        shops: shops.flatMap(sh => sh.stock.filter(st => st.item === item.debugname && st.count > 0).map(st => {
            const owner = catalog.shopOwners.get(sh.inv)?.[0];
            const price = owner ? shopUnitPrice(costOf.get(item.debugname) ?? 1, owner.sell, owner.delta, st.count, st.count) : costOf.get(item.debugname) ?? 0;
            return { shop: sh.inv, price, src: st.src };
        })),
    });
    const boards = JSON.parse(readFileSync(join(here, 'packages', 'planner', 'src', 'ironman-boards.json'), 'utf8')) as { activities: { id: string; suppliedBy?: { id: string }[] }[] };
    const supplied = new Map(boards.activities.map(a => [a.id, new Set((a.suppliedBy ?? []).map(s => s.id))]));
    const priced = (row: string, supplier: string) => supplied.get(row)?.has(supplier) ?? false;

    // The account now: levels, worn kit, pack and bank (the live status file).
    const statusPath = join(root, '.practice', 'live', 'status', `${account}.json`);
    const status = existsSync(statusPath) ? JSON.parse(readFileSync(statusPath, 'utf8')) : null;
    const owned: Owned = {
        levels: Object.fromEntries((status?.skills ?? []).map((s: { name: string; level: number }) => [s.name.toLowerCase(), s.level])),
        worn: (status?.equipment ?? []).map((e: { id: number; slot?: number }) => ({ id: e.id, slot: e.slot })),
        held: [...(status?.inventory ?? []), ...(status?.bank ?? [])].map((e: { id: number; count: number }) => ({ id: e.id, count: e.count })),
    };
    const gear = new Map((knowledge('gear.json') as GearRec[]).map(g => [g.id, g]));
    const skillTools = knowledge('skill-tools.json') as Record<'axes' | 'pickaxes', { item: string; id: number; rank: number; paramLevelrequire?: number; miningLevel?: number }[]>;
    const tiers = (l: typeof skillTools.axes): ToolTier[] => l.map(t => ({ item: t.item, id: t.id, rank: t.rank, level: t.paramLevelrequire ?? t.miningLevel ?? 1 }));

    // Live ticks of the passed stages.
    const { parseLedgers } = await import('../scripts/measure/route-chain');
    // The account's own stage log and the shared log of the runs before per-account logs (stage-logs.ts), oldest first.
    const { stageLogsFor } = await import('../scripts/ironman-live-run/stage-logs');
    const liveDir = join(root, '.practice', 'ironman-live-run');
    const lives: StageLive[] = [];
    for (const id of passed) {
        const files = stageLogsFor(liveDir, account, id);
        if (!files.length) continue;
        const live = parseStageLog(id, files.map(f => readFileSync(f, 'utf8')).join('\n'), account, { ledgers: parseLedgers });
        if (live) lives.push({ ...live, log: relative(root, files.at(-1)!).replace(/\\/g, '/') });
    }

    // Bench cases that the planner rows name (ironman-boards.json source and evidence text).
    const { benchCases } = await import('../scripts/measure/aio-bench-cases');
    const { PRESETS } = await import('../packages/practice/src/presets');
    const cases = new Map(benchCases().map(c => [c.key, c]));
    const casesFor = (row: string): BenchStart[] => {
        const a = boards.activities.find(x => x.id === row);
        if (!a) return [];
        const keys = [...new Set([...JSON.stringify(a).matchAll(/\bextra:[a-z0-9-]+/g)].map(m => m[0]))];
        return keys.flatMap(key => {
            const c = cases.get(key);
            if (!c) return [];
            const start = c.presetConfig ?? PRESETS[c.preset] ?? {};
            return [{ key, ...start }];
        });
    };

    // Dead XP: quest XP from the quest reward table, train XP and other XP from the planner rows.
    const { XP99 } = await import('../packages/planner/src/haggis/model');
    const { xpForLevel } = await import('../packages/planner/src/curve');
    const acts = new Map((boards.activities as { id: string; qp?: number; xp?: Record<string, number>; train?: { skill: string; toLevel: number; side?: Record<string, number> } }[]).map(a => [a.id, a]));
    const rewardRows = JSON.parse(readFileSync(join(here, 'packages', 'dashboard', 'client-assets', 'quest-rewards.json'), 'utf8')) as Record<string, [number, [string, number][], [string, number][]]>;
    const rewards = new Map(Object.entries(rewardRows).map(([name, [qp, xp]]) => [name, { qp, xp }]));
    // Measured XP of each row: the live receipts of every account.
    const receiptRoot = join(root, '.practice', 'ironman-live-run', 'receipts');
    const allReceipts: ReceiptLike[] = [];
    for (const dir of existsSync(receiptRoot) ? readdirSync(receiptRoot).filter(d => !d.includes('.')) : []) {
        for (const f of readdirSync(join(receiptRoot, dir)).filter(f => f.endsWith('.json'))) {
            try { allReceipts.push(JSON.parse(readFileSync(join(receiptRoot, dir, f), 'utf8'))); } catch { /* skip */ }
        }
    }
    const measured = measuredRowXp(allReceipts.filter(r => typeof r.stage === 'string' && typeof r.account === 'string' && typeof r.finishedAt === 'string'));
    const xpRows: XpRow[] = stagesDef.map((s, index) => {
        const info = planRowInfo(s.id)!;
        const act = acts.get(info.row);
        const quests = 'steps' in info.spec ? [...new Set(info.spec.steps.flatMap(st => (st.quest ? [st.quest] : [])))] : [];
        return {
            stage: s.id, index, row: info.row, ticks: planRowTicks(info.row), quests,
            ...(act?.train ? { train: { skill: act.train.skill, level: act.train.toLevel, ...(act.train.side ? { side: act.train.side } : {}) } } : {}),
            ...(act?.xp ? { xp: act.xp } : {}), ...(act?.qp ? { qp: act.qp } : {}),
            ...(measured.has(info.row) ? { measured: measured.get(info.row)! } : {}),
        };
    });
    const xpAccount: XpAccount = {
        xp: Object.fromEntries((status?.skills ?? []).map((s: { name: string; xp: number }) => [s.name.toLowerCase(), s.xp])),
        questsDone: new Set((status?.quests ?? []).filter((q: { state: string }) => q.state === 'complete').map((q: { name: string }) => q.name)),
    };

    const findings = [
        ...deadXpFindings(xpRows, from, xpAccount, rewards, { ...auditBoards, xp99: XP99, xpAt: xpForLevel }),
        ...sourceFindings(stages, from, sourcesOf, priced),
        ...kitFindings(stages, from, owned, gear, { axes: tiers(skillTools.axes), pickaxes: tiers(skillTools.pickaxes) },
            (f, worn) => combatLoadoutWanted({ asked: !!f.loadoutAsked, target: f.target ?? f.label, telegrab: false, equipment: worn })),
        ...tickFindings(lives, planRowTicks),
        ...benchFindings(stages, from, casesFor, owned, id => items.byId(id)?.name ?? String(id)),
    ].filter(f => f.check === 'ticks' || !behind.has(stageRowId(f.stage)));
    const order = (stage: string) => Number(/^plan-(\d+)/.exec(stage)?.[1] ?? -1);
    findings.sort((a, b) => order(a.stage) - order(b.stage) || a.check.localeCompare(b.check));
    for (const f of findings) console.log(findingLine(f));
    const open = stages.filter(s => s.index >= from && !behind.has(s.row)).length;
    const line = summaryLine(account, open, findings);
    console.log(line);
    if (!status) console.log(`AUDIT_NOTE no status file at ${statusPath}: kit and bench checks used an empty account`);
    if (!argv.includes('--no-write')) {
        const dir = stageAuditDir(root);
        mkdirSync(dir, { recursive: true });
        const n = (s: Severity) => findings.filter(f => f.severity === s).length;
        const summary: StageAuditSummary = { account, at: Date.now(), from: stages[from]?.id ?? 'none', stages: open, waste: n('waste'), lever: n('lever'), info: n('info'), line };
        writeFileSync(join(dir, `${account}.json`), JSON.stringify({ ...summary, findings }, null, 1) + '\n');
    }
}

if (import.meta.main) {
    if (process.argv.includes('--help')) {
        console.log('Finds the waste in the stages that an Iron Man run has still to play. Without --account it reads the run in play, else our best finished run.\nUsage: bun tools/ironman-stage-audit.ts [--account <name>] [--root <checkout>] [--from <stage index>] [--no-write]');
        process.exit(0);
    }
    await main(process.argv.slice(2));
}
