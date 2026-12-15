import {test,expect} from 'bun:test';
import {BotSDK} from '../../../vendor/rs-sdk/sdk/index';
import {createShim} from '../src/inprocess';

function fixture(){
 const client={
  out:[10],sent:[] as number[][],
  collectBotState:(tick:number)=>({tick,inGame:true,player:{worldX:1,worldZ:1,level:0},skills:[],inventory:[],gameMessages:[]}),
  executeBotAction:(_action:unknown):unknown=>{client.out.push(20);return{success:true,phase:'dispatch'};},
  setOnGameTickCallback:(_cb:(()=>void)|null)=>{},
  flush(){this.sent.push([...this.out]);this.out.length=0;},
 };
 const sdk=new BotSDK({botUsername:'flushfixture',password:'fixture',autoLaunchBrowser:false,autoReconnect:false} as any);
 return{client,sdk};
}

test('a direct dispatch transmits ordered bytes before its promise continuation or session pump',async()=>{
 const {client,sdk}=fixture(),shim=createShim(client,sdk);shim.start();
 try{
  const result=shim.direct({type:'closeModal',reason:'test'});
  expect(client.sent).toEqual([[10,20]]);
  expect(client.out).toEqual([]);
  expect(await result).toMatchObject({success:true,phase:'dispatch'});
  expect(shim.tick()).toBe(0);
 }finally{shim.stop('fixture-ended');}
});

test('a fresh tutorial dispatch repairs zero kits before encoding once on the same tick', async () => {
 const {client,sdk}=fixture();
 const colours=[0,0,0,0,0];
 const c=Object.assign(client,{designGender:true,designKits:[0,0,0,0,0,0,0],designColours:colours});
 const encode=c.executeBotAction;
 c.executeBotAction=action=>{
  expect(c.designKits).toEqual([0,10,18,26,33,36,42]);
  expect(c.designColours).toBe(colours);
  return encode(action);
 };
 const shim=createShim(client,sdk);shim.start();
 try {
  await shim.direct({type:'acceptCharacterDesign',reason:'test'});
  expect(c.sent).toEqual([[10,20]]);
  expect(shim.tick()).toBe(0);
 } finally {shim.stop('fixture-ended');}
});

test.each([-1,255])('queued design preserves valid selections including jaw %i and repairs only invalid parts', async jaw => {
 const {client,sdk}=fixture();
 const kits=[54,jaw,60,65,68,77,80],colours=[11,15,15,5,7];
 const c=Object.assign(client,{designGender:false,designKits:kits,designColours:colours});
 const shim=createShim(client,sdk);shim.start();
 try {
  await sdk.sendAcceptCharacterDesign();
  expect(c.designKits).toBe(kits);
  expect(c.designColours).toBe(colours);
  c.designKits=[55,jaw,60,66,68,77,81];
  c.designColours=[12,15,16,6,7];
  await sdk.sendAcceptCharacterDesign();
  expect(c.designGender).toBe(false);
  expect(c.designKits).toEqual([45,jaw,60,61,68,77,79]);
  expect(c.designColours).toEqual([0,15,0,0,7]);
  expect(c.sent).toHaveLength(2);
 } finally {shim.stop('fixture-ended');}
});

test('queued SDK dispatch transmits before its action result is observed',async()=>{
 const {client,sdk}=fixture(),shim=createShim(client,sdk);shim.start();
 try{
  const result=sdk.sendClickComponent(3420);
  expect(client.sent).toEqual([[10,20]]);
  expect(await result).toMatchObject({success:true,phase:'dispatch'});
 }finally{shim.stop('fixture-ended');}
});

test('an asynchronous dispatch flushes bytes after it finishes writing',async()=>{
 const {client,sdk}=fixture();let complete!:(v:unknown)=>void;
 client.executeBotAction=()=>new Promise(resolve=>{complete=resolve;});
 const shim=createShim(client,sdk);shim.start();
 try{
  const result=shim.direct({type:'closeModal',reason:'test'});
  expect(client.sent).toEqual([]);
  client.out.push(30);complete({success:true,phase:'dispatch'});
  await result;expect(client.sent).toEqual([[10,30]]);
 }finally{shim.stop('fixture-ended');}
});

test('queries, refused actions and stopped sessions do not flush',async()=>{
 const {client,sdk}=fixture();client.executeBotAction=()=>({success:true,data:[]});
 const shim=createShim(client,sdk,action=>(action as any).type==='refused'?'unowned partner':null);shim.start();
 await shim.direct({type:'scanGroundItems',reason:'test'});
 expect(await shim.direct({type:'refused'} as any)).toMatchObject({success:false});
 shim.stop('fixture-ended');await shim.direct({type:'closeModal',reason:'test'});
 expect(client.sent).toEqual([]);
});

test('a failed transport flush cannot report successful direct dispatch',async()=>{
 const {client,sdk}=fixture();client.flush=()=>{throw Error('socket closed');};
 const shim=createShim(client,sdk);shim.start();
 try{await expect(shim.direct({type:'closeModal',reason:'test'})).rejects.toThrow('socket closed');}
 finally{shim.stop('fixture-ended');}
});
