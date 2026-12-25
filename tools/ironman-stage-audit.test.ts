import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    auditBoards, benchFindings, bestOwnedTool, deadXpFindings, defaultRun, findingLine, itemIndex, kitFindings, measuredRowXp, mergeFights, parseStageLog, readStageAudits,
    sourceFindings, stageAuditAlert, stageItems, stepFight, summaryLine, tickFindings,
    type AuditStage, type Fight, type FightTables, type GearRec, type ItemRef, type LedgerSum, type Owned, type Sources, type StageLive,
    type QuestReward, type ReceiptLike, type XpAccount, type XpModel, type XpRow,
} from './ironman-stage-audit';

test('without a name the audit reads the run that plays, else a run with open boards, else our best finished run', () => {
    const run = (account: string, state: 'playing' | 'offline' | 'held' | 'done', note: string | null = null) => ({ account, state, note });
    const best = { account: 'Best' };
    expect(defaultRun({ runs: [run('Waits', 'offline'), run('Plays', 'playing')], best })).toBe('Plays');
    expect(defaultRun({ runs: [run('Over', 'held', '{"reason":"run complete"}'), run('Held', 'held', 'repair')], best })).toBe('Held');
    expect(defaultRun({ runs: [run('Over', 'done')], best })).toBe('Best');
    expect(defaultRun({ runs: [], best: null })).toBeNull();
});

const ITEMS: ItemRef[] = [
    { id: 1446, name: 'Body talisman', debugname: 'body_talisman' },
    { id: 1447, name: 'Body talisman', debugname: 'cert_body_talisman' },
    { id: 1444, name: 'Water talisman', debugname: 'water_talisman' },
    { id: 1442, name: 'Fire talisman', debugname: 'fire_talisman' },
    { id: 1734, name: 'Thread', debugname: 'thread' },
    { id: 1385, name: 'Staff of earth', debugname: 'staff_of_earth' },
    { id: 536, name: 'Dragon bones', debugname: 'dragon_bones' },
    { id: 532, name: 'Big bones', debugname: 'big_bones' },
    { id: 884, name: 'Iron arrow', debugname: 'iron_arrow' },
];
const idx = itemIndex(ITEMS);
const item = (name: string) => idx.byName(name)!;

const TABLES: FightTables = {
    configs: {
        giant: { npc: /^(?:hill )?giant$/i, drops: /(big bones|body talisman)/i },
        ardougne_guard: { npc: /^guard$/i, drops: /^body talisman$/i },
        wizard: { npc: /^wizard$/i, drops: /^water talisman$/i },
        dark_wizard: { npc: /^dark wizard$/i, drops: /(fire talisman|water talisman)/i, reconcileLoadout: true },
    },
    dungeonGiantDrops: /(big bones|iron arrow)/i,
    druidLootIds: new Set([1444]),
};

test('itemIndex takes the lowest id of a name and finds names by pattern in any case', () => {
    expect(idx.byName(' body TALISMAN ')!.id).toBe(1446);
    expect(idx.byId(1447)!.debugname).toBe('cert_body_talisman');
    expect(idx.matching(/^Staff.of.earth$/i).map(i => i.id)).toEqual([1385]);
});

test('stageItems reads stage items, UNTIL_ITEM, shop ITEMS, skipIfOwnedIds and needsOwnedId', () => {
    const got = stageItems({
        items: ['Staff of earth'],
        steps: [
            { text: 'scripts/aio-fighter.ts wizard BANK_PACK=1 "UNTIL_ITEM=water talisman"' },
            { text: 'scripts/aio-fighter.ts ardougne_guard UNTIL_ITEM=thread' },
            { text: 'scripts/aio-market.ts ITEMS=^Thread$ STOCK_TARGET=2 -- shop-buy varrock_fancy_dress 600', skipIfOwnedIds: [1734] },
            { text: 'scripts/aio-skiller.ts prayer bury BONE_ID=532', needsOwnedId: 532 },
        ],
    }, idx);
    expect(got.map(g => `${g.role}:${g.item.id}:${g.step}${g.shop ? ':' + g.shop : ''}`)).toEqual([
        'farms:1385:-1', 'farms:1444:0', 'farms:1734:1', 'buys:1734:2:varrock_fancy_dress', 'makes:1734:2', 'consumes:532:3',
    ]);
});

