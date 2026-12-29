// Name sweep: every string a game call or a name table uses as an item, NPC, object or quest name must be a name
// that the revision-289 content defines. Compares string literals in scripts/ and packages/ against the names in
// vendor/rs-sdk/server/content (.obj, .npc, .loc configs, quest.enum, skills, prayers, spells).
// Usage: bun tools/check-rev289-names.ts [--all]   (--all also lists every checked literal count by callee)
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type TS from 'typescript';
import { loadRev289Baseline, type Rev289Baseline } from './rev289-baseline';

let cachedTs: typeof TS | null = null;
let cachedTsVersion: string | null = null;
function getTs(): typeof TS {
    if (!cachedTs) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        cachedTs = require('typescript') as typeof TS;
        cachedTsVersion = cachedTs.version;
    }
    return cachedTs;
}
function getTsVersion(): string {
    if (cachedTsVersion !== null) return cachedTsVersion;
    try {
        const pkgPath = resolve(import.meta.dir, '..', 'node_modules', 'typescript', 'package.json');
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
        if (typeof pkg.version === 'string' && pkg.version) return (cachedTsVersion = pkg.version);
    } catch { /* fall back to loading typescript */ }
    return getTs().version;
}

export type NameFaultKind = 'osrs-only' | 'mismatch' | 'bad-id';

export interface NameFault {
    file: string; // relative path:line
    text: string; // the literal
    use: string; // callee or table the literal is used in
    kind: NameFaultKind;
    detail: string;
}

export interface NameSets {
    /** Lower-case display names and debugnames (underscores as spaces) of items, NPCs, objects, quests, skills, prayers, spells. */
    all: Set<string>;
    items: Set<string>;
    npcs: Set<string>;
    locs: Set<string>;
    quests: Set<string>;
    /** Every name above in one array, for substring and regular-expression matches. */
    list: string[];
    npcList: string[];
    /** Debugnames of items, NPCs and objects: a table keyed by debugname is valid, a substring or pattern match is not. */
    debugs: Set<string>;
    /** Per id: the debugname and the display name. */
    idNames: { obj: Map<number, string[]>; npc: Map<number, string[]>; loc: Map<number, string[]> };
}

export interface NameScan {
    faults: NameFault[];
    namesChecked: number;
    idsChecked: number;
    callees: Map<string, { total: number; real: number }>;
}

// Strings that the SDK matches as a substring or regular expression, and that tables use as exact names.
// A callee joins this set when most of its string arguments are real names (see discoverCallees).
export const GAME_CALLEES = new Set([
    'findInventoryItem', 'findBankItem', 'findEquipmentItem', 'findEquippedItem', 'findGroundItem',
    'getInventoryItem', 'getBankItem', 'getEquipmentItem', 'countInventoryItems', 'withdrawItem',
    'depositItem', 'dropItem', 'equipItem', 'eatFood', 'pickupItem', 'useItemOnLoc', 'useItemOnNpc',
    'buyFromShop', 'sellToShop', 'findNearbyNpc', 'findNearbyLoc', 'getNearbyNpc', 'getNearbyLoc',
    'interactNpc', 'interactLoc', 'attack', 'talkTo',
]);

/** Properties that hold a place, not an item, NPC, object or quest: their strings are no part of a name table. */
const PLACE_KEYS = new Set(['destination']);

/** Built-in string and regular-expression methods: their patterns are not game names. */
export const STRING_METHODS = new Set(['test', 'match', 'matchAll', 'search', 'replace', 'replaceAll', 'split', 'exec', 'startsWith', 'endsWith', 'includes', 'indexOf', 'some', 'every', 'filter', 'find']);

/** Quest-script helpers whose second argument is a regular expression for the NPC's name. */
export const TALK_CALLEES = new Set(['talk', 'talkOnce', 'talkChoose', 'talkChat', 'talkWait']);

/** Callees that read many real names but take other strings too (skill names, plain labels). */
export const NOT_GAME_CALLEES = new Set(['getSkill', 'getSkillXp', 'level', 'xp', 'skill', 'skillXp', 'lvl', 'lv', 'meter', 'id', 'objId', 'npcId', 'locId', 's', 't']);

