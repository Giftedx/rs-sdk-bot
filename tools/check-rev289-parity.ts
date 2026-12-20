// Audits knowledge/, packages/dashboard/client-assets/, packages/planner/, packages/practice/, and scripts/
// for strict RS2 Rev 289 (Lost City, January 17, 2005) parity against vendor/rs-sdk/server/content and PlayerStat.ts,
// while preserving rs-sdk's built-in engine Market / Grand Exchange.
// Usage: bun tools/check-rev289-parity.ts [--strict]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { loadRev289Baseline, type Rev289Baseline } from './rev289-baseline';
import publicBoards from '../packages/planner/src/public-hiscores.json';

export { loadRev289Baseline, type Rev289Baseline };

export interface ParityIssue {
    scope: 'knowledge' | 'client-assets' | 'scripts' | 'core' | 'planner' | 'router' | 'practice' | 'cross-worker';
    file: string;
    detail: string;
}

export const BANNED_SKILLS = [
    'slayer', 'farming', 'construction', 'hunter', 'sailing',
    'summoning', 'dungeoneering', 'divination', 'invention', 'archaeology', 'necromancy',
] as const;

export const BANNED_PRAYERS = [
    'smite', 'redemption', 'retribution', 'chivalry', 'piety', 'rigour', 'augury',
    'eagle eye', 'hawk eye', 'sharp eye', 'mystic might', 'mystic lore', 'mystic will', 'preserve',
] as const;

export const BANNED_SPELLS = [
    'teleblock', 'tele block', 'ancient magick', 'ice barrage', 'ice blitz', 'ice burst', 'ice rush',
    'blood barrage', 'blood blitz', 'shadow barrage', 'smoke barrage', 'lunar', 'vengeance',
    'arceuus', 'home teleport', 'bones to peaches', 'bolt enchant',
] as const;

export const BANNED_OSRS_BANK_TERMS = [
    'chestplate', 'hauberk', 'tassets', 'defender', 'bracers', 'circlet', 'sallet', 'reward casket', "d'hide vamb",
] as const;

export const BANNED_OSRS_ITEM_IDS = new Map<number, string>([
    [7936, 'Pure essence'],
    [13204, 'Platinum token'],
    [4151, 'Abyssal whip'],
    [4153, 'Granite maul'],
    [6570, 'Fire cape'],
    [6585, 'Amulet of fury'],
    [6685, 'Saradomin brew(4)'],
    [6731, 'Seers ring'],
    [6733, 'Archers ring'],
    [6735, 'Warrior ring'],
    [6737, 'Berserker ring'],
    [7462, 'Barrows gloves'],
    [8850, 'Rune defender'],
    [10551, 'Fighter torso'],
    [10828, 'Helm of neitiznot'],
    [11283, 'Dragonfire shield (OSRS)'],
    [11284, 'Dragonfire shield (uncharged OSRS)'],
    [11802, 'Armadyl godsword'],
    [11804, 'Bandos godsword'],
    [11806, 'Saradomin godsword'],
    [11808, 'Zamorak godsword'],
    [11840, 'Dragon boots'],
    [12625, 'Stamina potion(4)'],
    [12695, 'Super combat potion(4)'],
    [12954, 'Dragon defender'],
]);

export const BANNED_OSRS_ITEM_PHRASES = [
    'pure essence', 'platinum token', 'saradomin brew', 'stamina potion', 'super combat',
    'abyssal whip', 'granite maul', 'amulet of fury', 'berserker ring', 'seers ring',
    'archers ring', 'warrior ring', 'fighter torso', 'dragon defender', 'rune defender',
    'dragon boots', 'barrows gloves', 'helm of neitiznot', 'fire cape', 'void knight', 'godsword',
    'onyx', 'berserker necklace', 'regen bracelet', 'combat bracelet',
    'skills necklace', 'ring of stone', 'master wand', 'mages book', "mage's book",
    'infinity boots', 'infinity robe', 'guthix rest', 'sanfew serum', 'antipoison++',
    'saradomin sword', 'dark bow', 'zamorakian spear', 'dharok', 'ahrim', 'karil', 'torag',
    'verac', 'guthan', 'rune crossbow', 'broad bolt', 'diamond bolt', 'dragonstone bolt',
    'ruby bolt', 'darklight', 'keris', 'salve amulet (e)', 'salve amulet(e)',
    'salve amulet (i)', 'salve amulet(i)', 'salve amulet(ei)', 'salve amulet (ei)',
    'void melee', 'void ranger', 'void mage',
    'proselyte', 'smoke devil', 'kraken', 'cerberus', 'zulrah', 'vorkath', 'god wars',
    'corporeal beast', 'dagannoth king', 'giant mole', 'marks of grace', 'motherlode',
    'wintertodt', 'tempoross', 'guardians of the rift', 'kourend', 'zeah', 'varlamore',
    'prifddinas', 'fossil island', 'port phasmatys', 'piscatoris', 'ectofuntus', 'neitiznot',
    'jatizso', 'dorgesh-kaan', 'rune pouch', 'looting bag', 'herb sack', 'seed box',
    'desert treasure', 'recipe for disaster', 'lunar diplomacy', 'dream mentor',
    "king's ransom", 'ghosts ahoy', 'swan song', 'fairy tale', 'animal magnetism',
    'slug menace', 'recruitment drive', 'between a rock', 'hand in the sand', "mourning's end",
] as const;