test('stepFight reads the target, the dungeon giant filter, the kill cap and the loadout request', () => {
    const cave = stepFight('scripts/aio-fighter.ts giant BANK_PACK=1 MAX_KILLS=900', 2, TABLES)!;
    expect(cave.label).toBe('giant (Edgeville dungeon)');
    expect(cave.maxKills).toBe(900);
    expect(cave.pickup!(item('Iron arrow'))).toBe(true);
    expect(cave.pickup!(item('Body talisman'))).toBe(false);
    const field = stepFight('scripts/aio-fighter.ts giant BANK_PACK=1', 0, TABLES)!;
    expect(field.label).toBe('giant');
    expect(field.pickup!(item('Body talisman'))).toBe(true);
    expect(field.loadoutAsked).toBe(false);
    expect(stepFight('scripts/aio-fighter.ts giant RECONCILE_LOADOUT=1', 0, TABLES)!.loadoutAsked).toBe(true);
    expect(stepFight('scripts/aio-fighter.ts dark_wizard', 0, TABLES)!.loadoutAsked).toBe(true);
    const druids = stepFight('scripts/route/herb-druids.ts 99 CAP=150000', 0, TABLES)!;
    expect(druids.pickup!(item('Water talisman'))).toBe(true);
    expect(druids.pickup!(item('Fire talisman'))).toBe(false);
    expect(stepFight('scripts/route/herb-druids.ts 99 CAP=150000 HERB_SOURCE=goutweed', 0, TABLES)).toBeNull();
    expect(stepFight('scripts/route/ranged-dragons.ts 99 ARROW=iron_arrow', 0, TABLES)!.pickup).toBeNull();
    expect(stepFight('scripts/aio-fighter.ts ranged 30 RANGED_SITE=chickens RANGED_LOOT=0', 0, TABLES)!.pickup!(item('Thread'))).toBe(false);
    expect(stepFight('scripts/aio-fighter.ts ranged 30 RANGED_SITE=cows', 0, TABLES)).toBeNull();
    expect(stepFight('scripts/aio-fighter.ts unicorn', 0, TABLES)).toBeNull();
    expect(stepFight('scripts/aio-quester.ts sweep demon', 0, TABLES)).toBeNull();
});

test('mergeFights keeps one fight for each label and adds the kill caps', () => {
    const giant = (n?: number) => stepFight(`scripts/aio-fighter.ts giant${n ? ` MAX_KILLS=${n}` : ''}`, 0, TABLES)!;
    expect(mergeFights([giant(900), giant(900), giant(900)]).map(f => f.maxKills)).toEqual([2700]);
    expect(mergeFights([giant(), giant()])).toHaveLength(1);
    expect(mergeFights([giant(), giant()])[0]!.maxKills).toBeUndefined();
});

const npc = (name: string, spawns = 5) => ({ name, spawns });
const SOURCES: Record<string, Sources> = {
    body_talisman: {
        drops: [
            { npcs: [npc('Hill Giant', 27)], chance: 2 / 128, src: 'giant.rs2:56', conditional: false },
            { npcs: [npc('Guard', 43)], chance: 3 / 128, src: 'guard.rs2:24', conditional: false },
        ], shops: [],
    },
    water_talisman: {
        drops: [
            { npcs: [npc('Wizard', 6)], chance: 3 / 128, src: 'wizard.rs2:1', conditional: false },
            { npcs: [npc('Dark wizard', 14)], chance: 2 / 128, src: 'dark_wizard.rs2:68', conditional: false },
            { npcs: [npc('Moss giant', 0)], chance: 64 / 128, src: 'nowhere.rs2:1', conditional: false },
            { npcs: [npc('Water elemental', 4)], chance: 16 / 128, src: 'elemental.rs2:9', conditional: false },
        ],
        shops: [{ shop: 'magic_shop', price: 4, src: 'magic.inv:3' }],
    },
    fire_talisman: { drops: [{ npcs: [npc('Dark wizard', 14)], chance: 2 / 128, src: 'dark_wizard.rs2:70', conditional: false }], shops: [] },
    thread: { drops: [], shops: [] },
    dragon_bones: { drops: [{ npcs: [npc('Blue dragon', 10)], chance: 1, src: 'blue_dragon.rs2:8', conditional: false }, { npcs: [npc('Blue dragon', 0)], chance: 1, src: 'unspawned.rs2:1', conditional: false }], shops: [] },
};
const sourcesOf = (i: ItemRef): Sources => SOURCES[i.debugname] ?? { drops: [], shops: [] };

function stage(index: number, row: string, steps: string[], extra: Partial<AuditStage> = {}, items: { name: string; role: 'farms' | 'makes' | 'buys' | 'consumes'; shop?: string }[] = []): AuditStage {
    return {
        id: `plan-${String(index).padStart(2, '0')}-${row}`, index, row, steps,
        fights: mergeFights(steps.map((t, i) => stepFight(t, i, TABLES)).filter((f): f is Fight => !!f)),
        items: items.map(i => ({ item: item(i.name), role: i.role, step: 0, ...(i.shop ? { shop: i.shop } : {}) })),
        ...extra,
    };
}

