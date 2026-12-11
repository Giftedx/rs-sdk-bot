import { expect, test } from 'bun:test';
import { statRandomChance, tbwtRawKarambwanWant } from '../src/quest/tbwt-karambwan';

test('Tai Bwo Wannai Trio fishes one raw karambwan at Cooking 99 and up to 4 where the cook can burn', () => {
    expect(statRandomChance(99, 70, 255)).toBe(256);
    expect(statRandomChance(1, 70, 255)).toBe(71);
    expect(tbwtRawKarambwanWant(99)).toBe(1);
    expect(tbwtRawKarambwanWant(1)).toBe(4);
    expect(tbwtRawKarambwanWant(80)).toBeLessThan(4);
});
