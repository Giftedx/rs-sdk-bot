// Reading an opponent in a player fight: armour weakness and next-style prediction.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, type Style } from './types';

type Defence = { stab: number; slash: number; crush: number; magic: number; ranged: number };
const KEYS = { stabdefence: 'stab', slashdefence: 'slash', crushdefence: 'crush', magicdefence: 'magic', rangedefence: 'ranged' } as const;
let byName: Map<string, Defence> | undefined;

// The defence bonuses of every wearable item from content obj configs.
function defences(root = join(REPO_ROOT, 'vendor/rs-sdk/server/content/scripts')): Map<string, Defence> {
    if (byName) return byName;
    byName = new Map();
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir)) {
            const path = join(dir, entry);
            if (statSync(path).isDirectory()) { walk(path); continue; }
            if (!entry.endsWith('.obj')) continue;
            let name = '';
            for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
                const head = /^\[(.+)\]$/.exec(line);
                if (head) { name = head[1]!; continue; }
                const param = /^param=(\w+),(-?\d+)$/.exec(line), key = param && KEYS[param[1] as keyof typeof KEYS];
                if (!name || !key) continue;
                if (!byName!.has(name)) byName!.set(name, { stab: 0, slash: 0, crush: 0, magic: 0, ranged: 0 });
                byName!.get(name)![key] = Number(param![2]);
            }
        }
    };
    walk(root);
    return byName;
}

/** Sums defence bonuses of worn items against melee stab, ranged, and magic. */
export function armourDefence(wornNames: readonly string[], table = defences()): Record<Style, number> {
    const sum = { melee: 0, ranged: 0, magic: 0 };
    for (const name of wornNames) { const d = table.get(name); if (d) { sum.melee += d.stab; sum.ranged += d.ranged; sum.magic += d.magic; } }
    return sum;
}

/** Orders combat styles from opponent weakest defence to strongest. */
export const weakestFirst = (defence: Record<Style, number>): Style[] =>
    (['magic', 'ranged', 'melee'] as Style[]).sort((a, b) => defence[a] - defence[b]);

/** Tracks style transitions to predict an opponent's next attack style. */
export class StylePredictor {
    private counts = new Map<Style, Map<Style, number>>();
    private last: Style | null = null;
    observe(style: Style): void {
        if (style === this.last) return;
        if (this.last) {
            const row = this.counts.get(this.last) ?? new Map<Style, number>();
            row.set(style, (row.get(style) ?? 0) + 1);
            this.counts.set(this.last, row);
        }
        this.last = style;
    }
    predict(): Style | null {
        const row = this.last && this.counts.get(this.last);
        if (!row) return null;
        const total = [...row.values()].reduce((a, b) => a + b, 0), [style, n] = [...row].sort((a, b) => b[1] - a[1])[0]!;
        return n >= 2 && n / total >= 0.6 ? style : null;
    }
    seen(): Set<Style> { return new Set([...(this.last ? [this.last] : []), ...this.counts.keys()]); }
}

/**
 * Chooses the style to pray against from several rules at once. After each attack of the opponent every rule is scored
 * on the style that came, so a rule that reads this opponent takes the weight, and against one that reads us back the
 * choice stays a mixed one. The pick is random by weight: a fixed pick is what such an opponent learns.
 */
export class GuardHedge {
    private weight = new Map<string, number>();
    pick(advice: Readonly<Record<string, Style>>, rand: () => number): Style {
        const rules = Object.entries(advice), total = rules.reduce((sum, [rule]) => sum + (this.weight.get(rule) ?? 1), 0);
        let left = rand() * total;
        for (const [rule, style] of rules) if ((left -= this.weight.get(rule) ?? 1) < 0) return style;
        return rules.at(-1)![1];
    }
    score(advice: Readonly<Record<string, Style>>, came: Style): void {
        const next = Object.entries(advice).map(([rule, style]) => [rule, (this.weight.get(rule) ?? 1) * (style === came ? 1 : 0.7)] as const);
        const mean = next.reduce((sum, [, w]) => sum + w, 0) / next.length;
        // A share of the mean keeps every rule alive for an opponent that changes its way during the fight.
        for (const [rule, w] of next) this.weight.set(rule, 0.95 * w / mean + 0.05);
    }
}

export type StyleArm = 'avoid' | 'into';

/** Tracks decayed guarded rates across `avoid` vs `into` attack selection policies. */
export class StyleArms {
    private stats: Record<StyleArm, { n: number; guarded: number }> = { avoid: { n: 1, guarded: 0.3 }, into: { n: 1, guarded: 0.5 } };
    record(arm: StyleArm, guarded: boolean): void {
        const s = this.stats[arm];
        s.n = s.n * 0.85 + 1;
        s.guarded = s.guarded * 0.85 + (guarded ? 1 : 0);
    }
    rate(arm: StyleArm): number { return this.stats[arm].guarded / this.stats[arm].n; }
    pick(rand: () => number): StyleArm {
        const best: StyleArm = this.rate('avoid') <= this.rate('into') ? 'avoid' : 'into';
        return rand() < 0.1 ? (best === 'avoid' ? 'into' : 'avoid') : best;
    }
}
