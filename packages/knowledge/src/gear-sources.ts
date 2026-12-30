// Where a wearable item comes from other than a shop stock line, read from the scripts:
//   npc: `inv_add(inv, <item>, n)` in a script file that has an `[opnpc<n>,<npc>]` trigger. A coin check just above it
//        (`inv_del(inv, coins, <n>)`) is the price. The gate is the first `if` line of that NPC trigger.
//   quest: the same call in a quest folder with no price (a reward or a step item), or in a `[queue,*complete*]` block.
//   clue: `inv_add(trail_rewardinv, <item>, n)` in the clue scroll reward procs (minigames/game_trail).
//   chest: the pieces of the Barrows chest (parseBarrowsChest).
//   shopNpcs: the NPCs whose config names a shop (`param=owned_shop,<inv>`) with their spawn tiles.
// A gate that the scripts keep in a varp and stage is kept as text: it names a quest only when the file is in that
// quest's folder or the text holds that quest's own varp. A row whose gate names no quest, and a free row with no gate,
// are left out. A call that follows the loss of another item (an exchange) is left out.
// `inv_add(inv, $item, n)` gives each item that the block assigns to $item. When $item and the price are parameters of the
// proc, each call of the proc in the file is a row, with the item and the price of that call (a number or a ^constant).
// The gate text is the first `if` of the trigger, so it can be a gate for another branch of the dialogue; the quest is
// then the quest of the whole file, and the account must have completed it.
import type { ConfigBlock } from './config';
import { questFolder } from './quests';

export interface NpcGate { text: string; src: string; quest?: string }
export interface NpcSource { npc: string; item: string; id: number; cost: number; gate?: NpcGate; src: string; at?: { x: number; z: number; level: number }[] }
export interface QuestSource { quest: string; item: string; id: number; src: string }
export interface ClueSource { tier: string; item: string; id: number; src: string }
/** chance: of one chest, after all six brothers. The chest gives a piece only of a brother that the player killed. */
export interface ChestSource { chest: string; place: string; item: string; id: number; chance: number; src: string; at: { x: number; z: number; level: number }[] }
export interface ShopNpc { shop: string; npc: string; spawns: { x: number; z: number; level: number }[] }
export interface GearSources { npc: NpcSource[]; quest: QuestSource[]; clue: ClueSource[]; chest: ChestSource[]; shopNpcs: ShopNpc[] }

const SKIP_DIRS = /\/(_test|_unpack|tutorial|macro events|holidayevents|player)\//;
const HEAD = /^\[(\w+),([^\],]+)\]/;
const COIN_PRICE = /inv_del\(inv, coins, (\d+)\)/;

export interface QuestNames { folderToName: ReadonlyMap<string, string>; varpToName: ReadonlyMap<string, string> }

/** The quest name of a quest folder or varp: the quest list name, or the folder when the list has none. */
export function questNames(quests: readonly { varp: string; folder: string | null }[], listNames: ReadonlyMap<string, string>): QuestNames {
    const folderToName = new Map<string, string>(), varpToName = new Map<string, string>();
    const journal = new Map([...listNames].map(([key, name]) => [questFolder(key), name]));
    for (const q of quests) {
        const folder = q.folder ?? '';
        const name = listNames.get(q.varp) ?? journal.get(folder) ?? folder;
        if (folder) folderToName.set(folder, name);
        varpToName.set(q.varp, name);
    }
    return { folderToName, varpToName };
}

interface Give { item: string; at: number; cost?: number; exchange: boolean }

/** The arguments of a call, split at the commas that are not in a string or in brackets. */
function callArgs(text: string): string[] {
    const out = [''];
    let depth = 0, quoted = false;
    for (const c of text) {
        if (c === '"') quoted = !quoted;
        else if (!quoted && c === '(') depth++;
        else if (!quoted && c === ')' && depth-- === 0) break;
        if (c === ',' && !quoted && depth === 0) out.push('');
        else out[out.length - 1] += c;
    }
    return out.map(a => a.trim());
}