test('sourceFindings flags earlier and later kills, pickup misses, shops, better drops and repeat shop visits', () => {
    const stages = [
        stage(1, 'thread-early', ['shop-buy varrock_fancy_dress'], {}, [{ name: 'Thread', role: 'buys', shop: 'varrock_fancy_dress' }]),
        stage(2, 'guards-early', ['scripts/aio-fighter.ts ardougne_guard MAX_KILLS=50']),
        stage(3, 'water-talisman', ['scripts/aio-fighter.ts wizard "UNTIL_ITEM=water talisman"'], {}, [{ name: 'Water talisman', role: 'farms' }]),
        stage(4, 'body-talisman', ['scripts/aio-fighter.ts ardougne_guard'], {}, [{ name: 'Body talisman', role: 'farms' }]),
        stage(5, 'thread-late', ['shop-buy varrock_fancy_dress'], {}, [{ name: 'Thread', role: 'buys', shop: 'varrock_fancy_dress' }, { name: 'Dragon bones', role: 'makes' }, { name: 'Water talisman', role: 'consumes' }]),
        stage(6, 'fire-talisman', ['scripts/aio-fighter.ts dark_wizard MAX_KILLS=600 "UNTIL_ITEM=fire talisman"'], {}, [{ name: 'Fire talisman', role: 'farms' }]),
        stage(7, 'pray-finish', ['scripts/aio-fighter.ts giant MAX_KILLS=900', 'scripts/aio-fighter.ts giant MAX_KILLS=900']),
    ];
    const lines = sourceFindings(stages, 2, sourcesOf, (row, supplier) => row === 'body-talisman' && supplier === 'guards-early').map(findingLine);
    // Stage 1 is passed: its thread buy is no repeat visit, and its fights are not counted.
    expect(lines.some(l => l.includes('plan-05-thread-late buys Thread'))).toBe(false);
    expect(lines).toContain('AUDIT info source plan-04-body-talisman farms Body talisman: earlier plan-02-guards-early (ardougne_guard) kills drop it (3/128, up to 50 kills: at most 1.2 expected), pickup yes; the planner counts it (suppliedBy) [guard.rs2:24]');
    expect(lines).toContain('AUDIT waste pickup plan-07-pray-finish giant (Edgeville dungeon) kills drop Body talisman (2/128), which plan-04-body-talisman farms, but the pickup filter skips it [giant.rs2:56; DUNGEON_GIANT_DROPS packages/workers/src/combat/melee-gather.ts]');
    expect(lines).toContain('AUDIT lever source plan-03-water-talisman farms Water talisman: later plan-06-fire-talisman (dark_wizard) kills drop it (2/128, about 64 kills: 1.0 expected), pickup yes; run fire-talisman first or let it supply water-talisman [dark_wizard.rs2:68]');
    expect(lines).toContain('AUDIT lever source plan-03-water-talisman farms Water talisman by kills (3/128), but shop magic_shop sells it at 4 coins [magic.inv:3]');
    // A better rate needs a spawn: the moss giant has none.
    expect(lines).toContain('AUDIT info source plan-03-water-talisman farms Water talisman at 3/128 a kill; Water elemental x4 drop it at 16/128 [elemental.rs2:9]');
    expect(lines.some(l => l.includes('Moss giant'))).toBe(false);
    expect(lines.filter(l => l.includes('plan-03-water-talisman farms Water talisman at'))).toHaveLength(1);
    expect(lines.filter(l => l.includes('plan-05-thread-late'))).toEqual([]);
    const withEarlyBuy = sourceFindings(stages, 1, sourcesOf).map(findingLine);
    expect(withEarlyBuy).toContain('AUDIT lever source plan-05-thread-late buys Thread at varrock_fancy_dress; plan-01-thread-early buys it at the same shop: buy both there in one visit [plan-stages.ts PLAN_ROWS.thread-late]');
    // An unpriced earlier supplier is a lever.
    expect(withEarlyBuy.some(l => l.startsWith('AUDIT lever source plan-04-body-talisman farms Body talisman: earlier plan-02-guards-early'))).toBe(true);
});

test('sourceFindings flags a stage whose own fight skips the item it farms, and a made item the runner skips', () => {
    const stages = [
        stage(1, 'dragons', ['scripts/route/ranged-dragons.ts 99']),
        stage(2, 'odd-farm', ['scripts/aio-fighter.ts wizard'], {}, [{ name: 'Fire talisman', role: 'farms' }, { name: 'Dragon bones', role: 'makes' }]),
    ];
    const lines = sourceFindings(stages, 0, sourcesOf).map(findingLine);
    expect(lines).toContain('AUDIT waste pickup plan-02-odd-farm farms Fire talisman with wizard, but the pickup filter skips it [CONFIGS.wizard.drops packages/workers/src/combat/melee-gather.ts]');
    expect(lines).toContain('AUDIT info source plan-02-odd-farm makes Dragon bones: earlier plan-01-dragons (ranged-dragons) kills drop it (always), pickup not modelled; the runner skips the step when owned (skipIfOwnedIds) [blue_dragon.rs2:8]');
});

const gearRec = (id: number, name: string, slot: string, bonuses: Record<string, number>, attack = 1, covers: string[] = []): GearRec =>
    ({ id, name, slot, covers, bonuses, requires: { skills: { attack } } });
const GEAR = new Map([
    gearRec(35, 'Excalibur', 'righthand', { slashAttack: 29, strength: 25 }, 20),
    gearRec(1333, 'Rune scimitar', 'righthand', { slashAttack: 45, strength: 44 }, 40),
    gearRec(4587, 'Dragon scimitar', 'righthand', { slashAttack: 67, strength: 66 }, 60),
    gearRec(1319, 'Rune 2h sword', 'righthand', { slashAttack: 69, strength: 70 }, 99, ['lefthand']),
    gearRec(1151, 'Black med helm', 'hat', { stabDefence: 9, slashDefence: 10, crushDefence: 8 }),
    gearRec(1540, 'Dragonfire shield', 'lefthand', { stabDefence: 20, slashDefence: 20, crushDefence: 20 }),
    gearRec(1191, 'Iron kiteshield', 'lefthand', { stabDefence: 10, slashDefence: 10, crushDefence: 10 }),
    gearRec(884, 'Iron arrow', 'quiver', { rangeStrength: 10 }),
    gearRec(890, 'Adamant arrow', 'quiver', { rangeStrength: 31 }),
].map(g => [g.id, g]));
const AXES = [
    { item: 'rune_axe', id: 1359, rank: 1, level: 41 }, { item: 'mithril_axe', id: 1355, rank: 3, level: 21 }, { item: 'bronze_axe', id: 1351, rank: 7, level: 1 },
];
const PICKS = [{ item: 'rune_pickaxe', id: 1275, rank: 1, level: 41 }, { item: 'bronze_pickaxe', id: 1265, rank: 6, level: 1 }];
const OWNED: Owned = {
    levels: { attack: 50, woodcutting: 30, mining: 99 },
    worn: [{ id: 35, slot: 3 }, { id: 1540, slot: 5 }],
    held: [{ id: 1333, count: 1 }, { id: 4587, count: 1 }, { id: 1151, count: 1 }, { id: 1191, count: 1 }, { id: 1355, count: 1 }, { id: 1265, count: 1 }, { id: 1359, count: 1 }, { id: 890, count: 50 }],
};

