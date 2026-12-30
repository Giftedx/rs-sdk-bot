// The Ironman plan's quest rows against the quest worker's own gates. The sweep worker skips a quest below
// QUEST_SKILLS (packages/workers/src/quest/chain.ts runQuestChain) and refuses it below QUEST_POINTS_REQUIRED or
// without QUEST_PREREQUISITES (modes.ts assessQuestReadiness), so a row's gates must cover its quests' gates: otherwise
// the optimizer can place a quest where the live worker will not run it.
import { expect, test } from 'bun:test';
import { QUEST_SKILLS } from '../../workers/src/quest/chain';
import { QUEST_PREREQUISITES } from '../../workers/src/quest/modes';
import { QUEST_POINTS_REQUIRED } from '../../workers/src/quest/resume';
import { LATE_QUESTS, lateQuestRow, withQuestMoves } from '../src/ironman-schedule';
import { withPublicIronmanActivities, loadIronmanActivities, type IronmanActivity } from '../src/ironman-model';

// The quests each quest row completes, by the worker's quest key where the worker tables name one.
const ROW_QUESTS: Readonly<Record<string, readonly string[]>> = {
    'cooks-assistant': ['cook'], 'sheep-shearer': ['sheep'], 'restless-ghost': ['priest'], 'rune-mysteries': ['runemysteries'],
    'qp-free-early': ['arrav'], 'qp-free-late': ['rj', 'demon', 'haunted', 'prince', 'cog'], 'witchs-potion': ['hetty'],
    'dorics-quest': ['doric'], 'druidic-ritual': ['druid'], 'imp-catcher': ['imp'], 'plague-city': ['elena'],
    waterfall: ['waterfall'], 'fight-arena': ['arena'], 'tree-gnome-village': ['tree'],
    'qp-early-xp': ['gobdip', 'murder', 'observatory'], 'qp-early-late': ['hazeel', 'monk', 'sheepherder', 'fluffs', 'hunt', 'blackknight'],
    'knights-sword': ['squire'], 'vampire-slayer': ['vampire'], 'tourist-trap': ['desertrescue'], 'witchs-house': ['ball'],
    'sea-slug': ['seaslug'], 'fishing-contest': ['fishingcompo'], 'dwarf-cannon': ['dwarfcannon'], 'grand-tree': ['grandtree'],
    watchtower: ['itwatchtower'], biohazard: ['biohazard'], 'merlins-crystal': ['merlin'], 'holy-grail': ['grail'],
    'qp-mid-skilling': ['elemental', 'chompybird', 'scorpion', 'zanaris'], 'qp-mid-late': ['totem', 'tbwt'],
    'shilo-village': ['junglepotion', 'zombiequeen'], 'dragon-slayer': ['dragon'], 'heroes-quest': ['hero'], 'dig-site': ['dig'],
    'family-crest': ['crest'], 'underground-pass': ['upass'],
    'qp-fenkenstrain': ['fenk'],
    'qp-morytania-chain': ['priestperil', 'druidspirit', 'mortton', 'routequest', 'hauntedmine'],
    'qp-troll-chain': ['death', 'troll', 'eadgar', 'trolllove'], 'qp-frem-ikov-misc': ['horror', 'ikov', 'viking', 'misc'],
    regicide: ['regicide'], 'monkey-madness': ['mm'], 'legends-quest': ['legends'],
};
// Worker keys with no row of their own: the quest sweep that does them, or none (not in the plan).
const DONE_INSIDE: Readonly<Record<string, string | null>> = {
    barcrawl: 'scorpion', // packages/workers/src/quest/sweep.ts scorpionBarcrawlNeeds
    magearena: null, // no quest points
};

/** Quests that no row has: the cut of this name plays one at the end of the last open row (lateQuestRow), and only an account order with the cut has its point. */
const DONE_BY_CUT: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(LATE_QUESTS).map(([cut, q]) => [q.quest, cut]));

