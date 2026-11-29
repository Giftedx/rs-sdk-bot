// Memoized reader over knowledge/doors.json (isolated so closure tracking excludes unrelated catalogs).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DoorKind, DoorNeed, OpenDoorVariant } from './doors';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

export interface CatalogDoor {
    id: number;
    loc: string;
    x: number;
    z: number;
    level: number;
    angle?: number;
    shape?: number;
    open?: OpenDoorVariant;
    kind: DoorKind;
    need?: DoorNeed;
    trigger: string;
    src: string;
}

let cachedDoors: readonly CatalogDoor[] | undefined;

export function clearDoorsCatalogCache(): void {
    cachedDoors = undefined;
}

export function loadDoors(): readonly CatalogDoor[] {
    return cachedDoors ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'doors.json'), 'utf8')) as CatalogDoor[];
}