test('bestOwnedTool takes the best owned tier that the level allows', () => {
    expect(bestOwnedTool(AXES, OWNED, 30)!.item).toBe('mithril_axe');
    expect(bestOwnedTool(AXES, OWNED, 41)!.item).toBe('rune_axe');
    expect(bestOwnedTool(AXES, { ...OWNED, held: [] }, 99)).toBeUndefined();
});

test('kitFindings flags a kept weapon and armour, a pinned arrow and a tool that a later stage makes', () => {
    const stages = [
        stage(1, 'guards', ['scripts/aio-fighter.ts ardougne_guard']),
        stage(2, 'dark', ['scripts/aio-fighter.ts dark_wizard']),
        stage(3, 'wc-early', ['scripts/aio-skiller.ts woodcutting fresh45'], { train: { skill: 'Woodcutting', level: 99 } }),
        stage(4, 'dragons', ['scripts/route/ranged-dragons.ts 99 ARROW=iron_arrow']),
        stage(5, 'essence', ['scripts/aio-skiller.ts mining essence 3000 28']),
        stage(6, 'rune-pickaxe', ['shop-buy nurmof']),
    ];
    const lines = kitFindings(stages, 1, OWNED, GEAR, { axes: AXES, pickaxes: PICKS }).map(findingLine);
    // Attack 50: the rune scimitar (89) is the best wearable weapon; the dragon scimitar needs 60.
    expect(lines).toContain('AUDIT waste kit plan-01-guards ardougne_guard keeps the worn Excalibur (54); owned Rune scimitar scores 89 (best attack + strength) [knowledge/gear.json; status equipment, inventory and bank; melee-gather.ts combatLoadoutWanted]');
    expect(lines).toContain('AUDIT info kit plan-01-guards ardougne_guard keeps the worn armour; owned armour has more stab+slash+crush defence: hat empty (0) < Black med helm (27) [knowledge/gear.json; status equipment, inventory and bank; melee-gather.ts combatLoadoutWanted]');
    // The dark wizard config asks for the loadout step: no kit line.
    expect(lines.some(l => l.includes('plan-02-dark'))).toBe(false);
    expect(lines).toContain('AUDIT info kit plan-04-dragons step pins ARROW=iron_arrow; the account owns Adamant arrow (range strength 31); the bow tier is not checked [knowledge/gear.json; status inventory and bank]');
    expect(lines).toContain('AUDIT lever kit plan-05-essence mining uses the best owned bronze_pickaxe; later plan-06-rune-pickaxe gets rune_pickaxe (level 41): get it first [knowledge/skill-tools.json; status inventory and bank]');
    // Woodcutting 30 cannot use the owned rune axe, and no later stage makes an axe.
    expect(lines.some(l => l.includes('plan-03-wc-early'))).toBe(false);
    // The caller's loadout rule wins: a fight that runs the loadout step keeps no kit line.
    expect(kitFindings(stages, 1, OWNED, GEAR, { axes: AXES, pickaxes: PICKS }, () => true).some(f => f.stage === 'plan-01-guards')).toBe(false);
    // A two-handed weapon leaves the shield slot out.
    const twoHand = kitFindings(stages, 1, { ...OWNED, levels: { attack: 99 }, worn: [{ id: 1319, slot: 3 }] }, GEAR, { axes: AXES, pickaxes: PICKS }).map(findingLine);
    expect(twoHand.find(l => l.includes('plan-01-guards ardougne_guard keeps the worn armour'))).toContain('hat empty (0) < Black med helm (27)');
    expect(twoHand.find(l => l.includes('plan-01-guards ardougne_guard keeps the worn armour'))).not.toContain('lefthand');
    expect(twoHand.some(l => l.includes('plan-01-guards') && l.includes('waste kit'))).toBe(false);
});

const LEDGERS = (lines: string): LedgerSum => {
    const sum: LedgerSum = { ticks: 0, idle: 0, move: 0, standStill: 0, idleBy: {} };
    for (const l of lines.split('\n')) {
        const f = (k: string) => Number(new RegExp(` ?${k}=(\\d+)`).exec(l)?.[1] ?? 0);
        sum.ticks += f('LEDGER ticks'); sum.idle += f('idle'); sum.move += f('move'); sum.standStill += f('standStill');
    }
    return sum;
};