const BANNED_SKILL_MATCHERS = BANNED_SKILLS.map(sk => ({
    sk,
    re: new RegExp(`['"\`]${sk}['"\`]|\\b${sk}_(?:lvl|level|xp)\\b`, 'i'),
}));
const BANNED_PRAYER_MATCHERS = BANNED_PRAYERS.map(pr => ({
    pr,
    re: pr === 'preserve' ? /['"`]Preserve['"`]/ : new RegExp(`['"\`]${pr.replace(/\s+/g, '\\s+')}['"\`]`, 'i'),
}));
const BANNED_SPELL_MATCHERS = BANNED_SPELLS.map(sp => ({
    sp,
    re: sp === 'lunar' ? /['"`]Lunar/i : new RegExp(`['"\`]${sp.replace(/\s+/g, '\\s+')}['"\`]`, 'i'),
}));
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phraseBody = (p: string) => escapeRegex(p).replace(/\\ /g, '\\s+');
const BANNED_ITEM_PHRASE_MATCHERS = BANNED_OSRS_ITEM_PHRASES.map(phrase => ({
    phrase,
    id: [...BANNED_OSRS_ITEM_IDS].find(([, label]) => label.toLowerCase() === phrase)?.[0],
    re: new RegExp(`(?<![a-z0-9])${phraseBody(phrase)}(?![a-z0-9+])`, 'i'),
}));
const BANNED_ITEM_PHRASES_COMBINED_RE = new RegExp(
    `(?<![a-z0-9])(?:${BANNED_OSRS_ITEM_PHRASES.map(phraseBody).join('|')})(?![a-z0-9+])`,
    'i',
);
const BANNED_ITEM_PHRASES_PREFILTER_RE = new RegExp(BANNED_OSRS_ITEM_PHRASES.map(phraseBody).join('|'), 'i');
const ID_DECL_PREFILTER_RE = /PURE_ESSENCE|ITEM_ID|itemId|objId|npcId|locId|protectedSet|\{\s*id:/i;
const BANNED_ITEM_ID_MATCHERS = [...BANNED_OSRS_ITEM_IDS.entries()].map(([id, label]) => ({
    id,
    label,
    re: new RegExp(`\\b${id}\\b`),
}));
const BANNED_ITEM_IDS_COMBINED_RE = new RegExp(`\\b(?:${[...BANNED_OSRS_ITEM_IDS.keys()].join('|')})\\b`);
const BANNED_SKILLS_COMBINED_RE = new RegExp(`${BANNED_SKILL_MATCHERS.map(m => `(?:${m.re.source})`).join('|')}|\\bslayer\\/drop\\b`, 'i');
const BANNED_PRAYERS_COMBINED_RE = new RegExp(BANNED_PRAYER_MATCHERS.map(m => `(?:${m.re.source})`).join('|'), 'i');
const BANNED_SPELLS_COMBINED_RE = new RegExp(BANNED_SPELL_MATCHERS.map(m => `(?:${m.re.source})`).join('|'), 'i');
const COORD_OR_PORT_RE = /\b(?:x|z|worldX|worldZ|port|tick|cap|budget)\b\s*[:=]/;
const NEGATIVE_COMMENT_RE = /^\s*\/\/.*\b(no|absent|off|not in|never|neither|without)\b/i;
const ABSENT_DECL_RE = /^\s*(?:const|let)\s+absent\s*=/;
const POW7_PREFILTER_RE = /Math\.pow\s*\(|2\s*\*\*/;
const POW7_LINE_RE = /\bMath\.pow\s*\(\s*2\s*,[^)]*\/\s*7\b|\b2\s*\*\*\s*\([^)]*\/\s*7\b/;
const DFS_PREFILTER_RE = /dragonfire\s+shield/i;
const DFS_LINE_RE = /\bdragonfire\s+shield\b[^\n]*\b75\b/i;
const FOUR_DIGIT_RE = /\b\d{4,6}\b/;
const ITEM_ID_DECL_RE = /\b(?:PURE_ESSENCE|ITEM_ID|itemId|objId)\s*[:=]\s*(\d{4,6})\b/gi;

// Unified whitespace-folding lowercase Aho-Corasick automaton: finds all candidate skills, prayers, spells,
// banned item phrases, DFS, and banned item IDs in one O(n) pass over each file's characters.
const AC_SKILL = 1;
const AC_PRAYER = 2;
const AC_SPELL = 4;
const AC_PHRASE = 8;
const AC_DFS = 16;
const AC_ID = 32;
const AC_POW = 64;
const AC_WS = 32;

const parityAc = (() => {
    const next: Int32Array[] = [new Int32Array(128).fill(-1)];
    const fail: number[] = [0];
    const out: number[] = [0];
    const add = (raw: string, bit: number) => {
        const w = raw.toLowerCase().replace(/\s+/g, ' ');
        let s = 0;
        for (let i = 0; i < w.length; i++) {
            const c = w.charCodeAt(i);
            if (c >= 128) return;
            let ns = next[s]![c]!;
            if (ns < 0) {
                ns = next.length;
                next[s]![c] = ns;
                next.push(new Int32Array(128).fill(-1));
                fail.push(0);
                out.push(0);
            }
            s = ns;
        }
        out[s] |= bit;
    };
    for (const sk of BANNED_SKILLS) add(sk, AC_SKILL);
    for (const pr of BANNED_PRAYERS) add(pr, AC_PRAYER);
    for (const sp of BANNED_SPELLS) add(sp, AC_SPELL);
    for (const ph of BANNED_OSRS_ITEM_PHRASES) add(ph, AC_PHRASE);
    add('dragonfire shield', AC_DFS);
    for (const id of BANNED_OSRS_ITEM_IDS.keys()) add(String(id), AC_ID);
    add('math.pow', AC_POW);
    add('**', AC_POW);

    const q: number[] = [];
    for (let c = 0; c < 128; c++) {
        const ns = next[0]![c]!;
        if (ns >= 0) { fail[ns] = 0; q.push(ns); }
        else next[0]![c] = 0;
    }
    for (let qi = 0; qi < q.length; qi++) {
        const u = q[qi]!;
        for (let c = 0; c < 128; c++) {
            const v = next[u]![c]!;
            if (v >= 0) {
                let f = fail[u]!;
                while (next[f]![c]! < 0) f = fail[f]!;
                const fn = next[f]![c]!;
                fail[v] = fn;
                out[v] |= out[fn]!;
                q.push(v);
            } else {
                next[u]![c] = next[fail[u]!]![c]!;
            }
        }
    }
    const table = new Int32Array(next.length * 128);
    for (let s = 0; s < next.length; s++) table.set(next[s]!, s * 128);
    return { table, out: new Uint8Array(out) };
})();

function scanParityFlags(text: string): number {
    const { table, out } = parityAc;
    let s = 0;
    let flags = 0;
    let prevWs = false;
    for (let i = 0; i < text.length; i++) {
        let c = text.charCodeAt(i);
        if (c === 32 || c === 9 || c === 10 || c === 13) {
            if (prevWs) continue;
            prevWs = true;
            c = AC_WS;
        } else {
            prevWs = false;
            if (c >= 65 && c <= 90) c += 32;
            else if (c >= 128) { s = 0; continue; }
        }
        s = table[(s << 7) | c]!;
        flags |= out[s]!;
    }
    return flags;
}
const STRUCT_ID_DECL_RE = /\{\s*id:\s*(\d{4,6})\s*,\s*(?:count|qty|amount)\s*:/gi;
const NPC_ID_DECL_RE = /\bnpcId\s*[:=]\s*(\d{4,6})\b/gi;
const LOC_ID_DECL_RE = /\blocId\s*[:=]\s*(\d{4,6})\b/gi;
const PROTECT_SET_RE = /\bprotectedSet\s*=\s*new Set\(\[([^\]]+)\]/i;
const FOUR_TO_SIX_DIGITS_RE = /\b(\d{4,6})\b/g;
const ITEM_HELPER_ID_RE = /\b(?:sum|has|hasItem|invCount|bankCount|itemCount)\s*\([^)]*\b(\d{4,5})\b/g;
const cmpEntryName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// Cross-worker exclusion set (empty once all Wave 2/3 fixes landed on master); non-empty in tests/local overrides enforces --strict failure.
export const KNOWN_CROSS_WORKER_FILES = new Set<string>();

function walkExt(dir: string, ext: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(cmpEntryName)) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walkExt(p, ext, out);
        else if (entry.name.endsWith(ext)) out.push(p);
    }
    return out;
}

function walkExts(dir: string, tsOut: string[], jsonOut: string[]): void {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(cmpEntryName)) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walkExts(p, tsOut, jsonOut);
        else if (entry.name.endsWith('.ts')) tsOut.push(p);
        else if (entry.name.endsWith('.json')) jsonOut.push(p);
    }
}

