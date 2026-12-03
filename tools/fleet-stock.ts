// Fleet stock report: what each account holds in its bank, pack and worn slots, from the live status rows.
// Usage: bun tools/fleet-stock.ts [--root <checkout>] [--out <file.md>] [--json <file.json>] [--max-age-h <hours>] [--accounts A,B]
// A status row keeps the bank as last observed (`bank`, `bankAt`). Run `logistics:bank-all` first so that the pack
// and worn slots are empty and the bank holds everything. Prices: `.practice/market-all.json` (price, else bid, else
// the item's base value); a missing price counts as 0.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { statusReadDirs } from '../packages/core/src/practice-paths';

type Row = { id: number; baseId?: number; name?: string; count: number };
type Status = { name: string; bank?: Row[] | null; bankAt?: number; inventory?: Row[]; equipment?: Row[]; at?: number; pos?: { x: number; z: number; level: number } };
export type Holding = { account: string; bankAt: number | null; bank: Row[]; pack: Row[]; worn: Row[]; pos?: Status['pos'] };
export type ItemTotal = { id: number; name: string; bank: number; pack: number; worn: number; holders: number; price: number; value: number };

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : undefined; };
// --root reads another checkout's .practice (a worktree has none of the live rows).
const root = arg('root') ?? join(import.meta.dir, '..');

export function readHoldings(dirs: readonly string[]): Holding[] {
    const seen = new Map<string, Holding & { at: number }>();
    for (const dir of dirs) {
        if (!existsSync(dir)) continue;
        for (const file of readdirSync(dir)) {
            if (!file.endsWith('.json')) continue;
            let s: Status;
            try { s = JSON.parse(readFileSync(join(dir, file), 'utf8')); } catch { continue; }
            if (!s?.name) continue;
            const key = s.name.toLowerCase(), at = s.at ?? 0, old = seen.get(key);
            if (old && old.at >= at) continue;
            seen.set(key, { account: s.name, at, bankAt: Number.isFinite(s.bankAt) ? s.bankAt! : null, bank: Array.isArray(s.bank) ? s.bank : [], pack: s.inventory ?? [], worn: s.equipment ?? [], pos: s.pos });
        }
    }
    return [...seen.values()].map(({ at: _at, ...h }) => h).sort((a, b) => a.account.localeCompare(b.account));
}

// Noted items count as their base item.
const base = (r: Row) => r.baseId ?? r.id;

export function totalItems(holdings: readonly Holding[], prices: Record<string, { name?: string; price?: number | null; bid?: number | null; base?: number | null }>): ItemTotal[] {
    const by = new Map<number, ItemTotal & { who: Set<string> }>();
    const add = (h: Holding, r: Row, where: 'bank' | 'pack' | 'worn') => {
        const id = base(r);
        const t = by.get(id) ?? { id, name: r.name ?? prices[id]?.name ?? String(id), bank: 0, pack: 0, worn: 0, holders: 0, price: 0, value: 0, who: new Set<string>() };
        t[where] += r.count;
        t.who.add(h.account);
        by.set(id, t);
    };
    for (const h of holdings) {
        for (const r of h.bank) add(h, r, 'bank');
        for (const r of h.pack) add(h, r, 'pack');
        for (const r of h.worn) add(h, r, 'worn');
    }
    return [...by.values()].map(({ who, ...t }) => {
        const p = prices[t.id], price = t.id === 995 ? 1 : (p?.price ?? p?.bid ?? p?.base ?? 0);
        const count = t.bank + t.pack + t.worn;
        return { ...t, holders: who.size, price, value: price * count };
    }).sort((a, b) => b.value - a.value || (b.bank + b.pack + b.worn) - (a.bank + a.pack + a.worn));
}

const gp = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n));

if (import.meta.main) {
    const now = Date.now(), maxAgeH = Number(arg('max-age-h') ?? 24);
    const only = arg('accounts')?.split(',').map(a => a.toLowerCase());
    const market = existsSync(join(root, '.practice/market-all.json')) ? JSON.parse(readFileSync(join(root, '.practice/market-all.json'), 'utf8')).items ?? {} : {};
    let holdings = readHoldings(statusReadDirs(root));
    if (only) holdings = holdings.filter(h => only.includes(h.account.toLowerCase()));
    const items = totalItems(holdings, market);
    const valueOf = (rows: Row[]) => rows.reduce((n, r) => n + r.count * (base(r) === 995 ? 1 : (market[base(r)]?.price ?? market[base(r)]?.bid ?? market[base(r)]?.base ?? 0)), 0);
    const lines: string[] = [];
    const fresh = holdings.filter(h => h.bankAt && now - h.bankAt <= maxAgeH * 3_600_000);
    const carrying = holdings.filter(h => h.pack.length || h.worn.length);
    const total = items.reduce((n, t) => n + t.value, 0), coins = items.find(t => t.id === 995);
    lines.push('# Fleet stock', '');
    lines.push(`- Accounts: ${holdings.length}. Bank read in the last ${maxAgeH} h: ${fresh.length}. No bank read: ${holdings.filter(h => !h.bankAt).length}.`);
    lines.push(`- Accounts still carrying or wearing items: ${carrying.length}.`);
    lines.push(`- Distinct items: ${items.length}. Coins: ${gp((coins?.bank ?? 0) + (coins?.pack ?? 0))}. Priced total: ${gp(total)} gp.`, '');
    lines.push('## Items by value', '', '| Item | Id | Bank | Pack | Worn | Holders | Price | Value |', '|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const t of items) lines.push(`| ${t.name} | ${t.id} | ${t.bank} | ${t.pack} | ${t.worn} | ${t.holders} | ${gp(t.price)} | ${gp(t.value)} |`);
    lines.push('', '## Accounts', '', '| Account | Bank read (h ago) | Bank ids | Pack ids | Worn ids | Value | Position |', '|---|---:|---:|---:|---:|---:|---|');
    for (const h of holdings) {
        const age = h.bankAt ? ((now - h.bankAt) / 3_600_000).toFixed(1) : 'never';
        lines.push(`| ${h.account} | ${age} | ${h.bank.length} | ${h.pack.length} | ${h.worn.length} | ${gp(valueOf([...h.bank, ...h.pack, ...h.worn]))} | ${h.pos ? `${h.pos.x},${h.pos.z},${h.pos.level}` : '?'} |`);
    }
    const md = lines.join('\n') + '\n';
    const out = arg('out');
    if (out) writeFileSync(out, md); else process.stdout.write(md);
    const json = arg('json');
    if (json) writeFileSync(json, JSON.stringify({ at: now, holdings, items }, null, 1));
    if (out) console.log(`fleet-stock: ${holdings.length} accounts, ${items.length} items, ${gp(total)} gp -> ${out}`);
}