test('parseStageLog counts fresh and carried sessions of one account and skips the others', () => {
    const log = [
        '=== [2026-12-16T05:00:00Z] START plan-07-guards account=OtherIron release=x ===',
        'START 1 2 0',
        'LEDGER ticks=9999 idle=1 move=1 standStill=1 bot=OtherIron',
        '=== [2026-12-17T05:00:00Z] START plan-07-guards account=HaggisIron release=x ===',
        // A session carried in at tick 1000: only its ticks from here count, and its ledger counters are not kept.
        'DEPOSIT_RECEIPT {"account":"HaggisIron","tick":1000}',
        '[live-runner][plan-07-guards] [LIVE_HEALTH] tick=1100 pos=1,2,0',
        'LEDGER ticks=1200 idle=500 move=500 standStill=500 bot=HaggisIron',
        'START 3 4 0',
        '[live-runner][plan-07-guards] [LIVE_HEALTH] tick=150 pos=1,2,0',
        'LEDGER ticks=400 idle=40 move=100 standStill=20 bot=HaggisIron',
        'LEDGER ticks=777 idle=7 move=7 standStill=7 bot=SomeAlt',
        // A ledger with no session before it is carried in and ends at once: it counts nothing.
        'LEDGER ticks=5000 idle=1 move=1 standStill=1 bot=HaggisIron',
        'START 5 6 0',
        '[live-runner][plan-07-guards] [LIVE_HEALTH] tick=300 pos=1,2,0',
        // A lower tick with no login line here: a child process session.
        '[live-runner][plan-07-guards] [LIVE_HEALTH] tick=50 pos=1,2,0',
        '[live-runner][plan-07-guards] [LIVE_HEALTH] tick=80 pos=1,2,0',
        'SESSION_HANDOFF deferred=1',
        '=== [2026-12-17T06:00:00Z] START plan-08-next account=HaggisIron release=x ===',
        '[live-runner][plan-08-next] [LIVE_HEALTH] tick=900 pos=1,2,0',
        // A second attempt that carries a session in: it counts from its first tick here.
        '=== [2026-12-17T07:00:00Z] START plan-07-guards account=HaggisIron release=x ===',
        '[live-runner][plan-07-guards] [LIVE_HEALTH] tick=500 pos=1,2,0',
        '[live-runner][plan-07-guards] [LIVE_HEALTH] tick=520 pos=1,2,0',
    ].join('\n');
    const live = parseStageLog('plan-07-guards', log, 'haggisiron', { ledgers: LEDGERS })!;
    expect(live).toEqual({ stage: 'plan-07-guards', row: 'guards', ticks: 200 + 400 + 300 + 80 + 20, logins: 2, attempts: 2, ledger: { ticks: 400, idle: 40, move: 100, standStill: 20, idleBy: {} } });
    expect(parseStageLog('plan-09-none', log, 'HaggisIron', { ledgers: LEDGERS })).toBeNull();
});

test('tickFindings flags a row past 1.5x its planner ticks with its waste counters, and a row the planner gives no ticks', () => {
    const live = (stage: string, ticks: number, ledger: LedgerSum | null = null): StageLive => ({ stage, row: stage.replace(/^plan-\d+-/, ''), ticks, logins: 2, attempts: 1, ledger });
    const planned = (row: string) => ({ talisman: 1000, quest: 1000 } as Record<string, number>)[row];
    const lines = tickFindings([
        live('plan-10-talisman', 1200, { ticks: 1000, idle: 300, move: 200, standStill: 100, idleBy: { combat: 90, 'after:walkTo': 50, bank: 10, login: 1 } }),
        live('plan-12-talisman', 400),
        live('plan-11-quest', 1500),
        live('plan-13-free', 300),
        live('plan-14-zero', 0),
    ], planned).map(findingLine);
    expect(lines).toEqual([
        'AUDIT waste ticks plan-10-talisman+plan-12-talisman live 1600 t against planned 1000 t (1.6x, 600 t over); logins 4 in 2 attempts; ledger 1000 t: idle 30%, move 20%, standing still 10%, idle by combat:90,after:walkTo:50,bank:10 [.practice/ironman-live-run/logs/plan-10-talisman.log]',
        'AUDIT info ticks plan-13-free live 300 t; the planner gives the row no ticks (logins 2 in 1 attempt; ledger 0 t: idle ?, move ?, standing still ?) [.practice/ironman-live-run/logs/plan-13-free.log]',
    ]);
});