/** Strings that call a game helper but name no game thing. Each entry carries its reason. */
export const NAME_ALLOW: ReadonlyArray<{ file: string; text: string; reason: string }> = [
    { file: 'scripts/generated/quest-scorpion.ts', text: 'equip failed', reason: 'the fallback text of `?? \'equip failed\'`, a message and not a name' },
    { file: 'packages/planner/src/pk-kits.ts', text: 'Mage Arena', reason: 'the content has the Mage Arena varp (267) and no journal entry, so the label has no content spelling' },
    { file: 'packages/dashboard/goal-details.ts', text: 'Legends Guild shop', reason: 'prose label of the shop inventory generallegends' },
    { file: 'packages/dashboard/server/world.ts', text: 'Quest Points', reason: 'a board name of the hiscores, not a game object' },
    { file: 'packages/planner/src/haggis.ts', text: 'Quest Points', reason: 'a board name of the hiscores, not a game object' },
    { file: 'packages/knowledge/src/method-model/production.ts', text: 'Glass orb', reason: 'the label of the skill guide row (skill_guide.dbrow:331), not an item name' },
    { file: 'packages/planner/src/gear-progression/model.ts', text: "heroes' quest", reason: 'alias key: an input spelling that maps to the journal name' },
    { file: 'packages/planner/src/gear-progression/model.ts', text: 'heroes quest', reason: 'alias key: an input spelling that maps to the journal name' },
    { file: 'packages/planner/src/gear-progression/model.ts', text: 'hero quest', reason: 'alias key: an input spelling that maps to the journal name' },
    { file: 'packages/planner/src/gear-progression/model.ts', text: "legends' quest", reason: 'alias key: an input spelling that maps to the journal name' },
    { file: 'packages/planner/src/gear-progression/model.ts', text: 'the legends quest', reason: 'alias key: an input spelling that maps to the journal name' },
    { file: 'scripts/generated/quest-itwatchtower.ts', text: '2391', reason: 'the ogre potion takes ground bat bones; the key batBones is a short label' },
    { file: 'scripts/generated/quest-upass.ts', text: '1035', reason: 'the zamorak robe top is the item "Robe of zamorak"; the key robeTop is a label' },
];

const SKIP_DIRS = new Set(['node_modules', 'vendor', '.practice', 'generated-assets']);

const cmpEntry = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function walkTs(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(cmpEntry)) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walkTs(p, out);
        else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.d.ts')) out.push(p);
    }
    return out;
}

function walkConfigExts(dir: string, byExt: Record<string, string[]>): void {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(cmpEntry)) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) { walkConfigExts(p, byExt); continue; }
        const dot = entry.name.lastIndexOf('.');
        if (dot >= 0) {
            const list = byExt[entry.name.slice(dot)];
            if (list) list.push(p);
        }
    }
}

function packById(path: string): Map<number, string> {
    const out = new Map<number, string>();
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
        const i = line.indexOf('=');
        const id = Number(line.slice(0, i));
        if (i > 0 && Number.isSafeInteger(id)) out.set(id, line.slice(i + 1).trim());
    }
    return out;
}

export const norm = (s: string) => {
    const low = s.toLowerCase();
    if (!low.includes('_') && !low.includes('  ') && !low.includes('\t') && !low.includes('\n')) return low.trim();
    return low.trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
};

/** Names from the configs whose debugname the engine pack lists, and each id's display name and debugname. */
function configNames(files: readonly string[], pack: Map<number, string>, debugNames: Set<string>, read: (p: string) => string): { names: Set<string>; byId: Map<number, string[]> } {
    const names = new Set<string>();
    const display = new Map<string, string>();
    const debugs = new Set(pack.values());
    for (const f of files) {
        let cur = '';
        const text = read(f);
        if (!text.includes('name=')) continue;
        for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim();
            if (line.startsWith('[') && line.endsWith(']') && line.length > 2) { cur = line.slice(1, -1); continue; }
            if (cur && debugs.has(cur) && line.startsWith('name=')) {
                const nm = norm(line.slice(5));
                names.add(nm);
                display.set(cur, nm);
            }
        }
    }
    const byId = new Map<number, string[]>();
    for (const dbg of debugs) debugNames.add(dbg.toLowerCase());
    for (const [id, dbg] of pack) byId.set(id, [norm(dbg), ...(display.has(dbg) ? [display.get(dbg)!] : [])]);
    return { names, byId };
}

export interface LoadNameSetsOpts {
    readFile?: (absPath: string) => string;
    configFiles?: { '.obj': readonly string[]; '.npc': readonly string[]; '.loc': readonly string[] };
}

const nameSetCache = new Map<string, NameSets>();

/** Reads the content once for each root; later calls return the same sets. */
export function loadNameSets(repoRoot = resolve(import.meta.dir, '..'), baseline?: Rev289Baseline, opts?: LoadNameSetsOpts): NameSets {
    const cached = nameSetCache.get(repoRoot);
    if (cached) return cached;
    const sets = readNameSets(repoRoot, baseline, opts);
    nameSetCache.set(repoRoot, sets);
    return sets;
}

