// The own player's hitsplats and their types. A combat event of the bot (StateCollector damage_taken) has no hit type,
// but the client keeps one per splat slot (ClientEntity damageTypes), and poison damage has type hitmark_poison (2,
// hitmark.constant; poison.rs2 poison_damage). The client shows a splat for 70 cycles (ClientEntity.ts: damageCycles =
// loopCycle + 70), about 2.3 ticks, so the end cycle of a splat names it until its slot takes the next splat.
export const POISON_HITMARK = 2;

export interface OwnSplat { type: number; end: number }

type SplatClient = { localPlayer?: { damageTypes?: ArrayLike<number>; damageCycles?: ArrayLike<number> }; getClientCycle?: () => number };

// The splats on screen now, or null when the client gives no splat data.
export function ownSplats(client: unknown): OwnSplat[] | null {
    const c = client as SplatClient | undefined;
    const p = c?.localPlayer;
    if (!p?.damageTypes || !p.damageCycles || typeof c?.getClientCycle !== 'function') return null;
    const cycle = c.getClientCycle();
    const out: OwnSplat[] = [];
    for (let i = 0; i < 4; i++) {
        const end = p.damageCycles[i] ?? 0;
        if (end > cycle) out.push({ type: p.damageTypes[i] ?? 0, end });
    }
    return out;
}

// The end cycle of the newest poison splat on screen, or 0.
export function poisonSplat(client: unknown): number {
    let end = 0;
    for (const s of ownSplats(client) ?? []) if (s.type === POISON_HITMARK) end = Math.max(end, s.end);
    return end;
}

const EMPTY_SPLATS: OwnSplat[] = Object.freeze([]) as unknown as OwnSplat[];
const EMPTY_FRESH: { splats: OwnSplat[]; poisonOnly: boolean } = Object.freeze({ splats: EMPTY_SPLATS, poisonOnly: false });

// Splats that a reader has not seen yet. `fresh` gives the splats with an end cycle after the last read and whether all
// of them are poison splats, so that a damage event of the same tick is poison damage and no attacker's hit.
export function splatReader() {
    let seen = 0;
    return {
        fresh(client: unknown): { splats: OwnSplat[]; poisonOnly: boolean } | null {
            const c = client as SplatClient | undefined;
            const p = c?.localPlayer;
            const types = p?.damageTypes, cycles = p?.damageCycles;
            if (!types || !cycles || typeof c?.getClientCycle !== 'function') return null;
            const cycle = c.getClientCycle();
            const floor = cycle > seen ? cycle : seen;
            let splats: OwnSplat[] | null = null;
            let poisonOnly = true;
            for (let i = 0; i < 4; i++) {
                const end = cycles[i] ?? 0;
                if (end <= floor) continue;
                const type = types[i] ?? 0;
                if (splats === null) splats = [];
                splats.push({ type, end });
                if (type !== POISON_HITMARK) poisonOnly = false;
                if (end > seen) seen = end;
            }
            return splats === null ? EMPTY_FRESH : { splats, poisonOnly };
        },
    };
}
