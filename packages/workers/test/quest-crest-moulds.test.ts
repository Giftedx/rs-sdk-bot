import { expect, test } from 'bun:test';
import { presetFor } from '../src/quest/sweep-plan';
import { needs } from '../src/quest/sweep-needs';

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
