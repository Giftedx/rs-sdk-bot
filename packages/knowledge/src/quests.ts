import { cleanLines } from './text';

// The journal and gear sources must resolve the same quest, even when a component uses a display name.
export function questFolder(key: string): string {
    if (key === 'fortress') return 'quest_blackknight';
    if (key === 'creatureoffenkenstrain') return 'quest_fenk';
    if (key === 'ahoy') return 'quest_ghostsahoy';
    return `quest_${key}`;
}

// The project's name of a quest whose label on the quest list has another spelling. Gates, receipts and saved states use
// this name.
const JOURNAL_NAMES: Record<string, string> = {
    fortress: "Black Knight's Fortress",
    hero: "Hero's Quest",
    routequest: 'In Search of the Myreque',
    mortton: 'Shades of Mortton',
};
export const questJournalLabel = (key: string, text: string): string => JOURNAL_NAMES[key] ?? text;

// Quest facts for the planner: progress varp, its complete value, quest points, and the XP rewards.
// Sources: general/scripts/quests.rs2 [proc,count_questpoints], general/configs/quest.constant,
// quests/<folder>/configs/*.varp and quests/<folder>/scripts/*.rs2.

export interface Quest {
    varp: string;
    alternatives?: string[]; // other varps that also complete it (e.g. phoenixgang for blackarmgang)
    folder: string | null;
    complete: number;
    questPoints: number;
    // Whole XP (stat_advance values are tenths), only from blocks that set the varp to its complete value,
    // so XP from repeatable in-quest activities is not counted.
    xp: { skill: string; xp: number; src: string }[];
    src: string; // the count_questpoints line for this quest
    // Item ids that the quest folder's scripts take from the pack (`inv_del(inv, <item>, ...)` with a named item),
    // coins left out, sorted. The quest uses these up: an account that runs it holds fewer after it. Present when the
    // build passes the item ids; a quest with no folder has none.
    takes?: number[];
    // Pack slots that the quest folder's gives (`inv_add(inv, <item>, <count>)`) can fill, coins left out: one slot
    // for a stackable item, the largest count for any other. An upper bound: it counts every give as held at once.
    // Present when the build passes the stackable item names.
    giveSlots?: number;
}

const COINS_NAME = 'coins';
const INV_DEL = /\binv_del\(\s*inv\s*,\s*([a-z_][a-z0-9_]*)\s*,/g;
const INV_ADD = /\binv_add\(\s*inv\s*,\s*([a-z_][a-z0-9_]*)\s*,\s*([^)]*)\)/g;

/**
 * The pack slots that `files` can fill with `inv_add(inv, <name>, <count>)`, coins left out: one slot for a stackable
 * item, the largest literal count for any other. A count that is not a literal (`$count`, `min(30, %x)`) can fill the
 * pack, so it counts 28.
 */
export function questGiveSlots(files: readonly { text: string }[], itemIds: ReadonlyMap<string, number>, stackable: ReadonlySet<string>): number {
    const most = new Map<string, number>();
    for (const f of files) {
        for (const line of cleanLines(f.text)) {
            for (const m of line.matchAll(INV_ADD)) {
                const name = m[1]!;
                if (name === COINS_NAME || !itemIds.has(name)) continue;
                const count = m[2]!.trim();
                const slots = stackable.has(name) ? 1 : /^\d+$/.test(count) ? Math.min(28, Number(count)) : 28;
                most.set(name, Math.max(most.get(name) ?? 0, slots));
            }
        }
    }
    return Math.min(28, [...most.values()].reduce((a, b) => a + b, 0));
}

/** The item ids that `files` take from the pack with `inv_del(inv, <name>, ...)`, coins left out, sorted. */
export function questTakes(files: readonly { text: string }[], itemIds: ReadonlyMap<string, number>): number[] {
    const out = new Set<number>();
    for (const f of files) {
        for (const line of cleanLines(f.text)) {
            for (const m of line.matchAll(INV_DEL)) {
                const id = m[1] === COINS_NAME ? undefined : itemIds.get(m[1]!);
                if (id !== undefined) out.add(id);
            }
        }
    }
    return [...out].sort((a, b) => a - b);
}

export function parseConstants(text: string, file: string): Map<string, { value: number; src: string }> {
    const out = new Map<string, { value: number; src: string }>();
    cleanLines(text).forEach((l, i) => {
        const m = l.match(/^\^(\w+)\s*=\s*(-?\d+)$/);
        if (m) out.set(m[1]!, { value: Number(m[2]), src: `${file}:${i + 1}` });
    });
    return out;
}

// Splits a script into [trigger] blocks, keeping each line's 1-based number.
function blocks(text: string): { line: number; text: string }[][] {
    const out: { line: number; text: string }[][] = [];
    cleanLines(text).forEach((l, i) => {
        if (/^\[\w+,[^\]]+\]/.test(l) || out.length === 0) out.push([]);
        out[out.length - 1]!.push({ line: i + 1, text: l });
    });
    return out;
}

