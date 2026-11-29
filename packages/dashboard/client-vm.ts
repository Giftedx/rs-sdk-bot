// Pure client view-model and formatting helpers shared across the dashboard UI and compiled into map-shell.js.
export const E_MAP: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

export function escapeHtml(s: unknown): string {
    return String(s ?? '')
        .replaceAll('⟦MAIN⟧', 'Main · reserved')
        .replace(/[&<>"']/g, c => E_MAP[c]!);
}

export function ago(ms: number | null | undefined): string {
    if (ms == null || ms < -1e4 || !Number.isFinite(ms)) return '–';
    const clamped = Math.max(0, ms);
    if (clamped < 60e3) return `${Math.floor(clamped / 1e3)}s`;
    if (clamped < 3600e3) return `${Math.floor(clamped / 6e4)}m`;
    if (clamped < 864e5) return `${Math.floor(clamped / 3600e3)}h`;
    return `${Math.floor(clamped / 864e5)}d`;
}

export function dur(ms: number | null | undefined): string {
    if (ms == null || ms < 0) return '–';
    if (ms < 60e3) return `${Math.floor(ms / 1e3)}s`;
    if (ms < 3600e3) return `${Math.floor(ms / 6e4)}m ${String(Math.floor((ms % 6e4) / 1e3)).padStart(2, '0')}s`;
    return `${Math.floor(ms / 3600e3)}h ${String(Math.floor((ms % 3600e3) / 6e4)).padStart(2, '0')}m`;
}

const NF = new Intl.NumberFormat('en-US');

export function nf(n: unknown): string {
    const v = Number(n || 0);
    return Number.isInteger(v) && v > -1000 && v < 1000 ? String(v) : NF.format(v);
}

export function gp(n: number | null | undefined): string {
    if (n == null) return '–';
    if (n >= 9.995e8) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e7) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 999_500) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e5) return Math.round(n / 1e3) + 'K';
    return nf(Math.round(n));
}

export function sgn(n: number | null | undefined): string {
    if (n == null) return '–';
    return (n > 0 ? '+' : n < 0 ? '−' : '') + nf(Math.abs(n));
}

export const TICK_MS = 400;

export function tickTime(t: number | null | undefined): string {
    return t == null ? '–' : dur(Math.abs(t) * TICK_MS);
}

export function ticksTxt(t: number | null | undefined): string {
    return t == null ? '–' : nf(Math.round(t));
}

export const boardKey = (name: unknown): string => String(name ?? '').split(' (')[0]!.trim().toLowerCase().replace(/\s+/g, '');

export function allocation(b: any): string {
    const job = b.planJob || b.job;
    if (['blocked', 'failed', 'died', 'active-stale'].includes(b.operation)) return 'repair';
    if (b.operation === 'observed' || b.operation === 'unobserved') return 'observed';
    if (b.reserved || b.operation === 'reserved' || job?.state === 'reserved') return 'reserved';
    if (/^waiting offline:/.test(job?.state || '')) return 'demand';
    if (job?.enabled === false) return 'held';
    if (/^ended: done/.test(job?.state || '')) return 'next';
    return 'unknown';
}

export const ALLOCATION: Record<string, string> = {
    observed: 'Observed',
    repair: 'Repair',
    demand: 'Demand wait',
    next: 'Next job',
    held: 'Held',
    reserved: 'Reserved',
    unknown: 'Unassigned',
};

export function workMetric(
    b: any,
    isObserved: (at: number, limitMs: number) => boolean,
    formatCompact: (n: number) => string,
    formatNum: (n: number) => string,
): { text: string; title: string } {
    if (!isObserved(b.at, 20_000)) return { text: '—', title: 'No recent work observation' };
    if (b.role === 'thieving') {
        if (!Array.isArray(b.inventory)) return { text: '?', title: 'Carried coin stock unobserved' };
        const coins = b.inventory.filter((i: any) => i?.id === 995);
        if (coins.some((i: any) => !Number.isSafeInteger(i.count) || i.count < 0)) return { text: '?', title: 'Invalid carried coin observation' };
        const total = coins.reduce((n: number, i: any) => n + i.count, 0);
        return { text: formatCompact(total) + ' gp', title: formatNum(total) + ' carried coins · stock, not earnings or net profit; bank receipts prove output' };
    }
    return { text: Number.isFinite(b.xpPerTick) ? formatCompact(b.xpPerTick) + '/t' : '?', title: 'Observed XP per tick · not net output' };
}

export function nextAction(b: any): string {
    const note = String((b.planJob || b.job)?.note || '');
    const next = note.match(/\bNext(?: qualification)?\s*:?\s+([^.!]+)(?:[.!]|$)/i);
    if (next) return next[1]!.trim();
    const before = note.match(/\bBefore (?:enabling|re-enable|activation)\b[^.!]*(?:[.!]|$)/i);
    return before ? before[0].replace(/[.!]$/, '').trim() : note ? 'Review assignment note; next action not explicit' : 'Not assigned';
}