function readNameSets(repoRoot: string, baseline?: Rev289Baseline, opts?: LoadNameSetsOpts): NameSets {
    const read = opts?.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
    const base = baseline ?? loadRev289Baseline(repoRoot, { readFile: read });
    const content = join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content');
    let byExt: { '.obj': readonly string[]; '.npc': readonly string[]; '.loc': readonly string[] };
    if (opts?.configFiles) {
        byExt = opts.configFiles;
    } else {
        const walked: { '.obj': string[]; '.npc': string[]; '.loc': string[] } = { '.obj': [], '.npc': [], '.loc': [] };
        walkConfigExts(join(content, 'scripts'), walked);
        byExt = walked;
    }
    const debugNames = new Set<string>();
    const obj = configNames(byExt['.obj'], baseline ? base.objById : packById(join(content, 'pack', 'obj.pack')), debugNames, read);
    const npc = configNames(byExt['.npc'], baseline ? base.npcById : packById(join(content, 'pack', 'npc.pack')), debugNames, read);
    const loc = configNames(byExt['.loc'], baseline ? base.locById : packById(join(content, 'pack', 'loc.pack')), debugNames, read);
    const quests = new Set<string>();
    const enumText = read(join(content, 'scripts', 'general', 'configs', 'quest.enum'));
    for (const m of enumText.matchAll(/^val=\d+,(.+)$/gm)) quests.add(norm(m[1]!));
    // The journal prints its own spelling of each quest name.
    const journal = read(join(content, 'scripts', 'player', 'interfaces', 'questlist.if'));
    for (const m of journal.matchAll(/^text=(.+)$/gm)) quests.add(norm(m[1]!));
    const all = new Set<string>([...obj.names, ...npc.names, ...loc.names, ...quests]);
    for (const s of [...base.skills, ...base.prayers, ...base.spells]) all.add(norm(s));
    return { all, items: obj.names, npcs: npc.names, locs: loc.names, quests, list: [...all], npcList: [...npc.names], debugs: debugNames, idNames: { obj: obj.byId, npc: npc.byId, loc: loc.byId } };
}

type MatchCache = {
    joined: string;
    regex: Map<string, boolean>;
    npcRegex: Map<string, boolean>;
    substr: Map<string, boolean>;
    nearest: Map<string, string | null>;
    bySortedWords: Map<string, string> | null;
    byLen: Map<number, { idx: number; name: string }[]> | null;
};
const matchCaches = new WeakMap<NameSets, MatchCache>();
function getMatchCache(sets: NameSets): MatchCache {
    let c = matchCaches.get(sets);
    if (!c) {
        c = {
            joined: `\0${sets.list.join('\0')}\0`,
            regex: new Map(),
            npcRegex: new Map(),
            substr: new Map(),
            nearest: new Map(),
            bySortedWords: null,
            byLen: null,
        };
        matchCaches.set(sets, c);
    }
    return c;
}

function ensureNearestIndex(sets: NameSets, cache: MatchCache): void {
    if (cache.byLen) return;
    const bySortedWords = new Map<string, string>();
    const byLen = new Map<number, { idx: number; name: string }[]>();
    for (let i = 0; i < sets.list.length; i++) {
        const n = sets.list[i]!;
        const w = n.includes(' ') ? n.split(' ').sort().join(' ') : n;
        if (!bySortedWords.has(w)) bySortedWords.set(w, n);
        const bucket = byLen.get(n.length);
        const entry = { idx: i, name: n };
        if (bucket) bucket.push(entry);
        else byLen.set(n.length, [entry]);
    }
    cache.bySortedWords = bySortedWords;
    cache.byLen = byLen;
}

function talkPatternMatches(text: string, flags: string, sets: NameSets): boolean {
    const cache = getMatchCache(sets);
    const normFlags = flags.includes('i') ? flags : `${flags}i`;
    const key = `${normFlags}\0${text}`;
    const hit = cache.npcRegex.get(key);
    if (hit !== undefined) return hit;
    let re: RegExp;
    try { re = new RegExp(text, normFlags); } catch { cache.npcRegex.set(key, true); return true; }
    const matched = sets.npcList.some(n => re.test(n));
    cache.npcRegex.set(key, matched);
    return matched;
}

/** A pattern matches when the SDK would find a name with it: substring for text, a test for a regular expression. */
function patternMatches(text: string, isRegex: boolean, flags: string, sets: NameSets): boolean {
    const cache = getMatchCache(sets);
    if (isRegex) {
        const normFlags = flags.includes('i') ? flags : `${flags}i`;
        const key = `${normFlags}\0${text}`;
        const hit = cache.regex.get(key);
        if (hit !== undefined) return hit;
        let re: RegExp;
        try { re = new RegExp(text, normFlags); } catch { cache.regex.set(key, true); return true; }
        const matched = sets.list.some(n => re.test(n));
        cache.regex.set(key, matched);
        return matched;
    }
    const t = norm(text);
    if (t === '') return true;
    const hit = cache.substr.get(t);
    if (hit !== undefined) return hit;
    const matched = sets.all.has(t) || isPinnedForm(t, sets)
        || (!t.includes('\0') ? cache.joined.includes(t) : sets.list.some(n => n.includes(t)));
    cache.substr.set(t, matched);
    return matched;
}