// MaxBittker/rs-sdk 6c081503 serves the public hiscores independently of the practice pack.
// Verify its public icon by content. This grants no skill eligibility to a practice worker.
export function isPublicSkillIcon(file: string, bytes: Uint8Array): boolean {
    return file === 'skill-slayer.png' && createHash('sha256').update(bytes).digest('hex') ===
        '48ed38602955caee449f171d447f598a8afb1d4264764d2e597b5baa88f1f3e5';
}

/** Checks that a list of skill names belongs to the practice SDK's enabled skills. */
export function checkSkillsList(skills: readonly string[], baseline: Pick<Rev289Baseline, 'skills'>, file: string, scope: ParityIssue['scope']): ParityIssue[] {
    const issues: ParityIssue[] = [];
    for (const sk of skills) {
        if (!baseline.skills.has(sk.toLowerCase())) issues.push({ scope, file, detail: `non-rev-289 skill "${sk}"` });
    }
    return issues;
}

/** Checks that a list of prayer names belongs strictly to Rev 289's 15 prayers. */
export function checkPrayersList(prayers: readonly string[], baseline: Pick<Rev289Baseline, 'prayers'>, file: string, scope: ParityIssue['scope']): ParityIssue[] {
    const issues: ParityIssue[] = [];
    for (const p of prayers) {
        if (!baseline.prayers.has(p.toLowerCase())) issues.push({ scope, file, detail: `non-rev-289 prayer "${p}"` });
    }
    return issues;
}

/** Checks that a list of spell names belongs strictly to Rev 289's 52 Standard spells. */
export function checkSpellsList(spells: readonly string[], baseline: Pick<Rev289Baseline, 'spells'>, file: string, scope: ParityIssue['scope']): ParityIssue[] {
    const issues: ParityIssue[] = [];
    for (const s of spells) {
        if (!baseline.spells.has(s.toLowerCase())) issues.push({ scope, file, detail: `non-rev-289 spell "${s}"` });
    }
    return issues;
}

/** Checks that all item IDs (and optional display names) exist in Rev 289 obj.pack/.obj. */
export function validateItemIds(items: readonly { id: number; name?: string }[], baseline: Pick<Rev289Baseline, 'objById' | 'objNameById'>, file: string, scope: ParityIssue['scope']): ParityIssue[] {
    const issues: ParityIssue[] = [];
    for (const it of items) {
        if (!baseline.objById.has(it.id)) {
            issues.push({ scope, file, detail: `non-rev-289 item ID ${it.id}${it.name ? ` ("${it.name}")` : ''}` });
            continue;
        }
        if (it.name) {
            const expected = baseline.objNameById.get(it.id);
            if (expected && expected.toLowerCase() !== it.name.toLowerCase()) {
                issues.push({ scope, file, detail: `item ID ${it.id} named "${it.name}", expected "${expected}"` });
            }
        }
    }
    return issues;
}

/** Validates all generated files under knowledge/ against the Rev 289 baseline. */
export function checkKnowledgeParity(repoRoot: string, baseline: Rev289Baseline): ParityIssue[] {
    const issues: ParityIssue[] = [];
    const readJson = (name: string) => JSON.parse(readFileSync(join(repoRoot, 'knowledge', name), 'utf8'));

    const items = readJson('items.json') as { id: number; debugname: string }[];
    for (const it of items) {
        const expected = baseline.objById.get(it.id);
        if (expected !== it.debugname) issues.push({ scope: 'knowledge', file: 'knowledge/items.json', detail: `item ${it.id} (${it.debugname}) mismatch with obj.pack (${expected})` });
    }

    const gear = readJson('gear.json') as { id: number; debugname: string; requires?: { skills?: Record<string, number>; src?: string }; special?: { energy: number; pvp: boolean } }[];
    for (const g of gear) {
        if (baseline.objById.get(g.id) !== g.debugname) issues.push({ scope: 'knowledge', file: 'knowledge/gear.json', detail: `gear ${g.id} (${g.debugname}) missing in obj.pack` });
        const skills = Object.keys(g.requires?.skills ?? {});
        if (g.requires?.src && skills.length === 0) issues.push({ scope: 'knowledge', file: 'knowledge/gear.json', detail: `gear ${g.id} (${g.debugname}) has levelrequire src with empty skills` });
        issues.push(...checkSkillsList(skills, baseline, 'knowledge/gear.json', 'knowledge'));
    }
    const specDebugs = new Set(gear.filter(g => g.special).map(g => g.debugname));
    for (const s of baseline.specwepDebugs) {
        if (!specDebugs.has(s)) issues.push({ scope: 'knowledge', file: 'knowledge/gear.json', detail: `specwep item "${s}" missing special metadata` });
    }

    const npcs = readJson('npcs.json') as { id: number; debugname: string }[];
    for (const n of npcs) {
        if (baseline.npcById.get(n.id) !== n.debugname) issues.push({ scope: 'knowledge', file: 'knowledge/npcs.json', detail: `npc ${n.id} (${n.debugname}) mismatch with npc.pack` });
    }

    const doors = readJson('doors.json') as { id: number; loc: string }[];
    for (const d of doors) {
        if (!baseline.locById.has(d.id)) issues.push({ scope: 'knowledge', file: 'knowledge/doors.json', detail: `door loc ${d.id} (${d.loc}) missing in loc.pack` });
    }

    const pickables = readJson('pickables.json') as Record<string, { name: string }>;
    for (const [idStr, p] of Object.entries(pickables)) {
        const id = Number(idStr);
        if (!baseline.locById.has(id)) issues.push({ scope: 'knowledge', file: 'knowledge/pickables.json', detail: `pickable loc ${id} (${p.name}) missing in loc.pack` });
    }

    const skills = readJson('skills.json') as { skill: string }[];
    issues.push(...checkSkillsList([...new Set(skills.map(s => s.skill))], baseline, 'knowledge/skills.json', 'knowledge'));

    const ladders = readJson('ladders.json') as { ladders: Record<string, unknown> };
    issues.push(...checkSkillsList(Object.keys(ladders.ladders), baseline, 'knowledge/ladders.json', 'knowledge'));

    const rates = readJson('rates.json') as { skill: string }[];
    issues.push(...checkSkillsList([...new Set(rates.map(r => r.skill))], baseline, 'knowledge/rates.json', 'knowledge'));

    const quests = readJson('quests.json') as { varp: string; questPoints?: number; xp?: { skill: string }[] }[];
    if (quests.length !== publicBoards.questCount) {
        issues.push({ scope: 'knowledge', file: 'knowledge/quests.json', detail: `expected ${publicBoards.questCount} rev-289 quests, found ${quests.length}` });
    }
    const totalQp = quests.reduce((sum, q) => sum + (q.questPoints ?? 0), 0);
    if (totalQp !== publicBoards.maxQuestPoints) {
        issues.push({ scope: 'knowledge', file: 'knowledge/quests.json', detail: `expected ${publicBoards.maxQuestPoints} rev-289 quest points, found ${totalQp}` });
    }
    issues.push(...checkSkillsList([...new Set(quests.flatMap(q => (q.xp ?? []).map(x => x.skill)))], baseline, 'knowledge/quests.json', 'knowledge'));

    const drops = readJson('drops.json') as { trigger: string; always?: { item?: string }[]; rolls?: { item?: string; items?: { item?: string }[] }[] }[];
    for (const d of drops) {
        for (const a of d.always ?? []) {
            if (a.item && a.item !== 'death_drop' && !baseline.objIdsByDebug.has(a.item)) {
                issues.push({ scope: 'knowledge', file: 'knowledge/drops.json', detail: `${d.trigger}: non-rev-289 or invalid always item "${a.item}"` });
            }
        }
        for (const r of d.rolls ?? []) {
            if (r.item && r.item !== 'death_drop' && !baseline.objIdsByDebug.has(r.item)) {
                issues.push({ scope: 'knowledge', file: 'knowledge/drops.json', detail: `${d.trigger}: non-rev-289 or invalid roll item "${r.item}"` });
            }
            for (const sub of r.items ?? []) {
                if (sub.item && sub.item !== 'death_drop' && !baseline.objIdsByDebug.has(sub.item)) {
                    issues.push({ scope: 'knowledge', file: 'knowledge/drops.json', detail: `${d.trigger}: non-rev-289 or invalid proc item "${sub.item}"` });
                }
            }
        }
    }

    const shops = readJson('shops.json') as { inv: string; stock?: { item: string }[] }[];
    for (const sh of shops) {
        if (/^(?:skill_guide|smithing_|crafting_make_)/i.test(sh.inv)) {
            issues.push({ scope: 'knowledge', file: 'knowledge/shops.json', detail: `non-shop UI interface inventory "${sh.inv}" leaked into shops.json` });
        }
        for (const st of sh.stock ?? []) {
            if (!baseline.objIdsByDebug.has(st.item)) {
                issues.push({ scope: 'knowledge', file: 'knowledge/shops.json', detail: `${sh.inv}: stock item "${st.item}" missing in obj.pack` });
            }
        }
    }

    const actions = readJson('actions.json') as { domain: string }[];
    const actionSkills = [...new Set(actions.filter(a => a.domain.startsWith('skill/')).map(a => a.domain.slice('skill/'.length)).filter(s => s !== 'combat'))];
    issues.push(...checkSkillsList(actionSkills, baseline, 'knowledge/actions.json', 'knowledge'));

    const teleports = readJson('teleports.json') as { teleports: { kind: string; name: string }[] };
    issues.push(...checkSpellsList(teleports.teleports.filter(t => t.kind === 'spell').map(t => t.name), baseline, 'knowledge/teleports.json', 'knowledge'));

    return issues;
}

