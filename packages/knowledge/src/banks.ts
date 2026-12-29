// Playable rev-289 banks extracted from knowledge/ubermouse/world.json (excluding Tutorial Island).

export interface BankRecord {
    site: string;
    name: string;
    x: number;
    z: number;
    level: number;
    requires: string[][];
}

type Tile = { x: number; z: number; level: number };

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

// world.json describes the map of January 2005. The three squares of Zanaris moved 12 squares west and 80 south since,
// tile by tile (server/content/scripts/login_logout/world_edition.rs2), and no other bank moved.
const inOldZanaris = (t: Tile): boolean =>
    (t.x >= 49 * 64 && t.x < 51 * 64 && t.z >= 149 * 64 && t.z < 150 * 64) || (t.x >= 49 * 64 && t.x < 50 * 64 && t.z >= 148 * 64 && t.z < 149 * 64);
export const currentMapTile = (t: Tile): Tile => inOldZanaris(t) ? { ...t, x: t.x - 768, z: t.z - 5120 } : t;

export function buildBanks(sites: readonly WorldSiteLike[]): BankRecord[] {
    const out: BankRecord[] = [];
    for (const s of sites) {
        if (s.kind !== 'bank' || s.id === 'bank:tutorial-island-bank:0') continue;
        const tile = currentMapTile(s.stand ?? s.centre);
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