let edPrev = new Int32Array(256);
let edCur = new Int32Array(256);
function editDistance(a: string, b: string, cap: number): number {
    const al = a.length;
    const bl = b.length;
    if (Math.abs(al - bl) > cap) return cap + 1;
    if (bl + 1 > edPrev.length) {
        const capLen = bl + 64;
        edPrev = new Int32Array(capLen);
        edCur = new Int32Array(capLen);
    }
    for (let j = 0; j <= bl; j++) edPrev[j] = j;
    for (let i = 1; i <= al; i++) {
        const ac = a.charCodeAt(i - 1);
        edCur[0] = i;
        let min = i;
        for (let j = 1; j <= bl; j++) {
            const sub = edPrev[j - 1]! + (ac === b.charCodeAt(j - 1) ? 0 : 1);
            const ins = edCur[j - 1]! + 1;
            const del = edPrev[j]! + 1;
            const v = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
            edCur[j] = v;
            if (v < min) min = v;
        }
        if (min > cap) return cap + 1;
        const tmp = edPrev;
        edPrev = edCur;
        edCur = tmp;
    }
    return edPrev[bl]!;
}

/** The nearest real name within two edits, or a name that holds the text with its words in another order. */
/**
 * The planner's pinned dialect: a bill or price line may name a real item in the singular or with a stripped plural
 * ("studded chap" for Studded chaps; normalized form), "mort myre fungus" for Mort myre fungi, and
 * "<herb> potion (unf)" for the one item "Unfinished potion" (packages/planner/src/supply-bill.ts idsFor).
 */
export function isPinnedForm(text: string, sets: NameSets): boolean {
    const t = text.replace(/\s*\((?:noted|quest)\)$/, '');
    if (t !== text && sets.all.has(t)) return true;
    const forms = [t + 's', t.replace(/y$/, 'ies'), t.replace(/us$/, 'i'), t + 'es', t.replace(/s$/, '')];
    if (forms.some(f => sets.all.has(f))) return true;
    return /^[a-z' ]+ potion \(unf\)$/.test(t);
}

export function nearestName(text: string, sets: NameSets): string | null {
    const t = norm(text);
    if (t.length < 8) return null;
    const cache = getMatchCache(sets);
    const memo = cache.nearest.get(t);
    if (memo !== undefined) return memo;
    ensureNearestIndex(sets, cache);
    const words = t.includes(' ') ? t.split(' ').sort().join(' ') : t;
    const anagram = cache.bySortedWords!.get(words);
    if (anagram !== undefined) {
        cache.nearest.set(t, anagram);
        return anagram;
    }
    let best: string | null = null;
    let bestD = 3;
    let bestIdx = Infinity;
    const minLen = Math.max(0, t.length - 2);
    const maxLen = t.length + 2;
    for (let len = minLen; len <= maxLen; len++) {
        const bucket = cache.byLen!.get(len);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
            const entry = bucket[k]!;
            const d = editDistance(t, entry.name, 2);
            if (d <= 2 && (d < bestD || (d === bestD && entry.idx < bestIdx))) {
                bestD = d;
                bestIdx = entry.idx;
                best = entry.name;
            }
        }
    }
    cache.nearest.set(t, best);
    return best;
}

const NAME_KEYS = new Set(['name', 'item', 'npc', 'loc', 'obj', 'object', 'quest', 'itemName', 'npcName', 'locName']);
const ID_KEYS = new Map<string, 'obj' | 'npc' | 'loc'>([
    ['itemId', 'obj'], ['objId', 'obj'], ['item_id', 'obj'], ['npcId', 'npc'], ['locId', 'loc'],
]);

function calleeName(ts: typeof TS, e: TS.Expression): string | null {
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e)) return e.name.text;
    if (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)) return e.argumentExpression.text;
    return null;
}

function literalText(ts: typeof TS, n: TS.Node): { text: string; regex: boolean; flags: string } | null {
    if (ts.isStringLiteralLike(n)) return { text: n.text, regex: false, flags: '' };
    if (ts.isRegularExpressionLiteral(n)) {
        const m = /^\/(.*)\/([a-z]*)$/s.exec(n.text);
        if (m) return { text: m[1]!, regex: true, flags: m[2]! };
    }
    return null;
}

/** Callees whose options object holds a `label` that is error text for a log, not a game name (scripts/gear-reconcile.ts reconcileLoadout, packages/workers/src/combat/gear.ts reconcileCombatLoadout). */
export const LABEL_OPTION_CALLEES = new Set(['reconcileLoadout', 'reconcileCombatLoadout']);
function isLabelOption(ts: typeof TS, n: TS.Node, p: TS.Node | undefined, o: TS.Node | undefined, c: TS.Node | undefined): boolean {
    return !!p && ts.isPropertyAssignment(p) && p.initializer === n && ts.isIdentifier(p.name) && p.name.text === 'label'
        && !!o && ts.isObjectLiteralExpression(o) && !!c && ts.isCallExpression(c) && LABEL_OPTION_CALLEES.has(calleeName(ts, c.expression) ?? '');
}

interface Lit { start: number; text: string; regex: boolean; flags: string; callee: string | null; argIndex: number; container: number }
interface IdCall { callee: string; idText: string; start: number }
interface IdObj { nm: string | null; entries: { key: string; id: number; start: number }[] }
interface SpelledConst { name: string; idText: string; start: number }
interface AnalyzedFile {
    path: string;
    rel: string;
    lits: Lit[];
    idCalls: IdCall[];
    idObjs: IdObj[];
    spelledConsts: SpelledConst[];
}