/** Validates quest-reqs.json for rev 289 skill names, quest names, and absence of known OSRS wiki/godbook artifacts. */
export function checkQuestReqs(reqs: Record<string, { s?: [string, number, number][]; q?: [string, number][] }>, baseline: Pick<Rev289Baseline, 'skills' | 'questNames'>, file: string, scope: ParityIssue['scope']): ParityIssue[] {
    const issues: ParityIssue[] = [];
    for (const [qName, r] of Object.entries(reqs)) {
        if (baseline.questNames.size > 0 && !baseline.questNames.has(qName.toLowerCase())) {
            issues.push({ scope, file, detail: `unknown non-rev-289 quest "${qName}"` });
        }
        for (const [prereq] of r.q ?? []) {
            if (baseline.questNames.size > 0 && !baseline.questNames.has(prereq.toLowerCase())) {
                issues.push({ scope, file, detail: `quest "${qName}" references unknown non-rev-289 prerequisite "${prereq}"` });
            }
        }
        issues.push(...checkSkillsList((r.s ?? []).map(([sk]) => sk), baseline, file, scope));
    }
    if (reqs['Priest in Peril']?.q?.some(([n]) => n === 'Rune Mysteries Quest')) {
        issues.push({ scope, file, detail: 'Priest in Peril lists OSRS-only Rune Mysteries Quest prerequisite' });
    }
    if (reqs['Horror from the Deep']?.s?.some(([s, lv]) => s === 'Prayer' && lv === 50)) {
        issues.push({ scope, file, detail: 'Horror from the Deep lists post-quest godbook 50 Prayer check' });
    }
    return issues;
}