test('benchFindings compares each bench start with the account at the stage', () => {
    const stages = [
        stage(1, 'ranged-30', [], { train: { skill: 'Ranged', level: 30 } }),
        stage(2, 'dragons', ['scripts/route/ranged-dragons.ts 99'], { train: { skill: 'Ranged', level: 99 } }),
        stage(3, 'curse', ['scripts/aio-skiller.ts magic own-curse 66'], { train: { skill: 'Magic', level: 66 } }),
        stage(4, 'wc', ['woodcutting'], { train: { skill: 'Woodcutting', level: 99 } }),
    ];
    const owned: Owned = { levels: { ranged: 1, magic: 65, woodcutting: 80, agility: 82 }, worn: [], held: [{ id: 884, count: 10 }] };
    const cases: Record<string, { key: string; skills?: Record<string, number>; inventory?: { id: number; count: number }[]; bank?: { id: number; count: number }[]; coins?: number }[]> = {
        dragons: [{ key: 'extra:dragon-trip', skills: { Ranged: 93, Agility: 99 }, inventory: [{ id: 884, count: 5 }, { id: 536, count: 1 }, { id: 995, count: 200 }], coins: 500 }],
        'ranged-30': [{ key: 'extra:chickens', skills: { Ranged: 20 } }],
        curse: [{ key: 'extra:essence', skills: { Runecraft: 99, Agility: 99 } }],
        wc: [{ key: 'extra:wc', skills: { Attack: 60 }, bank: [{ id: 995, count: 50 }] }],
    };
    const lines = benchFindings(stages, 1, row => cases[row] ?? [], owned, id => idx.byId(id)?.name ?? String(id)).map(findingLine);
    const ev = (k: string) => `[bench case ${k} presetConfig (scripts/measure/*bench-cases.ts)]`;
    expect(lines).toEqual([
        `AUDIT waste bench plan-01-ranged-30 bench extra:chickens starts higher than the account at this stage: Ranged 20>1 ${ev('extra:chickens')}`,
        // Ranged 30 comes from the earlier stage ranged-30, so the account has 30 at the dragons, not 1.
        `AUDIT waste bench plan-02-dragons bench extra:dragon-trip starts higher than the account at this stage: Ranged 93>30, Agility 99>82 ${ev('extra:dragon-trip')}`,
        `AUDIT info bench plan-02-dragons bench extra:dragon-trip holds what the account does not own now: Dragon bones, 700 coins (the account has 0) ${ev('extra:dragon-trip')}`,
        `AUDIT info bench plan-03-curse bench extra:essence starts higher than the account at this stage: Runecraft 99>1, Agility 99>82 ${ev('extra:essence')}`,
        `AUDIT info bench plan-03-curse bench extra:essence starts Magic 1; the account starts it at 65 ${ev('extra:essence')}`,
        `AUDIT info bench plan-04-wc bench extra:wc starts higher than the account at this stage: Attack 60>1 ${ev('extra:wc')}`,
        `AUDIT info bench plan-04-wc bench extra:wc starts Woodcutting 1; the account starts it at 80 ${ev('extra:wc')}`,
        `AUDIT info bench plan-04-wc bench extra:wc holds what the account does not own now: 50 coins (the account has 0) ${ev('extra:wc')}`,
    ]);
});

test('summaryLine counts severities and names the first waste stages once', () => {
    const f = (severity: 'waste' | 'lever' | 'info', stage: string) => ({ check: 'kit' as const, severity, stage, text: 't', evidence: 'e' });
    expect(summaryLine('HaggisIron', 47, [f('waste', 'plan-48-a'), f('waste', 'plan-48-a'), f('lever', 'plan-49-b'), f('info', 'plan-50-c'), f('waste', 'plan-51-d'), f('waste', 'plan-52-e'), f('waste', 'plan-53-f')]))
        .toBe('IRONMAN_STAGE_AUDIT account=HaggisIron stages=47 waste=5 lever=1 info=1 top=kit:plan-48-a,kit:plan-51-d,kit:plan-52-e');
    expect(summaryLine('A', 0, [])).toBe('IRONMAN_STAGE_AUDIT account=A stages=0 waste=0 lever=0 info=0');
});

test('readStageAudits reads whole summaries and stageAuditAlert names the accounts with waste', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'stage-audit-')), 'audits');
    expect(readStageAudits(dir)).toEqual([]);
    mkdirSync(dir);
    const at = 1_000_000_000;
    writeFileSync(join(dir, 'HaggisIron.json'), JSON.stringify({ account: 'HaggisIron', at, from: 'plan-24-wc', stages: 47, waste: 4, lever: 7, info: 55, line: 'x', findings: [] }));
    writeFileSync(join(dir, 'IronKilt.json'), JSON.stringify({ account: 'IronKilt', at, from: 'plan-55-x', stages: 16, waste: 0, lever: 1, info: 2, line: 'y' }));
    writeFileSync(join(dir, 'Broken.json'), '{"account":');
    writeFileSync(join(dir, 'notes.txt'), 'not json');
    const audits = readStageAudits(dir);
    expect(audits.map(a => a.account)).toEqual(['HaggisIron', 'IronKilt']);
    expect(stageAuditAlert(audits, at + 2 * 3_600_000)).toBe('stage audit HaggisIron waste 4, lever 7 from plan-24-wc (2.0 h old)');
    expect(stageAuditAlert(audits.filter(a => a.waste === 0), at)).toBeNull();
});

test('a trip clock is not a login, and STAGE_LEDGER gives the ticks of the last session (DeadHaggis plan-49)', () => {
    const stage = 'plan-49-ranged-dragons';
    const log = [
        '=== [test] START ' + stage + ' account=Runner ===',
        'DEPOSIT_RECEIPT {"tick":350}',
        'COMBAT_TRIP {"phase":"bank-open","tick":0}',
        '[LIVE_HEALTH] tick=409',
        'COMBAT_TRIP {"phase":"fight","tick":5410}',
        '[LIVE_HEALTH] tick=5653',
        'COMBAT_TRIP {"phase":"walk 2946,3368","tick":5073}',
    ];
    const ticks = () => parseStageLog(stage, log.join('\n'), 'Runner', { ledgers: LEDGERS })?.ticks;
    expect(ticks()).toBe(5653 - 350);
    log.push('STAGE_LEDGER {"stage":"' + stage + '","bot":"Runner","ticks":5455}');
    expect(ticks()).toBe(5455);
    // A stage with a relog: the first session keeps its LEDGER ticks, the last one has both lines.
    log.splice(1, log.length, 'START 1 2 0', 'LEDGER ticks=100 bot=Runner', 'START 1 2 0', '[LIVE_HEALTH] tick=40',
        'LEDGER ticks=60 bot=Runner', 'STAGE_LEDGER {"stage":"' + stage + '","bot":"Runner","ticks":60}');
    expect(ticks()).toBe(160);
    // A health line after the LEDGER line does not hide the closed session from STAGE_LEDGER (NotHaggis plan-51).
    log.splice(1, log.length, '[LIVE_HEALTH] tick=5521', 'LEDGER ticks=7751 bot=Runner', '[LIVE_HEALTH] tick=7751',
        'STAGE_LEDGER {"stage":"' + stage + '","bot":"Runner","ticks":2422}');
    expect(ticks()).toBe(2422);
    // A worker START inside the session is no relog: the health clock goes on (DeadHaggis plan-39).
    log.splice(1, log.length, 'START 1 2 0', '[LIVE_HEALTH] tick=3351', 'START 1 2 0', '[LIVE_HEALTH] tick=3505', '[LIVE_HEALTH] tick=4705');
    expect(parseStageLog(stage, log.join('\n'), 'Runner', { ledgers: LEDGERS })).toMatchObject({ ticks: 4705, logins: 1 });
});