const ID_CALL_RE = /^(?:findInventoryItemById|findBankItemById|hasItemId|invCountId|bankCountId|countById|withdrawId)$/;
const RE_3_5_DIGITS = /^\d{3,5}$/;
let cachedParseOpts: TS.CreateSourceFileOptions | null = null;
function getParseOpts(ts: typeof TS): TS.CreateSourceFileOptions {
    return (cachedParseOpts ??= {
        languageVersion: ts.ScriptTarget.Latest,
        jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
    });
}

function analyzeSource(ts: typeof TS, sf: TS.SourceFile): { lits: Lit[]; idCalls: IdCall[]; idObjs: IdObj[]; spelledConsts: SpelledConst[] } {
    const lits: Lit[] = [];
    const idCalls: IdCall[] = [];
    const idObjs: IdObj[] = [];
    const spelledConsts: SpelledConst[] = [];
    let curParent: TS.Node | undefined;
    let curGrand: TS.Node | undefined;
    let curGreat: TS.Node | undefined;
    let curContainer = 0;
    let nextCid = 0;

    const visit = (n: TS.Node): void => {
        const kind = n.kind;
        let nextContainer = curContainer;
        switch (kind) {
            case ts.SyntaxKind.CallExpression: {
                const call = n as TS.CallExpression;
                const nme = calleeName(ts, call.expression);
                const a = call.arguments[0];
                if (nme && ID_CALL_RE.test(nme) && a && ts.isNumericLiteral(a)) {
                    idCalls.push({ callee: nme, idText: a.text, start: a.getStart(sf) });
                }
                break;
            }
            case ts.SyntaxKind.ObjectLiteralExpression: {
                nextContainer = ++nextCid;
                const obj = n as TS.ObjectLiteralExpression;
                const propsList = obj.properties;
                let hasRelevantKey = false;
                for (let i = 0; i < propsList.length; i++) {
                    const p = propsList[i]!;
                    if (!ts.isPropertyAssignment(p) || (!ts.isIdentifier(p.name) && !ts.isStringLiteralLike(p.name))) continue;
                    const key = p.name.text;
                    if (NAME_KEYS.has(key) || ((key === 'id' || ID_KEYS.has(key)) && ts.isNumericLiteral(p.initializer))) {
                        hasRelevantKey = true;
                        break;
                    }
                }
                if (hasRelevantKey) {
                    const props = new Map<string, TS.Expression>();
                    for (let i = 0; i < propsList.length; i++) {
                        const p = propsList[i]!;
                        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) {
                            props.set(p.name.text, p.initializer);
                        }
                    }
                    let nm: string | null = null;
                    for (const k of NAME_KEYS) {
                        const v = props.get(k);
                        if (v && ts.isStringLiteralLike(v)) { nm = v.text; break; }
                    }
                    const entries: { key: string; id: number; start: number }[] = [];
                    for (const [key, v] of props) {
                        if (ts.isNumericLiteral(v) && (key === 'id' || ID_KEYS.has(key))) {
                            entries.push({ key, id: Number(v.text), start: v.getStart(sf) });
                        }
                    }
                    if (entries.length) idObjs.push({ nm, entries });
                }
                break;
            }
            case ts.SyntaxKind.ArrayLiteralExpression:
                nextContainer = ++nextCid;
                break;
            case ts.SyntaxKind.PropertyAssignment:
            case ts.SyntaxKind.VariableDeclaration: {
                const d = n as TS.PropertyAssignment | TS.VariableDeclaration;
                if (ts.isIdentifier(d.name) && d.initializer && ts.isNumericLiteral(d.initializer) && RE_3_5_DIGITS.test(d.initializer.text)) {
                    spelledConsts.push({ name: d.name.text, idText: d.initializer.text, start: d.initializer.getStart(sf) });
                }
                break;
            }
            case ts.SyntaxKind.StringLiteral:
            case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
            case ts.SyntaxKind.RegularExpressionLiteral: {
                const isCallArg = !!curParent && curParent.kind === ts.SyntaxKind.CallExpression && (curParent as TS.CallExpression).expression !== n;
                if (!isCallArg && curContainer === 0) break;
                const lt = literalText(ts, n);
                const place = curParent?.kind === ts.SyntaxKind.PropertyAssignment && PLACE_KEYS.has((curParent as TS.PropertyAssignment).name.getText(sf));
                if (lt && !place && !isLabelOption(ts, n, curParent, curGrand, curGreat)) {
                    let callee: string | null = null;
                    let argIndex = -1;
                    if (isCallArg) {
                        const p = curParent as TS.CallExpression;
                        callee = calleeName(ts, p.expression);
                        argIndex = p.arguments.indexOf(n as TS.Expression);
                    }
                    if (callee !== null || curContainer !== 0) {
                        lits.push({ start: n.getStart(sf), ...lt, callee, argIndex, container: curContainer });
                    }
                }
                break;
            }
        }
        const prevGreat = curGreat;
        const prevGrand = curGrand;
        const prevParent = curParent;
        const prevContainer = curContainer;
        curGreat = prevGrand;
        curGrand = prevParent;
        curParent = n;
        curContainer = nextContainer;
        ts.forEachChild(n, visit);
        curContainer = prevContainer;
        curParent = prevParent;
        curGrand = prevGrand;
        curGreat = prevGreat;
    };
    visit(sf);
    return { lits, idCalls, idObjs, spelledConsts };
}