/** Validates packages/dashboard/client-assets/*.json and PNG icons against the Rev 289 baseline. */
export function checkDashboardAssetsParity(repoRoot: string, baseline: Rev289Baseline): ParityIssue[] {
    const issues: ParityIssue[] = [];
    const caDir = join(repoRoot, 'packages', 'dashboard', 'client-assets');
    const readAsset = (name: string) => JSON.parse(readFileSync(join(caDir, name), 'utf8'));

    const itemList = readAsset('item-list.json') as [number, string, string][];
    issues.push(...validateItemIds(itemList.map(([id, name]) => ({ id, name })), baseline, 'packages/dashboard/client-assets/item-list.json', 'client-assets'));

    const itemSources = readAsset('item-sources.json') as Record<string, unknown>;
    for (const id of Object.keys(itemSources)) {
        if (!baseline.objById.has(Number(id))) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/item-sources.json', detail: `non-rev-289 item ID ${id}` });
    }

    for (const f of ['item-bonuses.json', 'item-alch.json', 'weapon-speed.json'] as const) {
        const obj = readAsset(f) as Record<string, unknown>;
        for (const k of Object.keys(obj)) {
            if (/^\d+$/.test(k)) {
                if (!baseline.objById.has(Number(k))) issues.push({ scope: 'client-assets', file: `packages/dashboard/client-assets/${f}`, detail: `non-rev-289 item ID ${k}` });
            } else if (!baseline.objNames.has(k)) {
                issues.push({ scope: 'client-assets', file: `packages/dashboard/client-assets/${f}`, detail: `unknown item name "${k}"` });
            }
        }
    }

    const itemStats = readAsset('item-stats.json') as Record<string, unknown>;
    for (const k of Object.keys(itemStats)) {
        if (!baseline.objNames.has(k)) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/item-stats.json', detail: `unknown item name "${k}"` });
    }

    const pkKits = readAsset('pk-kits.json') as { name: string; worn: Record<string, [string, number, number]>; carried: [string, number, number][] }[];
    for (const kit of pkKits) {
        const rows = [...Object.values(kit.worn), ...kit.carried].map(([name, , id]) => ({ id, name }));
        issues.push(...validateItemIds(rows, baseline, 'packages/dashboard/client-assets/pk-kits.json', 'client-assets'));
    }

    const spellbook = readAsset('spellbook.json') as { spells: [string, number, [string, number][]][]; staffs: Record<string, string[]>; combat: [string, number, number, [string, number][], string | null, number][] };
    issues.push(...checkSpellsList([
        ...spellbook.spells.map(([n]) => n),
        ...spellbook.combat.map(([n]) => n),
    ], baseline, 'packages/dashboard/client-assets/spellbook.json', 'client-assets'));
    for (const s of Object.values(spellbook.staffs).flat()) {
        if (!baseline.objNames.has(s)) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/spellbook.json', detail: `unknown staff "${s}"` });
    }

    const skillActions = readAsset('skill-actions.json') as Record<string, unknown>;
    issues.push(...checkSkillsList(Object.keys(skillActions), baseline, 'packages/dashboard/client-assets/skill-actions.json', 'client-assets'));

    const npcNames = readAsset('npc-names.json') as ([string, number?] | null)[];
    for (let id = 0; id < npcNames.length; id++) {
        const row = npcNames[id];
        if (!row) continue;
        if (!baseline.npcById.has(id)) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/npc-names.json', detail: `non-rev-289 NPC ID ${id}` });
        else if (!baseline.npcNames.has(row[0].toLowerCase())) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/npc-names.json', detail: `unknown NPC "${row[0]}"` });
    }
    const npcSpawns = readAsset('npc-spawns.json') as [string, ...unknown[]][];
    for (const [name] of npcSpawns) {
        if (!baseline.npcNames.has(name.toLowerCase())) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/npc-spawns.json', detail: `unknown NPC "${name}"` });
    }
    const npcHunt = readAsset('npc-hunt.json') as [string, ...unknown[]][];
    for (const [name] of npcHunt) {
        if (!baseline.npcNames.has(name.toLowerCase())) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/npc-hunt.json', detail: `unknown NPC "${name}"` });
    }
    const npcDrops = readAsset('npc-drops.json') as { byId: Record<string, unknown>; byName: Record<string, unknown> };
    for (const id of Object.keys(npcDrops.byId)) {
        if (!baseline.npcById.has(Number(id))) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/npc-drops.json', detail: `non-rev-289 NPC ID ${id}` });
    }
    for (const name of Object.keys(npcDrops.byName)) {
        if (!baseline.npcNames.has(name.toLowerCase())) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/npc-drops.json', detail: `unknown NPC "${name}"` });
    }
    for (const f of ['npc-defence.json', 'npc-loot.json'] as const) {
        for (const name of Object.keys(readAsset(f) as Record<string, unknown>)) {
            if (!baseline.npcNames.has(name.toLowerCase())) issues.push({ scope: 'client-assets', file: `packages/dashboard/client-assets/${f}`, detail: `unknown NPC "${name}"` });
        }
    }

    const resources = readAsset('resources.json') as { kinds?: Record<string, unknown>; depleted?: number[] };
    for (const id of [...Object.keys(resources.kinds ?? {}).map(Number), ...(resources.depleted ?? [])]) {
        if (!baseline.locById.has(id)) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/resources.json', detail: `non-rev-289 loc ID ${id}` });
    }

    const cooking = readAsset('cooking.json') as Record<string, { c?: string }>;
    for (const [raw, info] of Object.entries(cooking)) {
        if (!baseline.objNames.has(raw)) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/cooking.json', detail: `unknown item "${raw}"` });
        if (info.c && !baseline.objNames.has(info.c)) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/cooking.json', detail: `unknown cooked item "${info.c}"` });
    }
    const runecraft = readAsset('runecraft.json') as Record<string, unknown>;
    for (const rune of Object.keys(runecraft)) {
        if (!baseline.objNames.has(rune)) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/runecraft.json', detail: `unknown rune "${rune}"` });
    }
    const thieving = readAsset('thieving.json') as Record<string, unknown>;
    for (const npc of Object.keys(thieving)) {
        if (!baseline.npcNames.has(npc.toLowerCase())) issues.push({ scope: 'client-assets', file: 'packages/dashboard/client-assets/thieving.json', detail: `unknown NPC "${npc}"` });
    }

    const questReqs = readAsset('quest-reqs.json') as Record<string, { s?: [string, number, number][]; q?: [string, number][] }>;
    issues.push(...checkQuestReqs(questReqs, baseline, 'packages/dashboard/client-assets/quest-reqs.json', 'client-assets'));

    const questRewards = readAsset('quest-rewards.json') as Record<string, { xp?: Record<string, number> }>;
    for (const [qName, r] of Object.entries(questRewards)) {
        issues.push(...checkSkillsList(Object.keys(r.xp ?? {}), baseline, 'packages/dashboard/client-assets/quest-rewards.json', 'client-assets'));
    }

    // Ensure no post-289 skill/prayer/spell PNG assets remain in client-assets.
    for (const f of readdirSync(caDir)) {
        if (!f.endsWith('.png')) continue;
        if (f.startsWith('skill-') && BANNED_SKILLS.some(sk => f === `skill-${sk}.png`)) {
            if (isPublicSkillIcon(f, readFileSync(join(caDir, f)))) continue;
            issues.push({ scope: 'client-assets', file: `packages/dashboard/client-assets/${f}`, detail: 'banned post-289 skill icon' });
        }
        if (f.startsWith('prayer-') && BANNED_PRAYERS.some(pr => f === `prayer-${pr.replace(/\s+/g, '-')}.png`)) {
            issues.push({ scope: 'client-assets', file: `packages/dashboard/client-assets/${f}`, detail: 'banned post-289 prayer icon' });
        }
        if (f.startsWith('spell-') && BANNED_SPELLS.some(sp => f === `spell-${sp.replace(/\s+/g, '-')}.png`)) {
            issues.push({ scope: 'client-assets', file: `packages/dashboard/client-assets/${f}`, detail: 'banned post-289 spell icon' });
        }
    }

    return issues;
}

