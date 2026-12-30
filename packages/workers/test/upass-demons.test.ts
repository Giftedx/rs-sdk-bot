import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-upass.ts'), 'utf8').replace(/\r\n/g, '\n');

test('an amulet that lies on the floor is taken without a second kill of its demon', () => {
    // Both demons hunt within 3 tiles. The one that attacks first dies in the kill of the other, and drops his amulet too.
    const kill = src.slice(src.indexOf('const kill = async'));
    expect(kill.indexOf('if (drop !== undefined && onFloor(drop)) return pickup(label, drop);')).toBeGreaterThan(0);
    expect(kill.indexOf('onFloor(drop)) return pickup')).toBeLessThan(kill.indexOf('q.npc(re)'));
    expect(src).toContain('if (!onFloor(ITEM.amuletH)) await q.walk(\'to holthion\'');
});