function lineNumberAt(text: string, pos: number): number {
    let line = 1;
    const end = pos < text.length ? pos : text.length;
    for (let i = 0; i < end; i++) {
        const ch = text.charCodeAt(i);
        if (ch === 10 || ch === 0x2028 || ch === 0x2029) line++;
        else if (ch === 13 && text.charCodeAt(i + 1) !== 10) line++;
    }
    return line;
}

const AST_CACHE_VERSION = 2;
const AST_CACHE_REL = join('.practice', 'cache', 'rev289-names-v1.json');

type CachedFileEntry = {
    sha256: string;
    lits: Lit[];
    idCalls: IdCall[];
    idObjs: IdObj[];
    spelledConsts: SpelledConst[];
};
type AstCacheFile = {
    version: number;
    tsVersion: string;
    files: Record<string, CachedFileEntry>;
};

function parseFiles(repoRoot: string, files: readonly string[], cachePath: string | null, sharedText?: Map<string, string>): AnalyzedFile[] {
    let prevFiles: Record<string, CachedFileEntry> | null = null;
    const tsVersion = getTsVersion();
    if (cachePath !== null) {
        try {
            const raw = JSON.parse(readFileSync(cachePath, 'utf8')) as Partial<AstCacheFile>;
            if (raw && raw.version === AST_CACHE_VERSION && raw.tsVersion === tsVersion && raw.files && typeof raw.files === 'object') {
                prevFiles = raw.files;
            }
        } catch {
            prevFiles = null;
        }
    }
    const nextFiles: Record<string, CachedFileEntry> | null = cachePath !== null ? {} : null;
    const out: AnalyzedFile[] = new Array(files.length);
    let dirty = cachePath !== null && prevFiles === null;

    for (let i = 0; i < files.length; i++) {
        const path = files[i]!;
        const rel = relative(repoRoot, path).replace(/\\/g, '/');
        const text = sharedText?.get(rel) ?? readFileSync(path, 'utf8');
        if (cachePath !== null) {
            const sha256 = new Bun.CryptoHasher('sha256').update(text).digest('hex');
            const hit = prevFiles?.[rel];
            if (hit && hit.sha256 === sha256) {
                nextFiles![rel] = hit;
                out[i] = { path, rel, lits: hit.lits, idCalls: hit.idCalls, idObjs: hit.idObjs, spelledConsts: hit.spelledConsts };
                continue;
            }
            const ts = getTs();
            const sf = ts.createSourceFile(path, text, getParseOpts(ts), false);
            const analyzed = analyzeSource(ts, sf);
            const entry: CachedFileEntry = { sha256, ...analyzed };
            nextFiles![rel] = entry;
            out[i] = { path, rel, ...analyzed };
            dirty = true;
        } else {
            const ts = getTs();
            const sf = ts.createSourceFile(path, text, getParseOpts(ts), false);
            out[i] = { path, rel, ...analyzeSource(ts, sf) };
        }
    }

    if (cachePath !== null && prevFiles && !dirty) {
        if (Object.keys(prevFiles).length !== files.length) dirty = true;
    }

    if (dirty && cachePath !== null && nextFiles !== null) {
        try {
            mkdirSync(dirname(cachePath), { recursive: true });
            const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
            const payload: AstCacheFile = { version: AST_CACHE_VERSION, tsVersion: getTsVersion(), files: nextFiles };
            writeFileSync(tmpPath, JSON.stringify(payload));
            renameSync(tmpPath, cachePath);
        } catch {
            // Read-only or contended environments still succeed without persisting the cache.
        }
    }
    return out;
}

export interface ScanOptions {
    repoRoot?: string;
    baseline?: Rev289Baseline;
    sets?: NameSets;
    /** Source files to scan; default: scripts/ and packages/ without tests. */
    files?: string[];
    allow?: typeof NAME_ALLOW;
    cachePath?: string;
    textCache?: Map<string, string>;
}

