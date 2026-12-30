// Every wearable item of the content and its real numbers (knowledge/gear.json, from packages/knowledge/src/gear.ts:
// the item configs, levelrequire/scripts/tier*.rs2 and pvp_special_attack.rs2). Look here before naming the best
// item for a slot or saying an item does not exist.
// Usage:
//   bun tools/gear.ts show <name|debugname ...>        every field of each item, and its sources (packages/planner/src/gear-sources.ts)
//   bun tools/gear.ts find <regex>                      items whose name or debugname match, with slot and id
//   bun tools/gear.ts slots                             how many items each slot has
//   bun tools/gear.ts best <slot> [--weights rangeAttack:1,magicDefence:0.5] [--levels attack=99,defence=40]
//                            [--quests "Dragon Slayer,Lost City"] [--top 10] [--all]
//        the slot's items ranked by the weighted sum of their bonuses, with the weights in the first line. Without
//        --weights a weapon ranks by its strength and its highest attack bonus, an arrow by its ranged strength, and each
//        other item by its five defence bonuses. --levels and --quests drop what the account cannot wear (default: all
//        99, every quest), and staff-only items are left out; --all keeps them
//   bun tools/gear.ts compare <a> <b ...>               the bonuses side by side
//   bun tools/gear.ts kit <kit ...>                     the summed bonuses of a packages/planner/src/pk-kits.ts kit's worn items, and
//                                                       the price of the kit at the asks of .practice/market-all.json, when it is there
// A name of several words needs no quotes. A name that nobody knows ends with exit code 2 and the nearest names.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { oneName, Refusal, runTool, toolArgs, unknownName } from '../packages/core/src/known-name';
import { typedPattern } from '../packages/core/src/word-search';
import type { Bonus, Gear, Skill } from '../packages/knowledge/src/gear';
import { BONUSES } from '../packages/knowledge/src/gear';
import { best, canWear, loadGear, MAXED, score, sumBonuses } from '../packages/knowledge/src/gear-query';
import { QUEST_NAMES } from '../packages/workers/src/quest/chain';

export { best, canWear, loadGear, score, sumBonuses };

type Weights = Partial<Record<Bonus, number>>;
const ATTACKS = BONUSES.filter(b => b.endsWith('Attack')), DEFENCES = BONUSES.filter(b => b.endsWith('Defence'));
const short = (b: Weights) => Object.entries(b).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ');
const reqText = (g: Gear) => [Object.entries(g.requires.skills).map(([s, n]) => `${s} ${n}`).join(' '), g.requires.quest ?? ''].filter(Boolean).join(', ') || '-';

/** How `best` ranks a slot: the score of an item, and the words for it. */
export function slotScore(slot: string, given?: Weights): { by: string; of(g: Gear): number } {
    if (!given && slot === 'righthand') return {
        by: 'strength + rangeStrength + the highest attack bonus (the attack rate does not count)',
        of: g => g.bonuses.strength + g.bonuses.rangeStrength + Math.max(...ATTACKS.map(b => g.bonuses[b])),
    };
    const weights: Weights = given ?? (slot === 'quiver' ? { rangeStrength: 1 } : Object.fromEntries(DEFENCES.map(b => [b, 1])));
    return { by: Object.entries(weights).map(([b, w]) => `${b}:${w}`).join(','), of: g => score(g, weights) };
}

/** The items that the words name. The longest run of words that is a name counts as one name, and a name can be that of several items. */
export function itemsNamed(gear: readonly Gear[], words: readonly string[]): Gear[] {
    if (!words.length) throw new Refusal('Give the name of an item');
    const items: Gear[] = [];
    for (let from = 0; from < words.length;) {
        let to = words.length, found: Gear[] = [];
        for (; to > from; to--) {
            const name = words.slice(from, to).join(' ').toLowerCase(), byId = gear.filter(g => g.debugname.toLowerCase() === name);
            found = byId.length ? byId : gear.filter(g => g.name.toLowerCase() === name);
            if (found.length) break;
        }
        if (!found.length) throw new Refusal(unknownName('item', words.slice(from).join(' '), gear.map(g => g.debugname)));
        items.push(...found);
        from = to;
    }
    return items;
}

// `name<sign>number,...`, each name one of `known`.
function numbers<K extends string>(kind: string, text: string, known: readonly K[], sign: string, missing = NaN): Partial<Record<K, number>> {
    return Object.fromEntries(text.split(',').map(part => {
        const [name, n] = part.split(sign), key = oneName(kind, [name!.trim()], known), value = n?.trim() ? Number(n) : missing;
        if (!Number.isFinite(value)) throw new Refusal(`${part.trim()} has no number: write ${key}${sign}1`);
        return [key, value];
    })) as Partial<Record<K, number>>;
}

const COMMANDS = ['show', 'find', 'slots', 'best', 'compare', 'kit'];

