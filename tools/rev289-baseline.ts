// Authoritative Rev 289 (Lost City Jan 17, 2005) baseline parser shared by tools/check-rev289-*.ts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface Rev289Baseline {
    maxObjId: number;
    maxNpcId: number;
    maxLocId: number;
    objById: Map<number, string>;
    objIdsByDebug: Map<string, number>;
    objNames: Set<string>;
    objNameById: Map<number, string>;
    npcById: Map<number, string>;
    npcNames: Set<string>;
    locById: Map<number, string>;
    skills: Set<string>;
    prayers: Set<string>;
    spells: Set<string>;
    questNames: Set<string>;
    specwepDebugs: Set<string>;
}

const cmpName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function walkConfigs(dir: string, objFiles: string[], npcFiles: string[]): void {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(cmpName)) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walkConfigs(p, objFiles, npcFiles);
        else if (entry.name.endsWith('.obj')) objFiles.push(p);
        else if (entry.name.endsWith('.npc')) npcFiles.push(p);
    }
}

function parsePackText(text: string): { byId: Map<number, string>; byDebug: Map<string, number>; maxId: number } {
    const byId = new Map<number, string>();
    const byDebug = new Map<string, number>();
    let maxId = -1;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const idx = line.indexOf('=');
        if (idx <= 0) continue;
        const id = Number(line.slice(0, idx));
        const dbg = line.slice(idx + 1).trim();
        if (!Number.isSafeInteger(id) || id < 0 || !dbg) continue;
        byId.set(id, dbg);
        byDebug.set(dbg, id);
        if (id > maxId) maxId = id;
    }
    return { byId, byDebug, maxId };
}

export interface LoadBaselineOpts {
    readFile?: (absPath: string) => string;
    objFiles?: readonly string[];
    npcFiles?: readonly string[];
}

/** Loads authoritative Rev 289 baselines directly from vendor/rs-sdk/server/content and PlayerStat.ts. */
export function loadRev289Baseline(repoRoot = resolve(import.meta.dir, '..'), opts?: LoadBaselineOpts): Rev289Baseline {
    const read = opts?.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
    const content = join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content');
    const obj = parsePackText(read(join(content, 'pack', 'obj.pack')));
    const npc = parsePackText(read(join(content, 'pack', 'npc.pack')));
    const loc = parsePackText(read(join(content, 'pack', 'loc.pack')));

    let objFiles: readonly string[];
    let npcFiles: readonly string[];
    if (opts?.objFiles && opts?.npcFiles) {
        objFiles = opts.objFiles;
        npcFiles = opts.npcFiles;
    } else {
        const o: string[] = [];
        const n: string[] = [];
        walkConfigs(join(content, 'scripts'), o, n);
        objFiles = o;
        npcFiles = n;
    }

    const objNames = new Set<string>();
    const objNameById = new Map<number, string>();
    const specwepDebugs = new Set<string>();
    for (const f of objFiles) {
        let cur = '';
        for (const raw of read(f).split(/\r?\n/)) {
            const line = raw.trim();
            if (line.startsWith('[') && line.endsWith(']') && line.length > 2) { cur = line.slice(1, -1); continue; }
            if (!cur) continue;
            if (line.startsWith('name=')) {
                const name = line.slice(5).trim();
                objNames.add(name);
                const id = obj.byDebug.get(cur);
                if (id !== undefined) objNameById.set(id, name);
            } else if (line === 'param=specwep,^true') {
                specwepDebugs.add(cur);
            }
        }
    }
    for (const [id, dbg] of obj.byId) {
        if (!objNameById.has(id)) {
            objNameById.set(id, dbg);
            objNames.add(dbg);
        }
    }

    const npcNames = new Set<string>();
    for (const f of npcFiles) {
        for (const raw of read(f).split(/\r?\n/)) {
            const line = raw.trim();
            if (line.startsWith('name=')) npcNames.add(line.slice(5).trim().toLowerCase());
        }
    }
    for (const dbg of npc.byId.values()) npcNames.add(dbg.toLowerCase());

    const playerStatText = read(join(repoRoot, 'vendor', 'rs-sdk', 'server', 'engine', 'src', 'engine', 'entity', 'PlayerStat.ts'));
    const enumBlock = playerStatText.split('enum PlayerStat {')[1]?.split('}')[0] ?? '';
    const skills = new Set<string>();
    for (const m of enumBlock.matchAll(/\b([A-Z]+)\b/g)) {
        const s = m[1]!.toLowerCase();
        if (s && !s.startsWith('stat')) skills.add(s);
    }

    const prayersText = read(join(content, 'scripts', 'skill_prayer', 'configs', 'prayers.dbrow'));
    const prayers = new Set<string>();
    for (const m of prayersText.matchAll(/^data=name,(.+)$/gm)) prayers.add(m[1]!.trim().toLowerCase());

    // The normal spellbook and the Ancient Magicks.
    const magicIf = [['skill_magic', 'interfaces', 'magic.if'], ['interfaces', 'magic_zaros.if']].map(p => read(join(content, 'scripts', ...p))).join('\n');
    const spells = new Set<string>();
    for (const m of magicIf.matchAll(/^text=Level\s+\d+\s*:\s*(.+)$/gm)) spells.add(m[1]!.trim().toLowerCase());

    const questNames = new Set<string>();
    const questRewardsPath = join(repoRoot, 'packages', 'dashboard', 'client-assets', 'quest-rewards.json');
    if (existsSync(questRewardsPath)) {
        for (const q of Object.keys(JSON.parse(read(questRewardsPath)))) questNames.add(q.toLowerCase());
    }

    return {
        maxObjId: obj.maxId,
        maxNpcId: npc.maxId,
        maxLocId: loc.maxId,
        objById: obj.byId,
        objIdsByDebug: obj.byDebug,
        objNames,
        objNameById,
        npcById: npc.byId,
        npcNames,
        locById: loc.byId,
        skills,
        prayers,
        spells,
        questNames,
        specwepDebugs,
    };
}