/** Audits one script's text for non-rev-289 item/NPC/loc IDs, OSRS XP curves, post-289 skills/prayers/spells, or OSRS item/bank terms. */
export function findScriptParityIssues(
    relPath: string,
    text: string,
    baseline: Pick<Rev289Baseline, 'maxObjId'> & Partial<Pick<Rev289Baseline, 'maxNpcId' | 'maxLocId' | 'skills' | 'objNameById' | 'objNames'>>,
    scope: ParityIssue['scope'] = 'scripts',
): ParityIssue[] {
    const isStageFile = relPath === 'packages/workers/src/logistics/stage.ts';
    const flags = scanParityFlags(text);
    const hasIdHint = text.includes('id') || text.includes('Id') || text.includes('ID') || text.includes('ESSENCE') || text.includes('protectedSet');
    const hasPow7 = (flags & AC_POW) !== 0 && POW7_PREFILTER_RE.test(text);
    const hasIdDecl = hasIdHint && FOUR_DIGIT_RE.test(text) && ID_DECL_PREFILTER_RE.test(text);
    const hasBannedId = (flags & AC_ID) !== 0 && BANNED_ITEM_IDS_COMBINED_RE.test(text);
    const hasBannedSkill = (flags & AC_SKILL) !== 0 && BANNED_SKILLS_COMBINED_RE.test(text);
    const hasBannedPhrase = (flags & AC_PHRASE) !== 0 && BANNED_ITEM_PHRASES_PREFILTER_RE.test(text);
    const hasDfs = (flags & AC_DFS) !== 0 && DFS_PREFILTER_RE.test(text);
    const hasBannedPrayer = (flags & AC_PRAYER) !== 0 && BANNED_PRAYERS_COMBINED_RE.test(text);
    const hasBannedSpell = (flags & AC_SPELL) !== 0 && BANNED_SPELLS_COMBINED_RE.test(text);
    if (!hasPow7 && !hasIdDecl && !hasBannedId && !hasBannedSkill && !hasBannedPhrase && !hasDfs && !hasBannedPrayer && !hasBannedSpell && !isStageFile) {
        return [];
    }

    const issues: ParityIssue[] = [];
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (!line) continue;
        const trimmed = line.trim();
        if (!trimmed) continue;
        const isComment = trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
        const isNegativeComment = (isComment && NEGATIVE_COMMENT_RE.test(line)) || ABSENT_DECL_RE.test(line);
        let caughtIdsOnLine: Set<number> | undefined;
        const markCaught = (id: number) => {
            if (!caughtIdsOnLine) caughtIdsOnLine = new Set();
            caughtIdsOnLine.add(id);
            return caughtIdsOnLine;
        };

        if (hasPow7 && !isComment && (line.includes('Math.pow') || line.includes('**')) && POW7_LINE_RE.test(line)) {
            issues.push({ scope, file: `${relPath}:${i + 1}`, detail: 'post-rev-289 OSRS 2^(L/7) XP curve formula' });
        }

        if (hasIdDecl && (line.includes('id') || line.includes('Id') || line.includes('ID') || line.includes('ESSENCE') || line.includes('protectedSet')) && ID_DECL_PREFILTER_RE.test(line)) {
            // Flag explicit item-ID declarations above obj.pack max (4088), excluding coords/ticks/ports/interface IDs.
            ITEM_ID_DECL_RE.lastIndex = 0;
            for (const m of line.matchAll(ITEM_ID_DECL_RE)) {
                const id = Number(m[1]);
                if (id > baseline.maxObjId && !caughtIdsOnLine?.has(id)) {
                    caughtIdsOnLine = markCaught(id);
                    issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `non-rev-289 item ID ${id} (max obj.pack=${baseline.maxObjId})` });
                }
            }
            STRUCT_ID_DECL_RE.lastIndex = 0;
            for (const m of line.matchAll(STRUCT_ID_DECL_RE)) {
                const id = Number(m[1]);
                if (id > baseline.maxObjId && !caughtIdsOnLine?.has(id)) {
                    caughtIdsOnLine = markCaught(id);
                    issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `non-rev-289 structured item ID ${id} (max obj.pack=${baseline.maxObjId})` });
                }
            }
            if (baseline.maxNpcId !== undefined) {
                NPC_ID_DECL_RE.lastIndex = 0;
                for (const m of line.matchAll(NPC_ID_DECL_RE)) {
                    const id = Number(m[1]);
                    if (id > baseline.maxNpcId) {
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `non-rev-289 npc ID ${id} (max npc.pack=${baseline.maxNpcId})` });
                    }
                }
            }
            if (baseline.maxLocId !== undefined) {
                LOC_ID_DECL_RE.lastIndex = 0;
                for (const m of line.matchAll(LOC_ID_DECL_RE)) {
                    const id = Number(m[1]);
                    if (id > baseline.maxLocId) {
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `non-rev-289 loc ID ${id} (max loc.pack=${baseline.maxLocId})` });
                    }
                }
            }
            const protectSet = PROTECT_SET_RE.exec(line);
            if (protectSet) {
                FOUR_TO_SIX_DIGITS_RE.lastIndex = 0;
                for (const m of protectSet[1]!.matchAll(FOUR_TO_SIX_DIGITS_RE)) {
                    const id = Number(m[1]);
                    if (id > baseline.maxObjId) {
                        caughtIdsOnLine = markCaught(id);
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `non-rev-289 protected item ID ${id} (max obj.pack=${baseline.maxObjId})` });
                    }
                }
            }
        }
        // Flag known post-289 OSRS item IDs in item-helper calls or non-coord ID references.
        if (hasBannedId && BANNED_ITEM_IDS_COMBINED_RE.test(line)) {
            ITEM_HELPER_ID_RE.lastIndex = 0;
            for (const m of line.matchAll(ITEM_HELPER_ID_RE)) {
                const id = Number(m[1]);
                if (id > baseline.maxObjId && !caughtIdsOnLine?.has(id) && BANNED_OSRS_ITEM_IDS.has(id)) {
                    caughtIdsOnLine = markCaught(id);
                    issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `non-rev-289 item ID ${id} (${BANNED_OSRS_ITEM_IDS.get(id)})` });
                }
            }
            if (!isNegativeComment && !COORD_OR_PORT_RE.test(line)) {
                for (const { id, label, re } of BANNED_ITEM_ID_MATCHERS) {
                    if (baseline.objNameById?.get(id)?.toLowerCase() === label.toLowerCase()) continue;
                    if (!caughtIdsOnLine?.has(id) && re.test(line)) {
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `non-rev-289 item ID ${id} (${label})` });
                    }
                }
            }
        }

        // Flag post-289 skills, item phrases, prayers, and spells in runtime literals or non-negated lines.
        if (!isNegativeComment) {
            if (hasBannedSkill && BANNED_SKILLS_COMBINED_RE.test(line)) {
                for (const { sk, re } of BANNED_SKILL_MATCHERS) {
                    if (baseline.skills?.has(sk)) continue;
                    if (re.test(line) || (sk === 'slayer' && /\bslayer\/drop\b/i.test(line))) {
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `post-rev-289 skill "${sk}" in ${trimmed.slice(0, 80)}` });
                    }
                }
            }
            if (hasBannedPhrase && BANNED_ITEM_PHRASES_COMBINED_RE.test(line)) {
                for (const { phrase, id, re } of BANNED_ITEM_PHRASE_MATCHERS) {
                    if (id !== undefined ? baseline.objNameById?.get(id)?.toLowerCase() === phrase : baseline.objNames?.has(phrase)) continue;
                    if (re.test(line)) {
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `post-rev-289 item phrase "${phrase}" in ${trimmed.slice(0, 80)}` });
                    }
                }
            }
            if (hasDfs && DFS_LINE_RE.test(line)) {
                issues.push({ scope, file: `${relPath}:${i + 1}`, detail: 'post-rev-289 75-Defence Dragonfire shield reference (Rev 289 Dragonfire shield is 1-Def antidragonbreathshield)' });
            }
            if (hasBannedPrayer && BANNED_PRAYERS_COMBINED_RE.test(line)) {
                for (const { pr, re } of BANNED_PRAYER_MATCHERS) {
                    if (re.test(line)) {
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: pr === 'preserve' ? 'post-rev-289 prayer literal "Preserve"' : `post-rev-289 prayer "${pr}"` });
                    }
                }
            }
            if (hasBannedSpell && BANNED_SPELLS_COMBINED_RE.test(line)) {
                for (const { sp, re } of BANNED_SPELL_MATCHERS) {
                    if (re.test(line)) {
                        issues.push({ scope, file: `${relPath}:${i + 1}`, detail: sp === 'lunar' ? 'post-rev-289 spellbook "lunar"' : `post-rev-289 spell "${sp}"` });
                    }
                }
            }
        }

        if (isStageFile) {
            const lower = line.toLowerCase();
            for (const term of BANNED_OSRS_BANK_TERMS) {
                if (lower.includes(term)) {
                    issues.push({ scope, file: `${relPath}:${i + 1}`, detail: `post-rev-289 bank-sort keyword "${term}"` });
                }
            }
        }
    }

    return issues;
}

