import { BOARD_SKILLS } from '../../core/src/specialist-boards';
import { levelForXp } from '../../planner/src/curve';
import { SKILLS, type SaveSummary } from './save-library';

export type Where = 'inventory' | 'bank' | 'worn' | 'any';

export interface ExpectSpec {
    skills?: Record<string, number>;
    items?: Record<string, { min?: number; max?: number; in?: Where }>;
    position?: { x: number; z: number; level: number; radius: number };
}

export function itemCount(s: SaveSummary, id: string, where: Where = 'any'): number {
    const from = where === 'any' ? [s.inventory, s.bank, s.worn] : [s[where]];
    return from.reduce((n, c) => n + (c[id] ?? 0), 0);
}

export function checkExpect(s: SaveSummary, expect: ExpectSpec): Record<string, boolean> {
    const unknown = Object.keys(expect).filter(k => !['skills', 'items', 'position'].includes(k));
    if (unknown.length) throw new Error(`unknown expectation keys: ${unknown.join(', ')}`);
    const out: Record<string, boolean> = {};
    for (const [skill, min] of Object.entries(expect.skills ?? {})) {
        // Overall is the board of all skills.
        if (skill !== 'Overall' && !SKILLS.includes(skill as never)) throw new Error(`unknown skill ${skill}`);
        out[`skill.${skill}>=${min}`] = (skill === 'Overall' ? BOARD_SKILLS : [skill])
            .every(name => Math.max(s.skills[name]?.level ?? 1, levelForXp(s.skills[name]?.xp ?? 0)) >= min);
    }
    for (const [id, e] of Object.entries(expect.items ?? {})) {
        if (e.in !== undefined && e.in !== 'inventory' && e.in !== 'bank' && e.in !== 'worn' && e.in !== 'any') {
            throw new Error(`unknown item expectation location ${String(e.in)} for ${id}`);
        }
        if (e.min !== undefined && (!Number.isSafeInteger(e.min) || e.min < 0)) throw new Error(`invalid min expectation for ${id}`);
        if (e.max !== undefined && (!Number.isSafeInteger(e.max) || e.max < 0)) throw new Error(`invalid max expectation for ${id}`);
        if (e.min !== undefined && e.max !== undefined && e.min > e.max) throw new Error(`min > max expectation for ${id}`);
        const n = itemCount(s, id, e.in);
        out[`item.${id}.${e.in ?? 'any'}`] = (e.min === undefined || n >= e.min) && (e.max === undefined || n <= e.max);
    }
    const p = expect.position;
    if (p) out.position = s.position.level === p.level && Math.max(Math.abs(s.position.x - p.x), Math.abs(s.position.z - p.z)) <= p.radius;
    return out;
}