test('a delayed LIVE_HEALTH snapshot cannot add a second copy of an RC session', () => {
    const stage = 'plan-77-rc-fire-yanille';
    const log = [
        '=== [test] START ' + stage + ' account=Runner ===',
        'START 3279 3182 0',
        '[LIVE_HEALTH] tick=22590',
        'RUNE_BANK_ACTION {"tick":22625,"stage":"altar","phase":"end"}',
        '[LIVE_HEALTH] tick=22621',
        'RUNE_BANK_ACTION {"tick":22626,"stage":"altar","phase":"end"}',
        '[LIVE_HEALTH] tick=22623',
    ];
    expect(parseStageLog(stage, log.join('\n'), 'Runner', { ledgers: LEDGERS })?.ticks).toBe(22626);
    log.push('LEDGER ticks=22973 bot=Runner');
    expect(parseStageLog(stage, log.join('\n'), 'Runner', { ledgers: LEDGERS })?.ticks).toBe(22973);
});

test('an account with the historical max still has Slayer, Overall and Quest Points open', () => {
    const m = { ...auditBoards, xp99: 998458, xpAt: () => 0 };
    expect(new Set(m.skills).size).toBe(20);
    expect(m.maxQp).toBe(147);
    const xp = Object.fromEntries(m.skills.filter(s => s !== 'slayer').map(s => [s, m.xp99]));
    const r = { stage: 'plan-01-qp-fenkenstrain', index: 1, row: 'qp-fenkenstrain', ticks: 1200, quests: ['Creature of Fenkenstrain'] };
    const rewards = new Map<string, QuestReward>([['Other quests', { qp: 145, xp: [] }], [r.quests[0]!, { qp: 2, xp: [['Thieving', 25000]] }]]);
    const account = { xp, questsDone: new Set(['Other quests']) };
    const findings = deadXpFindings([r], 0, account, rewards, m, 0);
    expect(findings[0]?.text).toContain('3 open boards = 3600 board ticks');
    expect(findings[0]?.text).toContain('moves 1 of them');
});