const COND = /^%(\w+)\s*(?:=|>=)\s*\^(\w+)$/;
const BIT_COND = /^testbit\(%(\w+),\s*\^(\w+)\)\s*=\s*\^true$/;
const COG_COND = /^~get_cog_progress\s*=\s*\^(\w+)$/;

function parseClause(clause: string): { varp: string; completeName: string; bit: boolean } | null {
    const c = clause.match(COND);
    if (c) return { varp: c[1]!, completeName: c[2]!, bit: false };
    const b = clause.match(BIT_COND);
    if (b) return { varp: b[1]!, completeName: b[2]!, bit: true };
    const g = clause.match(COG_COND);
    if (g) return { varp: 'cogquest', completeName: g[1]!, bit: false };
    return null;
}

export function buildQuests(input: {
    constants: Map<string, { value: number; src: string }>;
    proc: { text: string; file: string };
    varpFolders: Map<string, string>;
    folderScripts: Map<string, { text: string; file: string }[]>;
    // Item ids by debugname, for each quest's `takes`.
    itemIds?: ReadonlyMap<string, number>;
    // Debugnames of the stackable items, for each quest's `giveSlots`.
    stackable?: ReadonlySet<string>;
}): { quests: Quest[]; skipped: { line: string; text: string }[] } {
    const quests: Quest[] = [];
    const skipped: { line: string; text: string }[] = [];
    const lines = cleanLines(input.proc.text);
    lines.forEach((l, i) => {
        const qp = lines[i + 1]?.match(/add\(\$questpoints, \^(\w+)\)/);
        if (!qp) return; // not a quest-point line (random rolls, recount checks, ...)
        const inner = l.match(/^if \((.*)\) \{$/)?.[1];
        const conds = inner?.split('|').map(c => parseClause(c.trim()));
        const points = input.constants.get(qp[1]!);
        if (!conds || conds.some(c => !c) || !points) { skipped.push({ line: `${input.proc.file}:${i + 1}`, text: l }); return; }
        const [first, ...rest] = conds as { varp: string; completeName: string; bit: boolean }[];
        const complete = input.constants.get(first.completeName);
        if (!complete) { skipped.push({ line: `${input.proc.file}:${i + 1}`, text: l }); return; }
        const varp = first.varp;
        const c = first.completeName;
        const stem = varp.replace(/(?:_quest|quest)$/, '');
        const setsComplete = new RegExp(
            `%${varp}\\s*=\\s*\\^${c}\\s*;|~\\w+\\(\\s*\\^${c}\\s*\\)|~cog_update_main_quest_step\\(\\s*\\^${c}\\s*\\)|setbit\\(\\s*%${varp}\\s*,\\s*\\^${c}\\s*\\)`,
        );
        const queueComplete = new RegExp(`~send_quest_complete2?\\(\\s*questlist:(?:${varp}|${stem})\\b`);
        let folder = input.varpFolders.get(varp) ?? null;
        if (!folder) {
            for (const [candidate, files] of input.folderScripts) {
                if (files.some(f => setsComplete.test(f.text))) { folder = candidate; break; }
            }
        }
        if (!folder) {
            for (const [candidate, files] of input.folderScripts) {
                if (files.some(f => queueComplete.test(f.text))) { folder = candidate; break; }
            }
        }
        // The Feud ends in the script of an area (ali_morrisane.rs2), so its folder comes from the name of the varp.
        if (!folder) {
            const named = `quest_${varp.replace(/(?:_var|_quest|quest)$/, '')}`;
            if (input.folderScripts.has(named)) folder = named;
        }
        // Completion is set directly (`%varp = ^x_complete`), via bitfield (`setbit`), or via a setter/complete queue.
        const xp: Quest['xp'] = [];
        const folderFiles = folder ? input.folderScripts.get(folder) ?? [] : [];
        const addBlockXp = (b: { line: number; text: string }[], file: string) => {
            for (const x of b) for (const a of x.text.matchAll(/stat_advance\((\w+),\s*(\d+)\)/g)) {
                xp.push({ skill: a[1]!, xp: Number(a[2]) / 10, src: `${file}:${x.line}` });
            }
        };
        for (const f of folderFiles) {
            for (const b of blocks(f.text)) {
                if (b.some(x => setsComplete.test(x.text))) addBlockXp(b, f.file);
            }
        }
        if (xp.length === 0) {
            for (const f of folderFiles) {
                for (const b of blocks(f.text)) {
                    if (/^\[queue,[^\]]+\]/.test(b[0]?.text ?? '') && b.some(x => queueComplete.test(x.text))) {
                        addBlockXp(b, f.file);
                    }
                }
            }
        }
        quests.push({
            varp,
            ...(rest.length ? { alternatives: rest.map(x => x.varp) } : {}),
            folder,
            complete: first.bit ? (1 << complete.value) : complete.value,
            questPoints: points.value,
            xp,
            src: `${input.proc.file}:${i + 1}`,
            ...(input.itemIds ? { takes: questTakes(folderFiles, input.itemIds) } : {}),
            ...(input.itemIds && input.stackable ? { giveSlots: questGiveSlots(folderFiles, input.itemIds, input.stackable) } : {}),
        });
    });
    return { quests, skipped };
}