export function latestGain(bots: any[], now: number): any | null {
    return bots.filter(b => !b.practice && !b.reserved && /^ok\b/.test(b.result || '') && Number.isFinite(b.at) && b.at > 0 && b.at <= now && now - b.at < 3_600_000)
        .filter(b => {
            const c = b.counters || {};
            return Number.isInteger(c.startLevel) && Number.isInteger(c.finalLevel) && c.startLevel >= 1 && c.finalLevel <= 99 && c.finalLevel > c.startLevel && Number.isFinite(c.selectedXp) && c.selectedXp > 0 && /trainSkill=(Attack|Strength|Defence)(?: |$)/.test(b.result);
        })
        .sort((a, b) => b.at - a.at)[0] || null;
}

export const WILD_OVERLAY = {
    bounds: { xMin: 2944, xMax: 3392, zMin: 3520, zMax: 3968 },
    bands: [
        { id: 'tele', label: 'Lvl 1–20 (Tele)', zMin: 3520, zMax: 3680, colour: '#86c862', fill: 'rgba(134,200,98,0.09)' },
        { id: 'glory', label: 'Lvl 21–30 (Glory)', zMin: 3680, zMax: 3760, colour: '#e8a844', fill: 'rgba(232,168,68,0.12)' },
        { id: 'deep', label: 'Lvl 31+ (Deep Wild)', zMin: 3760, zMax: 3968, colour: '#e05347', fill: 'rgba(224,83,71,0.14)' },
    ],
    hotspots: [
        { id: 'edgeville-ditch', label: 'Wilderness Edge', x: 3094, z: 3520, level: 0, wild: 1, band: 'tele', note: 'Lvl 1 Wilderness edge' },
        { id: 'chaos-temple', label: 'Chaos Temple', x: 3236, z: 3610, level: 0, wild: 12, band: 'tele', note: 'Lvl 12 Chaos Temple altar' },
        { id: 'green-dragons', label: 'Green Dragons', x: 3092, z: 3810, level: 0, wild: 37, band: 'deep', note: 'Lvl 37 Green Dragons' },
        { id: 'lava-maze', label: 'Lava Maze', x: 3067, z: 3856, level: 0, wild: 43, band: 'deep', note: 'Lvl 43 Lava Maze & runite' },
        { id: 'rogues-castle', label: "Rogue's Castle", x: 3285, z: 3930, level: 0, wild: 52, band: 'deep', note: "Lvl 52 Rogue's Castle" },
        { id: 'mage-bank', label: 'Mage Bank / Arena', x: 3098, z: 3955, level: 0, wild: 55, band: 'deep', note: 'Lvl 55 Mage Arena & bank cellar' },
    ],
} as const;

export function resolveWildTarget(b: any): { x: number; z: number; level: number; label: string } | null {
    if (!b || typeof b !== 'object') return null;
    for (const c of [b.target, b.dest, b.destination, b.progressionContext?.target]) {
        if (!c || typeof c !== 'object') continue;
        const tx = Array.isArray(c) ? c[0] : c.x;
        const tz = Array.isArray(c) ? c[1] : c.z;
        const tl = Array.isArray(c) ? c[2] : c.level;
        if (Number.isFinite(tx) && Number.isFinite(tz)) {
            return {
                x: Math.trunc(tx),
                z: Math.trunc(tz),
                level: Number.isFinite(tl) ? Math.trunc(tl) : 0,
                label: typeof c.label === 'string' && c.label.trim() ? c.label.trim() : typeof b.targetLabel === 'string' && b.targetLabel.trim() ? b.targetLabel.trim() : 'Target',
            };
        }
    }
    const txt = [b.targetLabel, b.phase, b.goal].filter(x => typeof x === 'string').join(' ');
    for (const h of WILD_OVERLAY.hotspots) {
        if (new RegExp(h.label.replace(/['’/]/g, '.?').replace(/\s+/g, '\\s+'), 'i').test(txt)) {
            return { x: h.x, z: h.z, level: h.level, label: h.label };
        }
    }
    if (/\bmage\s*(?:bank|arena)\b/i.test(txt)) return { x: 3098, z: 3955, level: 0, label: 'Mage Bank / Arena' };
    if (/\brogue'?s?\s*castle\b/i.test(txt)) return { x: 3285, z: 3930, level: 0, label: "Rogue's Castle" };
    if (/\brunite\b/i.test(txt)) return { x: 3058, z: 3884, level: 0, label: 'Lava Maze runite' };
    if (/\bedgeville\b/i.test(txt)) return { x: 3094, z: 3494, level: 0, label: 'Edgeville' };
    return null;
}

export function handleMapShellKey(
    e: { key: string; target: any; preventDefault: () => void },
    ctx: { document: any; app: any; $: (sel: string) => any; focusMap: () => void },
): boolean {
    if (ctx.document.querySelector?.('dialog[open]') || e.target?.closest?.('.op-palette-overlay,.op-detail-overlay,.game-bank')) return false;
    if (e.key === 'Tab' && e.target === ctx.document.body) { e.preventDefault(); ctx.focusMap(); return true; }
    if (e.key === 'Escape' && ctx.app.classList.contains('focus-map')) { ctx.app.classList.remove('focus-map'); return true; }
    if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(e.target?.tagName || '')) {
        e.preventDefault();
        ctx.app.classList.remove('left-hidden');
        ctx.app.classList.add('mobile-fleet');
        ctx.$('#search')?.focus?.();
        return true;
    }
    return false;
}
