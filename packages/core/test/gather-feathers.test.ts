import {expect,test} from 'bun:test';
import {gatherPlan,killAttempts} from '../src/gather';

const at={x:2928,z:3456,level:0};
const chickens=()=>[{x:2965,z:3350,level:0}];

test('feathers: chickens are killed for them when no shop sells them, about 15 fights for 40',()=>{
 const p=gatherPlan([{id:314,count:40}],at,()=>[],()=>Infinity,chickens,99,1,undefined,1,99);
 expect(p.gathers).toEqual([{id:314,count:40,how:'kill'}]);
 expect(p.still).toEqual([]);
 // A drop on half the kills, 10 feathers a drop: 8 kills expected, half again plus three misses.
 expect(killAttempts(314,40)).toBe(15);
});

test('feathers: a shop that sells them wins over the kill series, even when the chickens are nearer',()=>{
 const p=gatherPlan([{id:314,count:40}],at,()=>[],()=>500,chickens,99,1,undefined,1,99);
 expect(p.gathers).toEqual([]);
 expect(p.still).toEqual([{id:314,count:40}]);
});