test('deadXpFindings flags rows that put most board ticks on boards they do not move, with mostly dead XP', () => {
    const rewards = new Map<string, QuestReward>([
        ['Done Q', { qp: 2, xp: [] }], ['Q0', { qp: 1, xp: [] }], ['Merlin', { qp: 3, xp: [] }], ['Heroes', { qp: 1, xp: [['Attack', 40], ['Mining', 70]] }],
        ['Legends', { qp: 4, xp: [] }], ['Cook Q', { qp: 1, xp: [['Cooking', 30], ['Attack', 40]] }], ['Cook2', { qp: 0, xp: [['Cooking', 10]] }],
        ['Tiny', { qp: 1, xp: [] }],
    ]);
    const row = (index: number, row: string, ticks: number | undefined, extra: Partial<XpRow> = {}): XpRow =>
        ({ stage: `plan-0${index}-${row}`, index, row, ticks, quests: [], ...extra });
    const rows: XpRow[] = [
        row(0, 'before', 9000, { quests: ['Q0'] }),
        row(1, 'qp-only', 3000, { quests: ['Merlin', 'Nope'] }),
        // A whole quest row takes its measured XP before its planner XP and the reward table.
        row(2, 'measured', 3000, { quests: ['Heroes'], xp: { fishing: 999 }, measured: { xp: { attack: 90, mining: 60, sailing: 7 }, src: 'live receipts K plan-09-heroes', quests: ['Heroes'] } }),
        // Merlin is done (row 1): only Legends counts, from the table; its planner XP is for the whole row.
        row(3, 'legends', 3000, { quests: ['Legends', 'Merlin'], xp: { attack: 50 } }),
        // A quest done before: the table XP of the other quests (Merlin counts once), no measured or planner XP.
        // It moves 3 of 6 open boards, so it is not flagged.
        row(4, 'half', 9000, { quests: ['Done Q', 'Merlin', 'Cook Q'], xp: { fishing: 1000 }, measured: { xp: { cooking: 500 }, src: 'm' } }),
        row(5, 'train', 5000, { quests: ['Cook2'], xp: { fishing: 3000 }, train: { skill: 'cooking', level: 99, side: { mining: 2 } } }),
        row(6, 'small', 100, { quests: ['Tiny'], xp: { fishing: 100 } }),
        row(7, 'nonquest', 20000, { xp: { cooking: 5 }, qp: 1, measured: { xp: { fishing: 50 }, src: 'm' } }),
        row(8, 'unplaced', undefined, { xp: { cooking: 500 } }),
    ];
    const skills = ['attack', 'mining', 'cooking', 'fishing', 'magic', 'agility'];
    const account: XpAccount = { xp: { attack: 100, mining: 50 }, questsDone: new Set(['Done Q']) };
    const model: XpModel = { skills, xp99: 100, xpAt: l => (l >= 99 ? 100 : l), maxQp: 11 };
    const quests = 'packages/dashboard/client-assets/quest-rewards.json';
    expect(deadXpFindings(rows, 1, account, rewards, model).map(findingLine)).toEqual([
        `AUDIT lever deadxp plan-01-qp-only 3000 t x 7 open boards = 21000 board ticks; moves 1 of them, so 18000 board ticks go to the 6 it does not move: QP only (3 QP); split it and move it late; no reward row for Nope [planRowTicks(qp-only); ${quests}]`,
        'AUDIT lever deadxp plan-02-measured 3000 t x 7 open boards = 21000 board ticks; moves 3 of them, so 12000 board ticks go to the 4 it does not move: 1 QP, live XP 50, dead XP 100 (attack 90, mining 10); split it and move it late [planRowTicks(measured); live receipts K plan-09-heroes]',
        `AUDIT lever deadxp plan-03-legends 3000 t x 6 open boards = 18000 board ticks; moves 1 of them, so 15000 board ticks go to the 5 it does not move: QP only (4 QP); split it and move it late [planRowTicks(legends); ${quests}]`,
        `AUDIT lever deadxp plan-05-train 5000 t x 5 open boards = 25000 board ticks; moves 2 of them, so 15000 board ticks go to the 3 it does not move: 0 QP, live XP 70, dead XP 120 (mining 120); its cooking work makes dead side XP: a method without it can be faster [planRowTicks(train); ${quests}]`,
        'AUDIT lever deadxp plan-07-nonquest 20000 t x 3 open boards = 60000 board ticks; moves 0 of them, so 60000 board ticks go to the 3 it does not move: 1 QP, live XP 0, dead XP 5 (cooking 5); split it and move it late [planRowTicks(nonquest); ironman-boards.json nonquest]',
    ]);
    expect(deadXpFindings(rows, 1, account, rewards, model, 20001).map(f => f.stage)).toEqual(['plan-07-nonquest']);
    expect(account.xp.mining).toBe(50);
    // A measure from an older shape of the row (other quests) gives way to the planner XP.
    for (const old of [['Merlin', 'Other'], ['Other']]) {
        const split = row(0, 'split', 20000, { quests: ['Merlin'], xp: { attack: 5 }, measured: { xp: { cooking: 50 }, src: 'm', quests: old } });
        expect(deadXpFindings([split], 0, account, rewards, model).map(f => f.evidence)).toEqual(['planRowTicks(split); ironman-boards.json split']);
    }
    // With every skill at 99, Overall is complete too: only the Quest Points board is open.
    const maxed: XpAccount = { xp: Object.fromEntries(skills.map(s => [s, 100])), questsDone: new Set() };
    expect(deadXpFindings([row(0, 'late', 20000, { xp: { attack: 5 } })], 0, maxed, rewards, model).map(f => f.text.split(';')[0]))
        .toEqual(['20000 t x 1 open boards = 20000 board ticks']);
});

test('measuredRowXp takes the XP between receipts of the latest account run that passed the row', () => {
    const r = (account: string, stage: string, finishedAt: string, skills?: Record<string, number>, pass = true, quests?: string[]): ReceiptLike =>
        ({ account, stage, finishedAt, pass, ...(skills ? { state: { skills } } : {}), ...(quests ? { outputs: { questsComplete: quests } } : {}) });
    const got = measuredRowXp([
        r('A', 'plan-00-start', '1', { Attack: 0, Mining: 10 }),
        r('A', 'plan-05-heroes', '2', { Attack: 30, Mining: 10 }, false),
        r('A', 'plan-05-heroes', '3', { Attack: 50, Mining: 15 }),
        r('A', 'plan-06-crest', '4', { Attack: 60, Mining: 15 }, false),
        r('A', 'plan-07-x', '5'),
        r('A', 'plan-08-y', '6', { Attack: 70, Mining: 5 }),
        r('B', 'plan-09-heroes', '9', { Attack: 20, Mining: 0 }, true, ['Heroes']),
        r('B', 'plan-00-start', '1', { Attack: 0 }),
        r('B', 'plan-10-ghost', '8', { Attack: 5 }),
        r('B', 'plan-10-ghost', '85', { Attack: 7 }, false),
        r('C', 'plan-03-heroes', '7', { Attack: 900 }),
        r('C', 'plan-04-heroes', '0', { Attack: 0 }),
    ]);
    expect(Object.fromEntries(got)).toEqual({
        heroes: { xp: { attack: 13 }, src: 'live receipts B plan-09-heroes', quests: ['Heroes'] },
        ghost: { xp: { attack: 7 }, src: 'live receipts B plan-10-ghost' },
        y: { xp: { attack: 10 }, src: 'live receipts A plan-08-y' },
    });
});
