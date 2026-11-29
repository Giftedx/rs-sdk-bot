// Memoized reader over knowledge/skill-tools.json (isolated so closure tracking excludes unrelated catalogs).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

export interface SkillToolEntry {
    id: number;
    item?: string;
    rank?: number;
    wieldAttack?: number | null;
    paramLevelrequire?: number | null;
    woodcuttingLevel?: number | null;
    miningLevel?: number | null;
}

export interface SkillToolsCatalog {
    axes: SkillToolEntry[];
    pickaxes: SkillToolEntry[];
    records: unknown[];
}

let cachedSkillTools: SkillToolsCatalog | undefined;

export function clearSkillToolsCatalogCache(): void {
    cachedSkillTools = undefined;
}

export function loadSkillTools(): SkillToolsCatalog {
    return cachedSkillTools ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'skill-tools.json'), 'utf8')) as SkillToolsCatalog;
}
