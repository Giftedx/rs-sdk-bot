// Playable rev-289 banks extracted from knowledge/ubermouse/world.json (excluding Tutorial Island).

export interface BankRecord {
    site: string;
    name: string;
    x: number;
    z: number;
    level: number;
    requires: string[][];
}

interface WorldSiteLike {
    id: string;
    kind: string;
    centre: { x: number; z: number; level: number };
    stand?: { x: number; z: number; level: number };
    reach?: string[][];
}

function bankDisplayName(siteId: string): string {
    const slug = siteId.replace(/^bank:/, '').replace(/:\d+$/, '');
    return slug
        .split('-')
        .map(w => (w ? w[0]!.toUpperCase() + w.slice(1) : ''))
        .join(' ');
}

export function buildBanks(sites: readonly WorldSiteLike[]): BankRecord[] {
    const out: BankRecord[] = [];
    for (const s of sites) {
        if (s.kind !== 'bank' || s.id === 'bank:tutorial-island-bank:0') continue;
        const tile = s.stand ?? s.centre;
        out.push({
            site: s.id,
            name: bankDisplayName(s.id),
            x: tile.x,
            z: tile.z,
            level: tile.level,
            requires: (s.reach ?? [[]]).map(r => [...r]),
        });
    }
    return out.sort((a, b) => a.site.localeCompare(b.site));
}
