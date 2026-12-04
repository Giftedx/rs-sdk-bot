import { expect, test } from 'bun:test';
import { smithSiteFromEnv, validateSmithSite } from '../src/bank-artisan';

const DORIC = { name: 'doric', bank: { x: 3013, z: 3355 }, anvil: { id: 2782, x: 2950, z: 3452 }, stand: { x: 2950, z: 3453 } };

test('smith site: no SMITH_SITE_JSON keeps the Varrock West batch', () => {
    expect(smithSiteFromEnv({})).toBeUndefined();
    expect(smithSiteFromEnv({ SMITH_SITE_JSON: '' })).toBeUndefined();
});

test('smith site: Doric anvil from the Falador east bank parses to a copy', () => {
    const site = smithSiteFromEnv({ SMITH_SITE_JSON: JSON.stringify(DORIC) });
    expect(site).toEqual(DORIC);
    expect(site!.anvil).not.toBe(DORIC.anvil);
});

test('smith site: a stand away from the anvil, a far bank or a bad name refuses', () => {
    expect(() => validateSmithSite({ ...DORIC, stand: { x: 2950, z: 3455 } })).toThrow('invalid finite smith site');
    expect(() => validateSmithSite({ ...DORIC, bank: { x: 3185, z: 3436 }, stand: { x: 2950, z: 3253 }, anvil: { id: 2782, x: 2950, z: 3252 } })).toThrow('invalid finite smith site');
    expect(() => validateSmithSite({ ...DORIC, bank: { x: 2700, z: 3355 } })).toThrow('invalid finite smith site');
    expect(() => validateSmithSite({ ...DORIC, name: 'Doric Anvil' })).toThrow('invalid finite smith site');
    expect(() => validateSmithSite({ ...DORIC, anvil: { id: 1.5, x: 2950, z: 3452 } })).toThrow('invalid finite smith site');
    expect(() => smithSiteFromEnv({ SMITH_SITE_JSON: 'x'.repeat(1025) })).toThrow('smith site JSON too large');
});
