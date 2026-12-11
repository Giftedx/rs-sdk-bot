import { expect, test } from 'bun:test';
import { presetFor } from '../src/quest/sweep-plan';
import { needs, withOwnedCrestMoulds } from '../src/quest/sweep-needs';

test('Family Crest stages no moulds: the quest buys them from Dommik on its own Al Kharid visit', () => {
    const preset = presetFor('crest');
    expect((preset.inventory ?? []).some(i => i.id === 1592)).toBe(true);
    const crest = new Map([...needs(preset, false, 'crest'), ...needs(preset, true, 'crest')]);
    expect(crest.has(1592)).toBe(false);
    expect(crest.has(1597)).toBe(false);
    // The rest of the jewellery kit is still staged.
    expect(crest.get(2365)).toBeGreaterThan(0);
    expect(crest.get(1603)).toBeGreaterThan(0);
});

test('Family Crest stages the moulds the account owns and leaves the others to Dommik', () => {
    const base = new Map([[2365, 1]]);
    const staged = withOwnedCrestMoulds(base, [{ id: 1592, count: 1 }, { id: 1597, count: 0 }]);
    expect(staged.get(1592)).toBe(1);
    expect(staged.has(1597)).toBe(false);
    expect(staged.get(2365)).toBe(1);
    expect(base.has(1592)).toBe(false);
});