/** Audits non-test script files under scripts/ against the Rev 289 baseline. */
export function checkScriptsParity(
    repoRoot: string,
    baseline: Rev289Baseline,
    opts: { includeCrossWorker?: boolean; crossWorkerFiles?: ReadonlySet<string>; textCache?: Map<string, string> } = {},
): ParityIssue[] {
    const issues: ParityIssue[] = [];
    const crossFiles = opts.crossWorkerFiles ?? KNOWN_CROSS_WORKER_FILES;
    const scriptsRoot = join(repoRoot, 'scripts');
    if (!existsSync(scriptsRoot)) return issues;
    const cache = opts.textCache;
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort(cmpEntryName)) {
            const p = join(dir, entry.name);
            if (entry.isDirectory()) { walk(p); continue; }
            if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
            const rel = relative(repoRoot, p).replace(/\\/g, '/');
            if (rel === 'tools/check-rev289-parity.ts') continue;
            const isCross = crossFiles.has(rel);
            if (isCross && !opts.includeCrossWorker) continue;
            const text = cache?.get(rel) ?? readFileSync(p, 'utf8');
            cache?.set(rel, text);
            issues.push(...findScriptParityIssues(rel, text, baseline, isCross ? 'cross-worker' : 'scripts'));
        }
    };
    walk(scriptsRoot);
    return issues;
}

/** Audits packages/core/src/, packages/knowledge/src/, packages/workers/src/, and packages/dashboard/gen-*.ts against Rev 289 parity. */
export function checkCoreAndKnowledgeCodeParity(repoRoot: string, baseline: Rev289Baseline, textCache?: Map<string, string>): ParityIssue[] {
    const issues: ParityIssue[] = [];
    for (const [sub, scope] of [['core/src', 'core'], ['knowledge/src', 'knowledge'], ['workers/src', 'core']] as const) {
        const dir = join(repoRoot, 'packages', sub);
        if (!existsSync(dir)) continue;
        for (const p of walkExt(dir, '.ts')) {
            if (p.endsWith('.test.ts') || p.endsWith('.d.ts')) continue;
            const rel = relative(repoRoot, p).replace(/\\/g, '/');
            const text = textCache?.get(rel) ?? readFileSync(p, 'utf8');
            textCache?.set(rel, text);
            issues.push(...findScriptParityIssues(rel, text, baseline, scope));
        }
    }
    const dashDir = join(repoRoot, 'packages', 'dashboard');
    if (existsSync(dashDir)) {
        for (const f of readdirSync(dashDir).sort()) {
            if (!/^gen-.*\.ts$/.test(f) || f.endsWith('.test.ts')) continue;
            const rel = `packages/dashboard/${f}`;
            const text = textCache?.get(rel) ?? readFileSync(join(dashDir, f), 'utf8');
            textCache?.set(rel, text);
            issues.push(...findScriptParityIssues(rel, text, baseline, 'client-assets'));
        }
    }
    return issues;
}

/** Audits packages/planner/ and packages/practice/src/ (.ts and .json) against Rev 289 parity. */
export function checkPlannerRouterPracticeParity(repoRoot: string, baseline: Rev289Baseline, textCache?: Map<string, string>): ParityIssue[] {
    const issues: ParityIssue[] = [];
    const targets: { dir: string; scope: 'planner' | 'router' | 'practice' }[] = [
        { dir: join(repoRoot, 'packages', 'planner'), scope: 'planner' },
        { dir: join(repoRoot, 'packages', 'router'), scope: 'router' },
        { dir: join(repoRoot, 'packages', 'practice', 'src'), scope: 'practice' },
    ];
    for (const { dir, scope } of targets) {
        if (!existsSync(dir)) continue;
        const tsFiles: string[] = [];
        const jsonFiles: string[] = [];
        walkExts(dir, tsFiles, jsonFiles);
        for (const p of tsFiles) {
            if (p.endsWith('.test.ts')) continue;
            const rel = relative(repoRoot, p).replace(/\\/g, '/');
            const text = textCache?.get(rel) ?? readFileSync(p, 'utf8');
            textCache?.set(rel, text);
            issues.push(...findScriptParityIssues(rel, text, baseline, scope));
        }
        for (const p of jsonFiles) {
            const rel = relative(repoRoot, p).replace(/\\/g, '/');
            let data: unknown;
            try { data = JSON.parse(readFileSync(p, 'utf8')); } catch { continue; }
            const scanJson = (v: unknown, jsonPath: string) => {
                if (Array.isArray(v)) {
                    v.forEach((x, idx) => {
                        if (typeof x === 'number' && /(?:^|\.)items$/i.test(jsonPath) && !baseline.objById.has(x)) {
                            issues.push({ scope, file: `${rel}:${jsonPath}[${idx}]`, detail: `non-rev-289 item ID ${x}` });
                        } else {
                            scanJson(x, `${jsonPath}[${idx}]`);
                        }
                    });
                    return;
                }
                if (v && typeof v === 'object') {
                    const o = v as Record<string, unknown>;
                    if (typeof o.skill === 'string' && !baseline.skills.has(o.skill.toLowerCase())) {
                        issues.push({ scope, file: `${rel}:${jsonPath}.skill`, detail: `non-rev-289 skill "${o.skill}"` });
                    }
                    if (o.skills && typeof o.skills === 'object' && !Array.isArray(o.skills)) {
                        for (const sk of Object.keys(o.skills)) {
                            if (!baseline.skills.has(sk.toLowerCase())) {
                                issues.push({ scope, file: `${rel}:${jsonPath}.skills`, detail: `non-rev-289 skill "${sk}"` });
                            }
                        }
                    }
                    for (const key of ['itemId', 'objId'] as const) {
                        if (typeof o[key] === 'number' && !baseline.objById.has(o[key] as number)) {
                            issues.push({ scope, file: `${rel}:${jsonPath}.${key}`, detail: `non-rev-289 item ID ${o[key]}` });
                        }
                    }
                    if (typeof o.npcId === 'number' && !baseline.npcById.has(o.npcId)) {
                        issues.push({ scope, file: `${rel}:${jsonPath}.npcId`, detail: `non-rev-289 npc ID ${o.npcId}` });
                    }
                    if (typeof o.locId === 'number' && !baseline.locById.has(o.locId)) {
                        issues.push({ scope, file: `${rel}:${jsonPath}.locId`, detail: `non-rev-289 loc ID ${o.locId}` });
                    }
                    for (const [k, val] of Object.entries(o)) scanJson(val, jsonPath ? `${jsonPath}.${k}` : k);
                } else if (typeof v === 'string' && BANNED_ITEM_PHRASES_COMBINED_RE.test(v)) {
                    for (const { phrase, re } of BANNED_ITEM_PHRASE_MATCHERS) {
                        if (baseline.objNames.has(phrase)) continue;
                        if (re.test(v)) {
                            issues.push({ scope, file: `${rel}:${jsonPath}`, detail: `post-rev-289 item phrase "${phrase}"` });
                        }
                    }
                }
            };
            scanJson(data, '');
        }
    }
    return issues;
}

/** Runs all Rev 289 parity checks across knowledge/, client-assets/, packages/{core,knowledge,dashboard,planner,router,practice}/, and scripts/. */
export function checkAllRev289Parity(
    repoRoot = resolve(import.meta.dir, '..'),
    opts: { includeCrossWorker?: boolean; crossWorkerFiles?: ReadonlySet<string> } = {},
): ParityIssue[] {
    const baseline = loadRev289Baseline(repoRoot);
    return [
        ...checkKnowledgeParity(repoRoot, baseline),
        ...checkDashboardAssetsParity(repoRoot, baseline),
        ...checkCoreAndKnowledgeCodeParity(repoRoot, baseline),
        ...checkPlannerRouterPracticeParity(repoRoot, baseline),
        ...checkScriptsParity(repoRoot, baseline, opts),
    ];
}

