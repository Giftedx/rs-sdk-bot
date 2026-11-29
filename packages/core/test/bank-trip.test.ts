import {test,expect} from 'bun:test';
import {planBankTripSchedule,withdrawBatchFast} from '../src/bank-trip';
import {certId} from '../src/content-facts';

test('bank schedule reserves a retained tool separately from consumed copies of the same item',()=>{
 const schedule=planBankTripSchedule({target:2,inputs:{436:1},tools:[436,436],bankStock:{436:3},reserve:1});
 expect(schedule.requiredInputs).toEqual({436:4});
 expect(schedule.shortfalls).toEqual({436:1});
 expect(schedule.feasibleUnits).toBe(1);
 expect(schedule.ready).toBe(false);
 expect(planBankTripSchedule({target:2,inputs:{436:1},tools:[436,436],bankStock:{436:4},reserve:1}).ready).toBe(true);
});

test('a missing retained tool prevents any feasible bank production even with sufficient inputs',()=>{
 const schedule=planBankTripSchedule({target:2,inputs:{436:1},tools:[2347,2347],bankStock:{436:10}});
 expect(schedule.missingTools).toEqual([2347]);
 expect(schedule.feasibleUnits).toBe(0);
 expect(schedule.feasibleTrips).toBe(0);
});

test('withdrawBatchFast matches cert ID inventory delta when asNote is true',async()=>{
 const bankItem=385; // shark
 const noted=certId(bankItem);
 expect(noted).not.toBe(bankItem);
 let tick=1;
 let inv:{id:number;count:number}[]=[];
 let bank:{slot:number;id:number;count:number}[]=[{slot:0,id:bankItem,count:10}];
 const actions:unknown[]=[];
 const s={
  tick:()=>tick,
  sdk:{getState:()=>({bank:{isOpen:true,noteMode:true,items:bank},inventory:inv})},
  direct:async(a:any)=>{
   actions.push(a);
   tick++;
   inv=[{id:noted,count:5}];
   bank=[{slot:0,id:bankItem,count:5}];
  },
  onTick:()=>()=>{},
 };
 const res=await withdrawBatchFast(s,[{id:bankItem,amount:5}],async pred=>pred(),{asNote:true});
 expect(res).toMatchObject({ok:true,withdrawn:{[bankItem]:5}});
 expect(actions.length).toBe(1);
});