/** The items that `inv_add(inv, $name, ...)` at line `at` gives: the assignments in its block, or the calls of its proc. */
function variableGives(lines: readonly string[], headAt: number, at: number, name: string, constants: ReadonlyMap<string, number>): Give[] {
    const block = lines.slice(headAt, at), taken = block.flatMap(l => [...l.matchAll(/inv_del\(inv, (\$?\w+)(?:, (\$?\w+))?/g)]);
    // A worn item that leaves its slot comes back to the pack: no source.
    const exchange = taken.some(d => d[1] !== 'coins') || block.some(l => l.includes('inv_delslot(')), paid = taken.find(d => d[1] === 'coins')?.[2];
    const params = /^\[proc,(\w+)\]\(([^)]*)\)/.exec(lines[headAt]!), paramAt = (v: string) => (params?.[2] ?? '').split(',').findIndex(x => x.trim().endsWith(` ${v}`));
    const param = paramAt(`$${name}`);
    if (!params || param < 0) {
        // A price that is itself a variable has no known number, so such a sale is left out.
        if (paid !== undefined && !/^\d+$/.test(paid)) return [];
        const set = block.flatMap(l => [...l.matchAll(new RegExp(`\\$${name} = (\\w+);`, 'g'))].map(x => x[1]!));
        return [...new Set(set)].map(item => ({ item, at, exchange, ...(paid ? { cost: Number(paid) } : {}) }));
    }
    const price = paid?.startsWith('$') ? paramAt(paid) : -1;
    return lines.flatMap((l, i) => {
        const call = l.indexOf(`~${params[1]}(`);
        if (call < 0) return [];
        const args = callArgs(l.slice(call + params[1]!.length + 2)), item = args[param], coin = price < 0 ? paid : args[price];
        const cost = coin?.startsWith('^') ? constants.get(coin.slice(1)) : coin === undefined ? undefined : Number(coin);
        return item === undefined || (coin !== undefined && !Number.isFinite(cost)) ? [] : [{ item, at: i, exchange, ...(cost !== undefined ? { cost } : {}) }];
    });
}

