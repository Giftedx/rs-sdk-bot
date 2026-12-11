import {test,expect} from 'bun:test';
import {fireCast,fireMelee,fireSpell,fireRune,fireRunesFor,withoutFireRunes} from '../packages/workers/src/quest/fire-spells';

test('the strongest fire spell the level and the pack allow',()=>{
 const has=(ids:number[])=>(id:number)=>ids.includes(id);
 expect(fireSpell(99,has([565,560,562]))).toBe('magic:fire_wave');
 expect(fireSpell(62,has([565,560,562]))).toBe('magic:fire_blast');
 expect(fireSpell(62,has([562]))).toBe('magic:fire_bolt');
 expect(fireRune(74)).toBe(560);expect(fireRune(58)).toBe(562);expect(fireRune(75)).toBe(565);
});
test('cast runes above the level move to the allowed spell; runes of a lower spell stay',()=>{
 expect([...fireRunesFor(new Map([[565,60],[556,300]]),62)]).toEqual([[556,300],[560,60]]);
 expect([...fireRunesFor(new Map([[565,60]]),50)]).toEqual([[562,60]]);
 expect([...fireRunesFor(new Map([[562,80],[556,240]]),62)]).toEqual([[562,80],[556,240]]);
 expect([...fireRunesFor(new Map([[565,60]]),80)]).toEqual([[565,60]]);
});
test('a cast needs the cast rune and air runes; with none the fight is melee',()=>{
 const has=(ids:number[])=>(id:number)=>ids.includes(id);
 const staff=[1387];
 expect(fireCast(99,has([565,556]),staff)).toBe('magic:fire_wave');
 expect(fireCast(44,has([562,556]),staff)).toBe('magic:fire_bolt');
 expect(fireCast(44,has([565,556]),staff)).toBeUndefined();
 expect(fireCast(99,has([565]),staff)).toBeUndefined();
 expect(fireCast(44,has([]),staff)).toBeUndefined();
 // Stray chaos and air runes with a sword worn and no fire runes: melee, not a cast that fails.
 expect(fireCast(44,has([562,556]),[1277])).toBeUndefined();
 expect(fireCast(44,has([562,556,554]),[1277])).toBe('magic:fire_bolt');
});
test('melee for an account that cannot cast Fire Bolt or whose Strength is at least its Magic',()=>{
 // The strict Ironman state: Waterfall's Strength 83, Imp Catcher's Magic 44.
 expect(fireMelee(83,44)).toBe(true);
 // The Haggis route state: Strength 1, Magic 99.
 expect(fireMelee(1,99)).toBe(false);
 expect(fireMelee(1,34)).toBe(true);
 expect(fireMelee(60,60)).toBe(true);
 expect([...withoutFireRunes(new Map([[565,60],[560,1],[562,80],[556,300],[2434,3]]))]).toEqual([[556,300],[2434,3]]);
});