/** Runs Rev 289 parity and computes strict/default pass status across owned errors and cross-worker warnings. */
export function runRev289Parity(opts: {
    repoRoot?: string;
    strict?: boolean;
    crossWorkerFiles?: ReadonlySet<string>;
    textCache?: Map<string, string>;
    baseline?: Rev289Baseline;
} = {}): {
    baseline: Rev289Baseline;
    ownedIssues: ParityIssue[];
    crossIssues: ParityIssue[];
    passed: boolean;
} {
    const repoRoot = opts.repoRoot ?? resolve(import.meta.dir, '..');
    const baseline = opts.baseline ?? loadRev289Baseline(repoRoot);
    const textCache = opts.textCache;
    const scriptIssues = checkScriptsParity(repoRoot, baseline, {
        includeCrossWorker: true,
        crossWorkerFiles: opts.crossWorkerFiles,
        textCache,
    });
    const ownedScriptIssues: ParityIssue[] = [];
    const crossIssues: ParityIssue[] = [];
    for (const issue of scriptIssues) {
        if (issue.scope === 'cross-worker') crossIssues.push(issue);
        else ownedScriptIssues.push(issue);
    }
    const ownedIssues = [
        ...checkKnowledgeParity(repoRoot, baseline),
        ...checkDashboardAssetsParity(repoRoot, baseline),
        ...checkCoreAndKnowledgeCodeParity(repoRoot, baseline, textCache),
        ...checkPlannerRouterPracticeParity(repoRoot, baseline, textCache),
        ...ownedScriptIssues,
    ];
    const passed = ownedIssues.length === 0 && (!opts.strict || crossIssues.length === 0);
    return { baseline, ownedIssues, crossIssues, passed };
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/check-rev289-parity.ts [--strict]');
        process.exit(0);
    }
    const strict = process.argv.includes('--strict');
    const repoRoot = resolve(import.meta.dir, '..');
    const textCache = new Map<string, string>();
    // Pre-read source files in parallel so parity checks and scanNames share one fast async I/O pass.
    const preloadPaths: string[] = [];
    const skipNames = new Set(['node_modules', 'vendor', '.practice', 'generated-assets']);
    const collectTs = (dir: string) => {
        if (!existsSync(dir)) return;
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (skipNames.has(e.name)) continue;
            const p = join(dir, e.name);
            if (e.isDirectory()) collectTs(p);
            else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.endsWith('.d.ts')) preloadPaths.push(p);
        }
    };
    collectTs(join(repoRoot, 'scripts'));
    collectTs(join(repoRoot, 'packages'));
    collectTs(join(repoRoot, 'tools'));
    // Walk content configs once and read all content + source files in a single parallel batch.
    const content = join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content');
    const configFiles: { '.obj': string[]; '.npc': string[]; '.loc': string[] } = { '.obj': [], '.npc': [], '.loc': [] };
    const cmpEnt = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const collectCfg = (dir: string) => {
        if (!existsSync(dir)) return;
        for (const e of readdirSync(dir, { withFileTypes: true }).sort(cmpEnt)) {
            const p = join(dir, e.name);
            if (e.isDirectory()) { collectCfg(p); continue; }
            if (e.name.endsWith('.obj')) configFiles['.obj'].push(p);
            else if (e.name.endsWith('.npc')) configFiles['.npc'].push(p);
            else if (e.name.endsWith('.loc')) configFiles['.loc'].push(p);
        }
    };
    collectCfg(join(content, 'scripts'));
    const extraPaths = [
        join(content, 'pack', 'obj.pack'),
        join(content, 'pack', 'npc.pack'),
        join(content, 'pack', 'loc.pack'),
        join(repoRoot, 'vendor', 'rs-sdk', 'server', 'engine', 'src', 'engine', 'entity', 'PlayerStat.ts'),
        join(content, 'scripts', 'skill_prayer', 'configs', 'prayers.dbrow'),
        join(content, 'scripts', 'skill_magic', 'interfaces', 'magic.if'),
        join(content, 'scripts', 'general', 'configs', 'quest.enum'),
        join(content, 'scripts', 'player', 'interfaces', 'questlist.if'),
        join(repoRoot, 'packages', 'dashboard', 'client-assets', 'quest-rewards.json'),
    ];
    const allContentPaths = [...configFiles['.obj'], ...configFiles['.npc'], ...configFiles['.loc'], ...extraPaths];
    const [preTexts, contentTexts, { loadNameSets, scanNames }] = await Promise.all([
        Promise.all(preloadPaths.map(p => Bun.file(p).text())),
        Promise.all(allContentPaths.map(p => Bun.file(p).text())),
        import('./check-rev289-names'),
    ]);
    for (let i = 0; i < preloadPaths.length; i++) {
        textCache.set(relative(repoRoot, preloadPaths[i]!).replace(/\\/g, '/'), preTexts[i]!);
    }
    const contentCache = new Map<string, string>();
    for (let i = 0; i < allContentPaths.length; i++) contentCache.set(allContentPaths[i]!, contentTexts[i]!);
    const readContent = (abs: string) => contentCache.get(abs) ?? readFileSync(abs, 'utf8');
    const preBaseline = loadRev289Baseline(repoRoot, { readFile: readContent, objFiles: configFiles['.obj'], npcFiles: configFiles['.npc'] });
    const { baseline, ownedIssues, crossIssues, passed } = runRev289Parity({ repoRoot, strict, textCache, baseline: preBaseline });

    console.log(`rev289-parity baseline: obj=${baseline.objById.size} (max ${baseline.maxObjId}), npc=${baseline.npcById.size} (max ${baseline.maxNpcId}), loc=${baseline.locById.size} (max ${baseline.maxLocId}), skills=${baseline.skills.size}, prayers=${baseline.prayers.size}, spells=${baseline.spells.size}`);
    for (const issue of ownedIssues) console.error(`[FAIL:${issue.scope}] ${issue.file}: ${issue.detail}`);
    for (const issue of crossIssues) console.warn(`[CROSS-WORKER] ${issue.file}: ${issue.detail}`);
    console.log(`rev289-parity: ${ownedIssues.length} owned error(s), ${crossIssues.length} cross-worker warning(s)${strict ? ' [strict]' : ''}`);
    // The name sweep (tools/check-rev289-names.ts) holds every game-call name against the content's names.
    const sets = loadNameSets(repoRoot, baseline, { readFile: readContent, configFiles });
    const names = scanNames({ baseline, sets, textCache });
    for (const f of names.faults) console.error(`[FAIL:names] ${f.file}: ${f.kind} "${f.text}" in ${f.use}: ${f.detail}`);
    console.log(`rev289-names: ${names.namesChecked} names checked, ${names.idsChecked} ids checked, ${names.faults.length} fault(s)`);
    if (!passed || names.faults.length) process.exit(1);
}