export function parseScriptSources(files: readonly { text: string; file: string }[], itemIds: ReadonlyMap<string, number>, names: QuestNames, constants: ReadonlyMap<string, number> = new Map()): Pick<GearSources, 'npc' | 'quest' | 'clue'> {
    const npc: NpcSource[] = [], quest: QuestSource[] = [], clue: ClueSource[] = [];
    for (const { text, file } of files) {
        if (SKIP_DIRS.test(`/${file}`)) continue;
        if (!text.includes('inv_add(')) continue;
        const lines = text.split(/\r?\n/);
        const folder = /\/(quest_\w+)\//.exec(file)?.[1];
        const trail = /\/game_trail\/scripts\/(?:(\w+)\/)?/.exec(file);
        // The first NPC trigger of the file: the labels below it are its dialogue.
        let npcName: string | undefined, npcHead = -1;
        lines.forEach((l, i) => {
            const m = HEAD.exec(l);
            if (npcName === undefined && m && /^opnpc\d$/.test(m[1]!) && !m[2]!.startsWith('_')) { npcName = m[2]!; npcHead = i; }
        });
        let gate: NpcGate | undefined;
        if (npcHead >= 0) {
            for (let j = npcHead + 1; j < lines.length && !lines[j]!.startsWith('['); j++) {
                const m = /^\s*(?:\}\s*else\s*)?if\s*\((.*)\)\s*\{?\s*$/.exec(lines[j]!);
                if (!m) continue;
                const body = m[1]!;
                const varps = [...body.matchAll(/%(\w+)/g)].map(x => x[1]!);
                const quest = folder ? names.folderToName.get(folder) : varps.map(v => names.varpToName.get(v)).find(Boolean);
                gate = { text: body.trim(), src: `${file}:${j + 1}`, ...(quest ? { quest } : {}) };
                break;
            }
        }
        let head: RegExpExecArray | null = null, headAt = 0;
        lines.forEach((l, i) => {
            const h = HEAD.exec(l);
            if (h) { head = h; headAt = i; }
            if (trail) {
                const t = /inv_add\(trail_rewardinv, (\w+)/.exec(l);
                const id = t ? itemIds.get(t[1]!) : undefined;
                if (t && id !== undefined) clue.push({ tier: trail[1] ?? 'trail', item: t[1]!, id, src: `${file}:${i + 1}` });
                return;
            }
            const add = (g: Give, trigger: string | undefined, isComplete: boolean) => {
                const id = itemIds.get(g.item), src = `${file}:${g.at + 1}`;
                if (id === undefined) return;
                if (isComplete || (g.cost === undefined && folder)) {
                    const q = folder ? names.folderToName.get(folder) : undefined;
                    if (q) quest.push({ quest: q, item: g.item, id, src });
                } else if (npcName !== undefined && !g.exchange && (trigger === 'label' || /^opnpc\d$/.test(trigger ?? ''))
                    // A sale with no gate text, or any row whose gate names a quest. A gate that the scripts keep in other
                    // state (a held clue, a dialogue choice) is not understood, so its row is left out.
                    && (gate ? gate.quest !== undefined : g.cost !== undefined)) {
                    // An NPC of a quest folder with no `if` in its trigger still belongs to that quest.
                    const questName = folder ? names.folderToName.get(folder) : undefined;
                    const from = gate ?? (questName ? { text: 'quest folder', src, quest: questName } : undefined);
                    npc.push({ npc: npcName, item: g.item, id, cost: g.cost ?? 0, ...(from ? { gate: from } : {}), src });
                }
            };
            const completes = (h: RegExpExecArray | null) => h?.[1] === 'queue' && /complete/.test(h[2]!);
            const variable = /inv_add\(inv, \$(\w+)/.exec(l);
            if (variable) {
                for (const g of variableGives(lines, headAt, i, variable[1]!, constants)) {
                    if (g.exchange) continue;
                    const from = lines.slice(0, g.at + 1).findLast(x => HEAD.test(x)), h = from === undefined ? null : HEAD.exec(from);
                    add(g, h?.[1], completes(h));
                }
                return;
            }
            const m = /inv_add\(inv, (\w+)/.exec(l);
            if (!m || !itemIds.has(m[1]!)) return;
            let cost: number | undefined, exchange = false;
            for (let j = i - 1; j >= Math.max(headAt, i - 10); j--) {
                const c = COIN_PRICE.exec(lines[j]!);
                if (c && cost === undefined) cost = Number(c[1]);
                // Another item taken in the same step makes the call an exchange (a smith's or a swap), not a sale.
                const d = /inv_del\(inv, (\w+)/.exec(lines[j]!);
                if (d && d[1] !== 'coins') exchange = true;
            }
            add({ item: m[1]!, at: i, cost, exchange }, head?.[1], completes(head));
        });
    }
    return { npc, quest, clue };
}

/** The NPCs that own a shop, with their spawn tiles. */
export function parseShopNpcs(blocks: readonly ConfigBlock[], spawnsOf: (debugname: string) => { x: number; z: number; level: number }[]): ShopNpc[] {
    const out: ShopNpc[] = [];
    for (const b of blocks) {
        for (const p of b.props.param ?? []) {
            const m = /^owned_shop,(\w+)$/.exec(p);
            if (m) out.push({ shop: m[1]!, npc: b.name, spawns: spawnsOf(b.name) });
        }
    }
    return out.sort((a, b) => a.shop.localeCompare(b.shop) || a.npc.localeCompare(b.npc));
}

/**
 * The pieces of the Barrows chest: the enum that barrows_give_piece reads. Each brother killed gives one roll, and
 * ^barrows_extra_rolls more; with k brothers killed a roll gives a piece at 1 in (base - k * step), and each piece of a
 * killed brother is as likely as the others. It throws when the scripts hold another form of the roll.
 */
export function parseBarrowsChest(files: readonly { text: string; file: string }[], enums: readonly ConfigBlock[], itemIds: ReadonlyMap<string, number>, constants: ReadonlyMap<string, number>, tilesOf: (loc: string) => ChestSource['at']): ChestSource[] {
    const text = files.find(f => f.text.includes('[proc,barrows_give_piece]'))?.text;
    if (text === undefined) return [];
    const chest = /\[oploc1,(\w+_open)\]/.exec(text)?.[1], pieces = enums.find(b => b.name === /enum\(int, namedobj, (\w+), \$piece\)/.exec(text)?.[1]);
    const roll = /random\(sub\((\d+), multiply\(\$killed, (\d+)\)\)\) = 0/.exec(text), extra = constants.get('barrows_extra_rolls');
    const brothers = (pieces?.props.val?.length ?? 0) / 4;
    if (!chest || !pieces || !roll || extra === undefined || !text.includes('return(add(~barrows_killed_total, ^barrows_extra_rolls))') || !Number.isInteger(brothers) || !brothers) throw Error('The Barrows chest scripts do not hold the known roll');
    const chance = (brothers + extra) / (Number(roll[1]) - brothers * Number(roll[2])) / (brothers * 4), at = tilesOf(chest);
    return pieces.props.val!.map((v, i) => {
        const item = v.split(',')[1]!.trim(), id = itemIds.get(item);
        if (id === undefined) throw Error(`The Barrows piece ${item} is not a wearable item`);
        return { chest, place: 'Barrows', item, id, chance, src: `${pieces.file}:${pieces.propLines.val![i]}`, at };
    });
}
