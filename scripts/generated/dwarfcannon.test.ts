import {test,expect} from 'bun:test';
import {railingCut,railingRefusal,railingsGiven} from './dwarfcannon';

test('the first commander talk is done when railings came, not only when 6 fit in the pack', () => {
 // Route chain seed 7 (run 50007666165): 4 free slots after Legends, 4 railings in the pack, 2 on the floor, 19 talks.
 expect(railingsGiven(0,4,false)).toBe(true);
 // A full pack takes no railing: the commander's page is the proof.
 expect(railingsGiven(0,0,true)).toBe(true);
 expect(railingsGiven(0,0,false)).toBe(false);
 expect(railingsGiven(2,2,false)).toBe(false);
});

test('a failed railing roll cuts a tenth of the base hitpoints, 1 to 3', () => {
 expect(railingCut(10)).toBe(1);
 expect(railingCut(5)).toBe(1);
 expect(railingCut(29)).toBe(2);
 expect(railingCut(97)).toBe(3);
});
test('the railing loop stops before a cut can kill an account with no meal', () => {
 // Packhorse: 10 hitpoints, one lobster, cut to death in 12 failed rolls.
 expect(railingRefusal(2,10,false)).toBe('low hp 2 of 10, no food');
 expect(railingRefusal(2,10,true)).toBeUndefined();
 expect(railingRefusal(3,10,false)).toBeUndefined();
 expect(railingRefusal(4,97,false)).toBe('low hp 4 of 97, no food');
});