const cost = { source: 'gate test', coins: 50, relogs: { floor: 0, realistic: 0 } };
const rows = withPublicIronmanActivities(loadIronmanActivities(), {
    slayer: { ...cost, endPlace: 'falador', xpPerTick: { floor: 25, realistic: 20 } },
    fenkenstrain: { ...cost, ticks: { floor: 76, realistic: 101 } },
});
const byId = new Map(rows.map(a => [a.id, a]));
const rowOf = new Map<string, string>();
for (const [row, quests] of Object.entries(ROW_QUESTS)) for (const q of quests) rowOf.set(q, row);

function upstream(a: IronmanActivity, seen = new Set<string>()): Set<string> {
    for (const r of a.requires ?? []) {
        if (seen.has(r)) continue;
        seen.add(r);
        upstream(byId.get(r)!, seen);
    }
    return seen;
}

test('every quest row is mapped and every worker quest key has a row', () => {
    expect(rows.filter(a => a.kind === 'quest' && !ROW_QUESTS[a.id]).map(a => a.id)).toEqual([]);
    for (const row of Object.keys(ROW_QUESTS)) expect(byId.get(row)?.kind).toBe('quest');
    const keys = new Set([...Object.keys(QUEST_SKILLS), ...Object.keys(QUEST_PREREQUISITES), ...Object.values(QUEST_PREREQUISITES).flat(), ...Object.keys(QUEST_POINTS_REQUIRED)]);
    const unmapped = [...keys].filter(k => !rowOf.has(k) && !(k in DONE_INSIDE) && !(k in DONE_BY_CUT));
    expect(unmapped).toEqual([]);
    const order = [...byId.keys()], row = lateQuestRow(order, rows)!;
    for (const cut of Object.values(DONE_BY_CUT)) {
        const plays = new Map(withQuestMoves(order, rows, [cut]).map(a => [a.id, a]));
        expect(plays.get(row)!.qp).toBe((byId.get(row)!.qp ?? 0) + LATE_QUESTS[cut]!.qp);
    }
});

test('the late quests stand behind the last open board of an order', () => {
    // An order with its quests before Runecraft and Slayer, and one with its quests behind them.
    expect(lateQuestRow(['qp-fenkenstrain', 'rc-fire-yanille', 'slayer-99'], rows)).toBe('slayer-99');
    expect(lateQuestRow(['rc-fire-yanille', 'slayer-99', 'qp-fenkenstrain'], rows)).toBe('qp-fenkenstrain');
});

test("each quest row's gates cover the quest worker's level, QP and quest gates", () => {
    const gaps: string[] = [];
    for (const [rowId, quests] of Object.entries(ROW_QUESTS)) {
        const row = byId.get(rowId)!;
        const before = upstream(row);
        quests.forEach((q, i) => {
            for (const [skill, need] of Object.entries(QUEST_SKILLS[q] ?? {})) {
                const have = (row.minLevel as Record<string, number> | undefined)?.[skill] ?? 1;
                if (have < need) gaps.push(`${rowId}/${q}: ${skill} ${need}, row gate ${have}`);
            }
            const qp = QUEST_POINTS_REQUIRED[q];
            if (qp !== undefined && (row.minQp ?? 0) < qp) gaps.push(`${rowId}/${q}: ${qp} QP, row gate ${row.minQp ?? 0}`);
            for (const pre of QUEST_PREREQUISITES[q] ?? []) {
                const inside = DONE_INSIDE[pre];
                const preRow = inside ? rowOf.get(inside) : rowOf.get(pre);
                if (!preRow) { gaps.push(`${rowId}/${q}: needs ${pre}, which no row does`); continue; }
                // A quest earlier in the same row counts; the row's order is the listed order.
                if (preRow === rowId ? !quests.slice(0, i).includes(inside ?? pre) : !before.has(preRow)) {
                    gaps.push(`${rowId}/${q}: needs ${pre} (row ${preRow}) first`);
                }
            }
        });
    }
    expect(gaps).toEqual([]);
});
