import { expect, test } from 'bun:test';
import { buildSkillerAndWorkerCases } from './skiller-bench-cases';

test('the Dragon Slayer mine checkpoint requires the intended recovery and saved products', () => {
    for (const [key, marker] of [['spare', 'spare-log'], ['bank', 'banked-gems']]) {
        const c = buildSkillerAndWorkerCases().find(c => c.key === 'extra:steel-nails-full-' + key)!;
        expect(c.presetConfig!.inventory!).toHaveLength(28);
        const proof = 'LOGOUT logged-out\nRESULT ok steel-nails-full nails=12 axe=1 gems=2 hp=99 ticks=213';
        expect(c.pass(proof)).toBe(false);
        expect(c.pass('STEEL_NAILS_SPACE ' + marker + '\n' + proof)).toBe(true);
        expect(c.pass('STEEL_NAILS_SPACE ' + marker + '\n' + proof.replace('gems=2','gems=1'))).toBe(false);
    }
});

test('the full Morytania load requires saved bars, leftover iron and coal, both gems and logout', () => {
    const c = buildSkillerAndWorkerCases().find(c => c.key === 'extra:morytania-steel-full')!;
    const items = c.presetConfig!.inventory!;
    expect(items).toHaveLength(28);
    expect(items.filter(i => i.id === 453)).toHaveLength(15);
    const message = 'LOGOUT logged-out\nRESULT ok morytania-steel bars=7 iron=1 coal=1 gems=2 hp=99 ticks=98';
    expect(c.pass(message)).toBe(true);
    for (const token of ['logged-out', 'bars=7', 'iron=1', 'coal=1', 'gems=2', 'hp=99', 'ticks=98']) {
        expect(c.pass(message.replace(token, token.replace(/\d+|logged-out/, '0')))).toBe(false);
    }
});
