import { expect, test } from 'bun:test';
import { wireSite } from './bronze-wire';

test('Sea Slug handoff and bank resume use the same local wire loop', () => {
    const site = wireSite({worldX:2716, worldZ:3302, level:0});
    expect(site.bank).toEqual({x:2612, z:3093, level:0});
    expect(site.stand).toEqual({x:2613, z:3082, level:0});
    expect(wireSite({worldX:site.bank.x, worldZ:site.bank.z, level:0})).toEqual(site);
    expect(wireSite({worldX:3185, worldZ:3436, level:0}).town).toBe('Varrock');
});