export function scanNames(opts: ScanOptions = {}): NameScan {
    const repoRoot = opts.repoRoot ?? resolve(import.meta.dir, '..');
    const baseline = opts.baseline ?? loadRev289Baseline(repoRoot);
    const sets = opts.sets ?? loadNameSets(repoRoot, baseline);
    const files = opts.files ?? [...walkTs(join(repoRoot, 'scripts')), ...walkTs(join(repoRoot, 'packages')), ...walkTs(join(repoRoot, 'tools'))];
    const allow = opts.allow ?? NAME_ALLOW;
    const cachePath = opts.cachePath !== undefined
        ? (opts.cachePath || null)
        : (!opts.files && process.env.REV289_NO_CACHE !== '1' ? join(repoRoot, AST_CACHE_REL) : null);
    const parsed = parseFiles(repoRoot, files, cachePath, opts.textCache);

    // A callee is a game call when it is listed, or when most of its string arguments are exact real names.
    // The test runs per file, because a local helper of one file can share its name with a game helper of another.
    type Stat = { total: number; real: number; rtotal: number; rreal: number };
    const callees = new Map<string, Stat>();
    const fileCallees = new Map<string, Map<string, Stat>>();
    for (const { rel, lits } of parsed) {
        const local = new Map<string, Stat>();
        fileCallees.set(rel, local);
        for (let i = 0; i < lits.length; i++) {
            const l = lits[i]!;
            const callee = l.callee;
            if (!callee) continue;
            if (NOT_GAME_CALLEES.has(callee) || STRING_METHODS.has(callee) || (l.regex && GAME_CALLEES.has(callee))) continue;
            const real = l.regex ? patternMatches(l.text, true, l.flags, sets) : sets.all.has(norm(l.text));
            let c1 = callees.get(callee);
            if (!c1) { c1 = { total: 0, real: 0, rtotal: 0, rreal: 0 }; callees.set(callee, c1); }
            let c2 = local.get(callee);
            if (!c2) { c2 = { total: 0, real: 0, rtotal: 0, rreal: 0 }; local.set(callee, c2); }
            if (l.regex) { c1.rtotal++; c2.rtotal++; if (real) { c1.rreal++; c2.rreal++; } }
            else { c1.total++; c2.total++; if (real) { c1.real++; c2.real++; } }
        }
    }
    // A helper that takes name patterns (findItem(/headless arrow/i)) joins when a third of its patterns match a name, and two do.
    const isGameCallee = (rel: string, name: string, regex: boolean) => {
        if (GAME_CALLEES.has(name)) return true;
        const c = fileCallees.get(rel)?.get(name);
        if (!c || NOT_GAME_CALLEES.has(name) || STRING_METHODS.has(name)) return false;
        if (regex && c.rreal >= 2 && c.rreal / c.rtotal >= 0.3) return true;
        return !regex && c.total >= 5 && c.real / c.total >= 0.8;
    };

    const faults: NameFault[] = [];
    let namesChecked = 0;
    let idsChecked = 0;
    const seen = new Set<string>();
    const textCache = new Map<string, string>();
    const lineAt = (path: string, start: number) => {
        let src = textCache.get(path);
        if (src === undefined) {
            src = readFileSync(path, 'utf8');
            textCache.set(path, src);
        }
        return lineNumberAt(src, start);
    };
    const add = (rel: string, path: string, start: number, text: string, use: string, kind: NameFaultKind, detail: string) => {
        if (allow.some(a => a.file === rel && a.text === text)) return;
        const line = lineAt(path, start);
        const key = `${rel}:${line}:${text}:${kind}`;
        if (seen.has(key)) return;
        seen.add(key);
        faults.push({ file: `${rel}:${line}`, text, use, kind, detail });
    };

    for (const { path, rel, lits, idCalls, idObjs, spelledConsts } of parsed) {
        // Per container: how many of its strings are exact real names.
        const tally = new Map<number, { total: number; real: number }>();
        for (const l of lits) {
            if (l.container === 0 || l.regex) continue;
            const t = tally.get(l.container) ?? { total: 0, real: 0 };
            t.total++;
            if (sets.all.has(norm(l.text)) || sets.debugs.has(l.text.trim().toLowerCase().replace(/ /g, '_'))) t.real++;
            tally.set(l.container, t);
        }
        for (const l of lits) {
            // The quest helpers take the NPC to talk to as a regular expression in their second argument.
            if (l.callee && TALK_CALLEES.has(l.callee) && l.argIndex === 1 && l.regex) {
                namesChecked++;
                if (!talkPatternMatches(l.text, l.flags, sets)) add(rel, path, l.start, `/${l.text}/${l.flags}`, `${l.callee}() npc`, 'osrs-only', 'matches no revision-289 NPC name');
                continue;
            }
            if (l.callee && isGameCallee(rel, l.callee, l.regex) && !(l.callee === 'has' && l.regex) && (l.argIndex === 0 || /^useItemOn/.test(l.callee))) {
                if (l.text.length > 60) continue;
                namesChecked++;
                if (!patternMatches(l.text, l.regex, l.flags, sets)) {
                    const near = l.regex ? null : nearestName(l.text, sets);
                    if (near) add(rel, path, l.start, l.text, `${l.callee}()`, 'mismatch', `near "${near}"`);
                    else add(rel, path, l.start, l.text, `${l.callee}()`, 'osrs-only', 'matches no revision-289 name');
                }
                continue;
            }
            // Name table: an array or object whose strings are mostly real names.
            if (!l.regex && l.container !== 0 && !l.callee) {
                const t = tally.get(l.container)!;
                if (t.total >= 3 && t.real / t.total >= 0.6 && l.text.length <= 60) {
                    const n = norm(l.text);
                    if (sets.all.has(n) || sets.debugs.has(l.text.trim().toLowerCase().replace(/ /g, '_')) || isPinnedForm(n, sets) || /^[a-z0-9]+(-[a-z0-9]+)+$/.test(l.text) || l.text.trim().split(/\s+/).length > 4) continue;
                    namesChecked++;
                    const near = nearestName(l.text, sets);
                    if (near) add(rel, path, l.start, l.text, 'name table', 'mismatch', `near "${near}"`);
                    else if (l.text.trim().includes(' ') && /^[A-Za-z]/.test(l.text)) add(rel, path, l.start, l.text, 'name table', 'osrs-only', 'matches no revision-289 name');
                }
            }
        }

        // Ids: a number beside a name key, under an id key, or bound to an identifier that spells an item name.
        const idNamesOk = (pool: 'obj' | 'npc' | 'loc', id: number, expect: string) => {
            const e = norm(expect);
            return (['obj', 'npc', 'loc'] as const).some(pl => (sets.idNames[pl].get(id) ?? []).some(n => n === e || n.includes(e) || n.includes(e.replace(/s$/, ''))));
        };
        const checkId = (id: number, pool: 'obj' | 'npc' | 'loc', expectName: string | null, start: number, use: string) => {
            idsChecked++;
            const names = sets.idNames[pool].get(id);
            if (!names) {
                add(rel, path, start, String(id), use, 'bad-id', `no ${pool} ${id} in the content`);
                return;
            }
            if (expectName !== null && !idNamesOk(pool, id, expectName)) {
                add(rel, path, start, String(id), use, 'bad-id', `${pool} ${id} is "${names[names.length - 1]}", the code expects "${expectName}"`);
            }
        };
        for (const obj of idObjs) {
            for (const { key, id, start } of obj.entries) {
                const keyPool = ID_KEYS.get(key);
                if (keyPool) { checkId(id, keyPool, obj.nm, start, `${key} key`); continue; }
                if (key !== 'id' || obj.nm === null) continue;
                // id beside a name: the pool is the one that holds the name exactly; an id that the pool holds under another name is wrong.
                const nn = norm(obj.nm);
                const pools = (['obj', 'npc', 'loc'] as const).filter(pl => (pl === 'obj' ? sets.items : pl === 'npc' ? sets.npcs : sets.locs).has(nn));
                if (pools.length === 0 || /\d/.test(nn)) continue;
                idsChecked++;
                if (!pools.some(pl => idNamesOk(pl, id, obj.nm!))) {
                    const have = pools.map(pl => sets.idNames[pl].get(id)?.[sets.idNames[pl].get(id)!.length - 1]).filter(Boolean);
                    add(rel, path, start, String(id), 'id beside name', 'bad-id', have.length ? `id ${id} is "${have[0]}", the code expects "${obj.nm}"` : `no ${pools.join('/')} ${id} in the content`);
                }
            }
        }
        // A numeric property or constant whose name spells a real item (two or more words: `rawShark: 383`, `BRONZE_AXE = 1351`).
        const spelled = (id: string) => id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().trim();
        for (const sc of spelledConsts) {
            const words = spelled(sc.name);
            if (words.includes(' ') && sets.items.has(words)) {
                idsChecked++;
                const id = Number(sc.idText);
                const names = sets.idNames.obj.get(id);
                if (!names) add(rel, path, sc.start, sc.idText, `constant ${sc.name}`, 'bad-id', `no item ${id} in the content`);
                else if (!names.includes(words)) add(rel, path, sc.start, sc.idText, `constant ${sc.name}`, 'bad-id', `item ${id} is "${names[names.length - 1]}", the name says "${words}"`);
            }
        }
        for (const c of idCalls) {
            checkId(Number(c.idText), 'obj', null, c.start, `${c.callee}()`);
        }
    }
    return { faults, namesChecked, idsChecked, callees };
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/check-rev289-names.ts [--all]');
        process.exit(0);
    }
    const scan = scanNames();
    const byKind = (k: NameFaultKind) => scan.faults.filter(f => f.kind === k);
    for (const f of scan.faults) console.log(`${f.kind}\t${f.file}\t"${f.text}"\t${f.use}\t${f.detail}`);
    console.log(`rev289-names: ${scan.namesChecked} names checked, ${scan.idsChecked} ids checked, osrs-only=${byKind('osrs-only').length} mismatch=${byKind('mismatch').length} bad-id=${byKind('bad-id').length}`);
    if (process.argv.includes('--all')) {
        for (const [k, v] of [...scan.callees].filter(([, v]) => v.total >= 3 && v.real / v.total >= 0.6).sort()) console.log(`callee ${k} ${v.real}/${v.total}`);
    }
    process.exit(scan.faults.length ? 1 : 0);
}