/** What the command line prints. */
export async function gearLines(argv: readonly string[]): Promise<string[]> {
    const args = toolArgs({ values: ['--weights', '--levels', '--quests', '--top'], switches: ['--all', '--help'] }, argv), gear = loadGear();
    const usage = `Usage: bun tools/gear.ts ${COMMANDS.join('|')} ...`, [typed, ...words] = args.names;
    if (args.has('--help')) return [usage];
    if (!typed) throw new Refusal(usage);
    const cmd = oneName('command', [typed], COMMANDS), slots = [...new Set(gear.map(g => g.slot))];
    if (cmd === 'show') {
        const items = itemsNamed(gear, words), { everyGearSource } = await import('../packages/planner/src/gear-sources'), { shopCatalog } = await import('../packages/planner/src/gear-progression');
        return items.map(g => JSON.stringify({ ...g, sources: everyGearSource(g, shopCatalog().get(g.id) ?? []) }, null, 1));
    }
    if (cmd === 'find') {
        const name = words.join(' '), re = typedPattern(name || '.', 'i');
        const found = gear.filter(g => re.test(g.name) || re.test(g.debugname) || re.test(g.debugname.replaceAll('_', ' ')));
        if (!found.length) throw new Refusal(unknownName('item', name, gear.map(g => g.debugname)));
        return found.map(g => `${g.id}\t${g.slot}\t${g.debugname}\t${g.name}`);
    }
    if (cmd === 'slots') return slots.map(s => ({ s, n: gear.filter(g => g.slot === s).length })).sort((a, b) => b.n - a.n).map(({ s, n }) => `${s} ${n}`);
    if (cmd === 'best') {
        const slot = oneName('slot', words, slots), top = Number(args.value('--top') ?? 10);
        if (!slot) throw new Refusal(`Give a slot: ${slots.join(', ')}`);
        if (!Number.isSafeInteger(top) || top < 1) throw new Refusal(`--top needs a whole number above 0, not ${args.value('--top')}`);
        const weights = args.value('--weights'), levels = args.value('--levels'), quests = args.value('--quests');
        const allQuests = [...new Set([...Object.values(QUEST_NAMES), ...gear.flatMap(g => g.requires.quest ?? [])])];
        const { by, of } = slotScore(slot, weights === undefined ? undefined : numbers('bonus', weights, BONUSES, ':', 1));
        const wearable = best(gear, slot, {}, levels === undefined ? MAXED : numbers('skill', levels, Object.keys(MAXED) as Skill[], '='),
            quests === undefined ? null : new Set(quests.split(',').map(q => oneName('quest', [q.trim()], allQuests)!)), args.has('--all'));
        if (!wearable.length) throw new Refusal(`The account can wear no item of the slot ${slot}`);
        const ranked = wearable.sort((a, b) => of(b) - of(a) || a.id - b.id);
        return [
            wearable.every(g => of(g) === 0) ? `${slot}: each of the ${ranked.length} items has the score 0 for ${by}, so this order says nothing` : `${slot}: ${ranked.length} items ranked by ${by}`,
            ...ranked.slice(0, top).map(g => `${of(g).toFixed(1).padStart(7)}  ${g.debugname.padEnd(28)} ${reqText(g).padEnd(30)} ${short(g.bonuses)}${g.attackRate ? ` | rate ${g.attackRate}` : ''}${g.special ? ` | special ${g.special.energy}${g.special.pvp ? ' pvp' : ''}` : ''}`.trimEnd()),
        ];
    }
    if (cmd === 'compare') {
        const items = itemsNamed(gear, words), column = (text: string) => text.slice(0, 22).padStart(23);
        return [
            ['bonus'.padEnd(14), ...items.map(g => column(g.debugname))].join(''),
            ...BONUSES.map(b => [b.padEnd(14), ...items.map(g => column(String(g.bonuses[b])))].join('')),
            ['requires'.padEnd(14), ...items.map(g => column(reqText(g)))].join(''),
        ];
    }
    const { kitItems, KITS } = await import('../packages/planner/src/pk-kits'), kits = Object.keys(KITS);
    if (!words.length) throw new Refusal(`Give a kit: ${kits.join(', ')}`);
    const { kitAsk } = await import('../packages/core/src/pk-kits/kits'), { MARKET_FILE } = await import('../packages/core/src/market-cache');
    const file = join(import.meta.dir, '..', MARKET_FILE), market = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).items : null;
    const priceText = (kit: string) => { if (!market) return ''; const { coins, noAsk } = kitAsk(kit, market); return `\n  ask ${coins} coins${noAsk.length ? `, no ask for ${noAsk.join(' ')}` : ''}`; };
    return words.map(word => {
        const kit = oneName('kit', [word], kits)!, worn = kitItems(kit).equipment.flatMap(e => gear.find(g => g.id === e.id) ?? []);
        return `${kit}: ${worn.map(g => g.debugname).join(' ')}\n  ${short(sumBonuses(worn))}${priceText(kit)}`;
    });
}

if (import.meta.main) await runTool(async () => console.log((await gearLines(process.argv.slice(2))).join('\n')));
