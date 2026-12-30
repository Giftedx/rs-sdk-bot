import {afterAll,expect,spyOn,test} from 'bun:test';
import * as lastPage from './last-page';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {BotSDK} from '../../vendor/rs-sdk/sdk';
import {
 BURST_SETTLE_TICKS,
 BUTTON_CONTINUE,
 BUTTON_OK,
 CHOICE_ROOTS,
 CONTINUE_ROOTS,
 TALK_HOLD_OPEN_SHUT_TICKS,
 TALK_SHUT_TICKS,
 advancePlanTail,
 clickDialoguePage,
 killSettled,
 ownItems, spareSlots,
 converseDialogue,
 plainWalkAllowed,
 createDialogueBurster,
 createQuestEngagement,
 fightForDrop,
 isContinueOnlyOptions,
 liveDialoguePage,
 mergeKeep,
 safeContinueRunLength,
 talkShutExhausted,
 type DialoguePage,
} from './quest-lib';

// Session fixtures test ownership, routing and NPC timing. Leave real page lookups intact.
// The content integration test exercises eager warmup once, outside the session fixtures.
const warmup = spyOn(lastPage, 'warmLastPages').mockImplementation(() => {});
afterAll(() => warmup.mockRestore());
function runQuestFixture(root: string, code: string) {
 const pages = pathToFileURL(resolve(import.meta.dir, 'last-page.ts')).href;
 const lazyPages = `import { spyOn } from 'bun:test';
  import * as pages from ${JSON.stringify(pages)};
  spyOn(pages, 'warmLastPages').mockImplementation(() => {});\n`;
 return Bun.spawnSync(['bun', '-e', lazyPages + code], {
  cwd: root, env: { ...process.env, Q_BURST: '0' }, stdout: 'pipe', stderr: 'pipe', timeout: 30000, windowsHide: true,
 });
}

test('quest attacks resume after a lost target or slot reuse, without repeating on every retained swing',()=>{
 const engaged=createQuestEngagement();
 const npc={id:742,index:7};
 const combat={inCombat:true,targetType:'npc' as const,targetIndex:7};
 const check=(tick:number)=>engaged(npc,combat,[],tick);
 expect(engaged(npc,undefined,[],1)).toBe(false);
 expect(check(2)).toBe(true);
 expect(engaged(npc,{...combat,targetType:'player'},[],3)).toBe(false);
 expect(engaged(npc,{...combat,inCombat:false},[],4)).toBe(false);
 expect(engaged(npc,{...combat,targetIndex:9},[],5)).toBe(false);
 expect(check(6)).toBe(true);
 expect(engaged({...npc,id:13},combat,[],7)).toBe(false);
 expect(check(8)).toBe(false);
 expect(check(9)).toBe(true);
});

test('a zero-damage outgoing splat renews contact, incoming damage and stale facing cannot stall a quest',()=>{
 const engaged=createQuestEngagement();
 const npc={id:742,index:7};
 const combat={inCombat:true,targetType:'npc' as const,targetIndex:7};
 const hit={type:'damage_dealt',targetIndex:7,targetType:'npc',tick:105,damage:0};
 expect(engaged(npc,undefined,[],100)).toBe(false);
 expect(engaged(npc,combat,[hit],108)).toBe(true);
 const other=[{...hit,tick:112,targetIndex:12},{...hit,tick:112,type:'damage_taken'},{...hit,tick:112,targetType:'player'}];
 expect(engaged(npc,combat,other,113)).toBe(false);
 expect(engaged(npc,combat,other,114)).toBe(true);
});

test('a drop fight restores a broken attack and picks up the drop without periodic extra clicks',async()=>{
 const engaged=createQuestEngagement();
 let tick=0, held=false;
 const clicks:number[]=[];
 const result=await fightForDrop({
  tick:()=>tick, worn:()=>[], pack:()=>[], ranged:()=>1, magic:()=>1,
  target:()=>({index:0,id:13}),
  engaged:n=>engaged(n,{inCombat:tick!==7,targetType:'npc',targetIndex:0},[],tick),
  drop:()=>tick>=12?{x:1,z:1,id:1591}:undefined, held:()=>held,
  equip:async()=>{throw Error('unexpected equip');},cast:async()=>{throw Error('unexpected spell');},
  attack:async()=>{clicks.push(tick);}, pickup:async()=>{held=true;}, wait:async()=>{tick++;},
 },16);
 expect(result.ok).toBe(true);
 expect(clicks).toEqual([0,7]);
 expect(held).toBe(true);
});

test.each([
 "You're a sailor? Could you take me to the island of Crandor?",
 'Yes (take all) + [one] \\ two.*',
])('a selected dialogue answer stays literal through SDK matching: %s', async text => {
 const sdk=Object.create(BotSDK.prototype) as BotSDK;
 const actions:unknown[]=[];
 Object.assign(sdk,{state:{dialog:{isOpen:true,pageId:'page-7',options:[{text,index:2,componentId:2496}]}},
  sendAction:async(action:unknown)=>{actions.push(action);return{success:true};}});
 expect(await clickDialoguePage(sdk,{text})).toEqual({success:true});
 expect(actions).toEqual([{type:'clickDialogOption',optionIndex:2,guard:{pageId:'page-7',componentId:2496},reason:'SDK'}]);
});

test('literal dialogue selection keeps a stale page refusal without an index fallback', async () => {
 const text='Take one (1)?';
 const sdk=Object.create(BotSDK.prototype) as BotSDK;
 const actions:unknown[]=[];
 const refusal={success:false,reason:'stale_dialog',message:'page changed'};
 Object.assign(sdk,{state:{dialog:{isOpen:true,pageId:'page-7',options:[{text,index:2,componentId:2496}]}},
  sendAction:async(action:unknown)=>{actions.push(action);return refusal;}});
 expect(await clickDialoguePage(sdk,{text})).toBe(refusal);
 expect(actions).toHaveLength(1);
 expect(actions[0]).toMatchObject({type:'clickDialogOption',guard:{pageId:'page-7',componentId:2496}});
});

test('quest handoff belongs only to its matching named or explicit session',()=>{
 const root=resolve(import.meta.dir,'../..');
 const bot=pathToFileURL(resolve(root,'packages/core/src/bot.ts')).href;
 const library=pathToFileURL(resolve(root,'scripts/generated/quest-lib.ts')).href;
 const code=`import {mock} from 'bun:test';import assert from 'node:assert/strict';
 const botUrl=${JSON.stringify(bot)},libraryUrl=${JSON.stringify(library)};
 const actual=await import(botUrl);let opened=[];let tick=0;const callbacks=new Set();
 const make=name=>({name,tick:()=>tick,ended:new Promise(()=>{}),onTick:cb=>{callbacks.add(cb);return()=>callbacks.delete(cb);},sdk:{getState:()=>({player:{lifeId:1,respawnCount:0,worldX:2548,worldZ:3119,level:0},inventory:[],recentDialogs:[],gameMessages:[]}),getInventory:()=>[],getDialog:()=>({isOpen:false}),getSkill:()=>({level:99,baseLevel:99}),getSkillXp:()=>0},direct:async()=>{throw Error('first-owned-direct:'+name);}});
 const main=make('Main'),helper=make('Helper');
 mock.module(botUrl,()=>({...actual,openBot:async name=>{opened.push(name);assert.equal(name,'Helper');return helper;}}));
 const {openQuest}=await import(libraryUrl);
 const cases=[{options:{session:helper},selected:'Helper',acks:0,opened:[]},{options:{name:'Helper'},selected:'Helper',acks:0,opened:['Helper']},{options:{name:'main'},selected:'Main',acks:1,opened:[]},{options:{session:main},selected:'Main',acks:1,opened:[]},{options:{},selected:'Main',acks:1,opened:[]}];
 const timer=setInterval(()=>{tick++;for(const cb of callbacks)cb();},1);
 try{for(const c of cases){let acks=0;opened=[];globalThis.QUEST_SESSION=main;globalThis.QUEST_SESSION_TAKEN=()=>{acks++;delete globalThis.QUEST_SESSION;delete globalThis.QUEST_SESSION_TAKEN;};await assert.rejects(openQuest(c.options),new RegExp('first-owned-direct:'+c.selected));assert.equal(acks,c.acks);assert.deepEqual(opened,c.opened);if(!c.acks)assert.equal(globalThis.QUEST_SESSION,main);delete globalThis.QUEST_SESSION;delete globalThis.QUEST_SESSION_TAKEN;}opened=[];await assert.rejects(openQuest({name:'Helper'}),/first-owned-direct:Helper/);assert.deepEqual(opened,['Helper']);console.log('QUEST_HANDOFF_OWNER_SIX_CASES');}finally{clearInterval(timer);delete globalThis.QUEST_SESSION;delete globalThis.QUEST_SESSION_TAKEN;}`;
 const result = runQuestFixture(root, code);
 if(result.exitCode!==0)throw Error(result.stderr.toString()||result.stdout.toString());
 expect(result.exitCode).toBe(0);expect(result.stdout.toString()).toContain('QUEST_HANDOFF_OWNER_SIX_CASES');
});

test('burst guards reject empty options, choice modals, input prompts, and non-continue chat roots', () => {
 expect(CONTINUE_ROOTS.size).toBeGreaterThan(0);
 expect(CHOICE_ROOTS.size).toBeGreaterThan(0);
 for (const id of CHOICE_ROOTS) expect(CONTINUE_ROOTS.has(id)).toBe(false);

 expect(isContinueOnlyOptions([])).toBe(false);
 expect(isContinueOnlyOptions([{ text: 'Click here to continue', buttonType: BUTTON_OK }])).toBe(false);
 expect(isContinueOnlyOptions([{ text: 'Click here to continue', buttonType: 3 }], true)).toBe(false);
 expect(isContinueOnlyOptions([{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }], true)).toBe(true);

 const continueRoot = [...CONTINUE_ROOTS][0]!;
 const choiceRoot = [...CHOICE_ROOTS][0]!;
 const writes: number[] = [];
 let liveOptions: Array<{ text: string; buttonType?: number }> = [];
 const client = {
  chatModalId: continueRoot,
  resumedPauseButton: false,
  dialogInputOpen: false,
  writeOpcode: (op: number) => { writes.push(op); },
  out: { p2: () => {} },
  getDialogOptions: () => liveOptions,
 };
 let safeRun = 5;
 const burster = createDialogueBurster({
  enabled: true,
  client: () => client,
  tick: () => 10,
  textSeq: () => 1,
  continueRoots: CONTINUE_ROOTS,
  safeContinueRun: () => safeRun,
 });
 const sdkPage: DialoguePage = {
  isOpen: true,
  isWaiting: false,
  options: [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }],
 };

 burster.begin(true);
 // Empty live options (P_COUNTDIALOG or loading frame) refuses burst.
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(false);

 // Input dialog open refuses burst even when options look like continue.
 liveOptions = [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }];
 client.dialogInputOpen = true;
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(false);
 client.dialogInputOpen = false;

 // Non-continue chat root refuses burst.
 client.chatModalId = choiceRoot;
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(false);
 client.chatModalId = continueRoot;

 // BUTTON_OK option on live page refuses burst even if text mentions continue.
 liveOptions = [{ text: 'Click here to continue', buttonType: BUTTON_OK }];
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(false);

 // Unverified/zero continue run refuses burst instead of blind 5-packet flooding.
 liveOptions = [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }];
 safeRun = safeContinueRunLength([2461, 'R']);
 expect(safeRun).toBe(0);
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(false);

 // Partial TALK_PLANS continue run stops cleanly before a choice token or fence.
 safeRun = safeContinueRunLength(['R', 'R', 2461, 'R']);
 expect(safeRun).toBe(2);
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(true);
 expect(writes).toHaveLength(2);

 // Full continue run bursts up to maxBatch and latches resumedPauseButton.
 writes.length = 0;
 client.resumedPauseButton = false;
 safeRun = 5;
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(true);
 expect(writes).toHaveLength(5);
 expect(client.resumedPauseButton).toBe(true);
});

test('createDialogueBurster without safeContinueRun or maxBatch never blind-floods 5 packets', () => {
 const continueRoot = [...CONTINUE_ROOTS][0]!;
 const writes: number[] = [];
 const client = {
  chatModalId: continueRoot,
  resumedPauseButton: false,
  dialogInputOpen: false,
  writeOpcode: (op: number) => { writes.push(op); },
  out: { p2: () => {} },
  getDialogOptions: () => [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }],
 };
 const burster = createDialogueBurster({
  enabled: true,
  client: () => client,
  tick: () => 10,
  textSeq: () => 1,
  continueRoots: CONTINUE_ROOTS,
 });
 const sdkPage: DialoguePage = {
  isOpen: true,
  isWaiting: false,
  options: [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }],
 };
 burster.begin(true);
 expect(burster.tryBurst(sdkPage, undefined, false)).toBe(true);
 expect(writes).toHaveLength(1);
});

test('stopOpen=true disables burst and inspects every single-step dialogue page in place', async () => {
 const rootId = [...CONTINUE_ROOTS][0]!;
 let tick = 0;
 let page = 0;
 let bursts = 0;
 const clicks: number[] = [];
 const pages = [
  'Speak to Bravek if you need help.',
  'He really needs to take his medicine.',
  'Come back later.',
 ];
 const client = {
  chatModalId: rootId,
  resumedPauseButton: false,
  writeOpcode: () => { bursts++; },
  out: { p2: () => {} },
  getDialogOptions: () => [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }],
 };
 const burster = createDialogueBurster({
  enabled: true,
  client: () => client,
  tick: () => tick,
  textSeq: () => page + 1,
  continueRoots: CONTINUE_ROOTS,
  onBurst: () => { bursts++; },
 });
 burster.begin(false);
 const ok = await converseDialogue({
  tick: () => tick,
  stopped: () => false,
  guard: async () => {},
  dialog: () => ({ isOpen: true, isWaiting: false, options: [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }] }),
  live: () => liveDialoguePage(client),
  click: async () => { clicks.push(page); page++; return { success: true }; },
  wait: async () => { tick++; },
  fail: async msg => { throw Error(msg); },
  log: () => {},
  planGrace: () => false,
  settleBurst: () => { burster.settle(); },
  burst: (opt, choice, dlg) => burster.tryBurst(dlg, opt, choice),
 }, [], () => /really needs to/i.test(pages[page] ?? ''), 20, { allowBurst: false });

 expect(ok).toBe(true);
 expect(bursts).toBe(0);
 expect(clicks).toEqual([0]);
 expect(page).toBe(1);
});

test('burst transitions cleanly into choice dialog and falls back on unchanged reopen or settlement delay', async () => {
 const continueRoot = [...CONTINUE_ROOTS][0]!;
 const choiceRoot = [...CHOICE_ROOTS][0]!;
 // Part A: unchanged reopen on tick+1 falls back to single-step instead of looping bursts.
 let tick = 0;
 let seq = 1;
 let burstCount = 0;
 let clicks = 0;
 const client = {
  chatModalId: continueRoot,
  resumedPauseButton: false,
  writeOpcode: () => {},
  out: { p2: () => {} },
  getDialogOptions: () => [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }],
 };
 const burster = createDialogueBurster({
  enabled: true,
  client: () => client,
  tick: () => tick,
  textSeq: () => seq,
  continueRoots: CONTINUE_ROOTS,
  onBurst: () => { burstCount++; },
 });
 const fallbackReasons: string[] = [];
 burster.begin(true);
 const unchangedOk = await converseDialogue({
  tick: () => tick,
  stopped: () => false,
  guard: async () => {},
  dialog: () => ({ isOpen: true, isWaiting: client.resumedPauseButton, options: [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }] }),
  live: () => liveDialoguePage(client),
  click: async () => { clicks++; seq++; return { success: true }; },
  wait: async () => {
   tick++;
   // Server clears resumedPauseButton without advancing textSeq -> unchanged reopen.
   if (tick === 1) client.resumedPauseButton = false;
  },
  fail: async msg => { throw Error(msg); },
  log: () => {},
  planGrace: () => false,
  settleBurst: () => { const r = burster.settle(); if (r.reason) fallbackReasons.push(r.reason); },
  burst: (opt, choice, dlg) => burster.tryBurst(dlg, opt, choice),
 }, [], () => seq >= 3, 20);
 expect(unchangedOk).toBe(true);
 expect(burstCount).toBe(1);
 expect(clicks).toBe(2);
 expect(fallbackReasons).toEqual(['unchanged']);

 // Part B: stuck settlement clears resumedPauseButton after BURST_SETTLE_TICKS and completes single-step + choice.
 tick = 0; seq = 1; burstCount = 0; clicks = 0; fallbackReasons.length = 0;
 client.chatModalId = continueRoot;
 client.resumedPauseButton = false;
 const liveOpts = [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }];
 client.getDialogOptions = () => liveOpts;
 burster.begin(true);
 const delayedOk = await converseDialogue({
  tick: () => tick,
  stopped: () => false,
  guard: async () => {},
  dialog: () => ({
   isOpen: client.chatModalId !== -1,
   isWaiting: client.resumedPauseButton,
   options: liveOpts,
  }),
  live: () => liveDialoguePage(client),
  click: async opt => {
   clicks++;
   if (opt?.text === 'Yes') { client.chatModalId = -1; return { success: true }; }
   client.chatModalId = choiceRoot;
   liveOpts.splice(0, liveOpts.length, { text: 'Yes', buttonType: BUTTON_OK }, { text: 'No', buttonType: BUTTON_OK });
   seq++;
   return { success: true };
  },
  wait: async () => { tick++; },
  fail: async msg => { throw Error(msg); },
  log: () => {},
  planGrace: () => false,
  settleBurst: () => { const r = burster.settle(); if (r.reason) fallbackReasons.push(r.reason); },
  burst: (opt, choice, dlg) => burster.tryBurst(dlg, opt, choice),
 }, [/^Yes$/], () => client.chatModalId === -1, BURST_SETTLE_TICKS + 10);
 expect(delayedOk).toBe(true);
 expect(burstCount).toBe(1);
 expect(clicks).toBe(2);
 expect(fallbackReasons).toEqual(['settlement']);
});

test('consecutive openQuest calls on one session route burst page text to the active quest and restore hooks on dispose', async () => {
 const { openQuest } = await import('./quest-lib');
 const root = [...CONTINUE_ROOTS][0]!;
 const com = { id: root + 1, layerId: root, text: '' };
 const origIfMutable = () => com;
 const origSendClickDialog = async () => ({ success: true });
 const origClickByText = async () => ({ success: true });
 let tick = 10;
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'SharedBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client: { ifMutable: origIfMutable, chatModalId: -1, writeOpcode: () => {}, out: { p2: () => {} } },
  sdk: {
   getState: () => ({ player: { lifeId: 1, respawnCount: 0, worldX: 2478, worldZ: 3463, level: 1 }, inventory: [], recentDialogs: [], gameMessages: [] }),
   getInventory: () => [],
   getDialog: () => ({ isOpen: false }),
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: origSendClickDialog,
   clickDialogByText: origClickByText,
  },
  direct: async () => ({ success: true }),
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q1 = await openQuest({ session, burst: true });
  expect(warmup).toHaveBeenCalled();
  session.client.ifMutable(com.id).text = 'First quest line';
  expect(q1.sawText(/first quest line/i)).toBe(true);
  await q1.dispose();
  expect(session.client.ifMutable).toBe(origIfMutable);
  expect(session.sdk.sendClickDialog).toBe(origSendClickDialog);
  expect(session.sdk.clickDialogByText).toBe(origClickByText);

  const q2 = await openQuest({ session, burst: true });
  session.client.ifMutable(com.id).text = 'I will take care of this! Go back to the King.';
  expect(q2.sawText(/go back to the king/i)).toBe(true);
  await q2.dispose();
  expect(session.client.ifMutable).toBe(origIfMutable);
 } finally {
  clearInterval(timer);
 }
});

import {RETREAT_TELEPORTS,retreatTeleport,retreatTeleportsFor,retreatTiles,retreatFailure,fightRefusal} from './quest-lib';
test('a retreat casts the first teleport it can, and none while a quest item would be destroyed', () => {
 expect(retreatTeleport(RETREAT_TELEPORTS,c=>c==='magic:ardougne_teleport')).toBe('magic:ardougne_teleport');
 expect(retreatTeleport(RETREAT_TELEPORTS,()=>false)).toBeUndefined();
 expect(retreatTeleportsFor('magic:ardougne_teleport',false)[0]).toBe('magic:ardougne_teleport');
 expect(retreatTeleportsFor('magic:ardougne_teleport',false).filter(c=>c==='magic:ardougne_teleport')).toHaveLength(1);
 expect(retreatTeleportsFor('magic:ardougne_teleport',true)).toEqual([]);
 expect(retreatTeleportsFor(undefined,false)).toBe(RETREAT_TELEPORTS);
});
test('retreat walk tiles go straight away first, then every other direction and nearer', () => {
 // Biohazard: the bot at 2550,3327 level 1, the mourner at 2551,3327.
 const tiles=retreatTiles({x:2550,z:3327},{x:2551,z:3327},30);
 expect(tiles[0]).toEqual({x:2520,z:3327});
 expect(tiles).toHaveLength(24);
 expect(new Set(tiles.map(t=>`${t.x},${t.z}`)).size).toBe(24);
 expect(tiles.slice(0,8).every(t=>Math.max(Math.abs(t.x-2550),Math.abs(t.z-3327))===30)).toBe(true);
 expect(tiles.at(-1)).toEqual({x:2558,z:3327});
 expect(retreatTiles({x:10,z:10},undefined,30)[0]).toEqual({x:40,z:10});
});
test('a retreat with no foe seen inside the Wilderness walks south first, to a lower Wilderness level', () => {
 // Merlin's Crystal: hit to hp 25 at 3213,3604 (Wilderness level 11) by an attacker the bot did not see.
 const tiles=retreatTiles({x:3213,z:3604},undefined,30);
 expect(tiles[0]).toEqual({x:3213,z:3574});
 expect(tiles.slice(0,3).every(t=>t.z<3604)).toBe(true);
 expect(tiles).toHaveLength(24);
});
test('a retreat that ends in a death says died, with the hitpoints the retreat started at', () => {
 expect(retreatFailure('wait condition',true,7,31,'no walk tile accepted, fought back')).toBe('died during wait condition (retreat from hp 7 of 31, no walk tile accepted, fought back)');
 expect(retreatFailure('wait condition',false,7,31,'walked to 2520,3327')).toBe('retreat during wait condition: hp 7 of 31, no food, walked to 2520,3327');
});
test('a quest fight does not start under half the base hitpoints with no food', () => {
 expect(fightRefusal(9,31,false)).toBe('hp 9 of 31, no food');
 expect(fightRefusal(9,31,true)).toBeUndefined();
 expect(fightRefusal(16,31,false)).toBeUndefined();
});

test('advancePlanTail advances across choices and fences and clears on divergence', () => {
 const tail = ['R', 'R', 2461, 'F', 'R', 'R'] as const;
 expect(safeContinueRunLength(tail)).toBe(2);
 const afterBurst = tail.slice(2);
 expect(afterBurst).toEqual([2461, 'F', 'R', 'R']);
 const afterChoice = advancePlanTail(afterBurst, 2461);
 expect(afterChoice).toEqual(['F', 'R', 'R']);
 expect(safeContinueRunLength(afterChoice)).toBe(0);
 const afterFencedContinue = advancePlanTail(afterChoice, 'R');
 expect(afterFencedContinue).toEqual(['R']);
 expect(safeContinueRunLength(afterFencedContinue)).toBe(1);
 expect(advancePlanTail(afterBurst, 2462)).toBeUndefined();
 expect(advancePlanTail(['F'], 'R')).toBeUndefined();
});

test('talk stops retrying immediately once ok() becomes true without spurious post-teleport retries', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 0;
 let interacted = 0;
 let conditionMet = false;
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'TalkGuardBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    player: { lifeId: 1, respawnCount: 0, worldX: 2588, worldZ: 9410, level: 0 },
    inventory: [],
    nearbyNpcs: [{ index: 1, name: 'Enclave guard', x: 2589, z: 9410, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
    nearbyLocs: [],
    recentDialogs: [],
    gameMessages: [],
   }),
   getInventory: () => [],
   getDialog: () => ({ isOpen: false }),
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async (action: any) => {
   if (action?.type === 'interactNpc') {
    interacted++;
    conditionMet = true;
    return { success: false, reason: 'target_not_found', message: 'teleported after tick' };
   }
   return { success: true };
  },
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  await q.talk('enclave guard', /enclave guard/i, [], () => conditionMet, { x: 2588, z: 9410 }, 15);
  expect(interacted).toBe(1);

  // The guard answers on the game tick after the click, as the server does. talk() gives up on a still player only
  // after three ticks, so the answer always lands first; a wall-clock timer would race the 1 ms tick interval.
  let clickTick = -1;
  const waitConditionMet = () => clickTick >= 0 && tick > clickTick;
  let doorOpens = 0;
  const waitSession: any = {
   ...session,
   sdk: {
    ...session.sdk,
    getState: () => ({
     inGame: true,
     player: { worldX: 2588, worldZ: 9410, level: 0, hp: 50, maxHp: 50, combat: { inCombat: false } },
     skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, xp: 101333 }],
     inventory: [],
     equipment: [],
     nearbyNpcs: [{ index: 42, name: 'Enclave guard', x: 2589, z: 9410, distance: 1, reachable: false, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
     nearbyLocs: [{ id: 1530, name: 'Door', x: 2589, z: 9410, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }],
     groundItems: [],
     dialog: { isOpen: false, text: '', options: [] },
     gameMessages: [],
     varps: {},
    }),
   },
   direct: async (a: any) => {
    if (a.type === 'interactLoc') doorOpens++;
    if (a.type === 'interactNpc' && clickTick < 0) clickTick = tick;
    return { success: true };
   },
  };
  const qWait = await openQuest({ session: waitSession, burst: false });
  await qWait.talk('enclave guard', /enclave guard/i, [], waitConditionMet, { x: 2588, z: 9410 }, 15);
  expect(doorOpens).toBe(0);
  await qWait.dispose();
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('teleport fallback uses walkTo when spell cannot be cast and keeps teleport coords when castable', () => {
 const root = resolve(import.meta.dir, '../..');
 const bot = pathToFileURL(resolve(root, 'packages/core/src/bot.ts')).href;
 const walk = pathToFileURL(resolve(root, 'packages/core/src/walk.ts')).href;
 const sweep = pathToFileURL(resolve(root, 'packages/workers/src/quest/sweep.ts')).href;
 const library = pathToFileURL(resolve(root, 'scripts/generated/quest-lib.ts')).href;
 const code = `import { mock } from 'bun:test';
 import assert from 'node:assert/strict';
 const botUrl = ${JSON.stringify(bot)}, walkUrl = ${JSON.stringify(walk)}, sweepUrl = ${JSON.stringify(sweep)}, libraryUrl = ${JSON.stringify(library)};
 const [actualBot, actualWalk, actualSweep] = await Promise.all([import(botUrl), import(walkUrl), import(sweepUrl)]);
 let tick = 0;
 const callbacks = new Set();
 const step = () => { tick++; for (const cb of callbacks) cb(); };
 let player = { lifeId: 1, respawnCount: 0, worldX: 3109, worldZ: 3167, level: 0 };
 let inventory = [];
 let magicLevel = 1, magicXp = 0;
 let walkFarMode = 'ok';
 const walkFarTargets = [];
 const walkPathCalls = [];
 const directActions = [];
 mock.module(botUrl, () => ({ ...actualBot, getWorld: async () => ({}) }));
 mock.module(sweepUrl, () => ({
  ...actualSweep,
  walkFar: async (_s, _w, to) => {
   walkFarTargets.push(to);
   if (walkFarMode === 'ok') {
    player = { ...player, worldX: to.x - 1, worldZ: to.z, level: to.level };
    return { ok: true };
   }
   return { ok: false, reason: 'forced' };
  },
 }));
 mock.module(walkUrl, () => ({
  ...actualWalk,
  sessionWalker: async () => ({}),
  walkPath: async (_w, points) => {
   walkPathCalls.push(points);
   const goal = points[points.length - 1];
   player = { ...player, worldX: goal.x, worldZ: goal.z, level: 0 };
   return { ok: true, next: points.length, ticks: 1 };
  },
 }));
 const { openQuest } = await import(libraryUrl);
 const session = {
  name: 'TeleportTestBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: cb => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    player,
    inventory,
    skills: [{ name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 }, { name: 'Magic', level: magicLevel, baseLevel: magicLevel, experience: magicXp }],
    nearbyNpcs: [],
    nearbyLocs: [],
    recentDialogs: [],
    gameMessages: [],
   }),
   getInventory: () => inventory,
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false }),
   getSkill: name => name === 'Magic' ? { level: magicLevel, baseLevel: magicLevel } : { level: 10, baseLevel: 10 },
   getSkillXp: name => name === 'Magic' ? magicXp : 0,
  },
  direct: async action => {
   directActions.push(action);
   if (action?.type === 'clickComponent' && action.componentId !== 151) {
    player = { ...player, worldX: 3221, worldZ: 3218, level: 0 };
    magicXp += 41;
   }
   return { success: true };
  },
 };
 const timer = setInterval(step, 1);
 try {
  const q = await openQuest({ session, burst: false, lumbridgeOk: true });
  // Case A: !canCast with walkTo routes walkFar to walkTo and accepts arrival at walkTo.
  await q.teleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218, { walkTo: { x: 3246, z: 3193 } });
  assert.deepEqual(walkFarTargets, [{ x: 3246, z: 3193, level: 0 }]);
  assert.deepEqual(walkPathCalls, []);

  // Case B: !canCast with walkTo falls back to walk() with walkTo when walkFar fails.
  player = { ...player, worldX: 3109, worldZ: 3167, level: 0 };
  walkFarMode = 'fail';
  await q.teleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218, { walkTo: { x: 3246, z: 3193 } });
  assert.deepEqual(walkPathCalls, [[{ x: 3246, z: 3193, tol: 4 }]]);

  // Case C: !canCast without walkTo defaults to teleport coordinates.
  player = { ...player, worldX: 3109, worldZ: 3167, level: 0 };
  walkFarMode = 'ok';
  walkFarTargets.length = 0;
  walkPathCalls.length = 0;
  await q.teleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218);
  assert.deepEqual(walkFarTargets, [{ x: 3221, z: 3218, level: 0 }]);
  assert.deepEqual(walkPathCalls, []);

  // Holy Grail has the runes before Plague City. Camelot is available on the way to Barnaby.
  let plagueColour = 0xf80000;
  session.client = { ingame: true, ifType: id => ({ colour: id === 7372 ? plagueColour : 0 }) };
  magicLevel = 70;
  inventory = [{ id: 563, count: 2, slot: 0 }, { id: 555, count: 2, slot: 1 }, { id: 556, count: 5, slot: 2 }];
  assert.equal(q.canCast('magic:ardougne_teleport'), false);
  assert.equal(q.canCast('magic:camelot_teleport'), true);
  plagueColour = 0xf8f800;
  assert.equal(q.canCast('magic:ardougne_teleport'), false);
  plagueColour = 0x00f800;
  assert.equal(q.canCast('magic:ardougne_teleport'), true);
  // Case D: canCast ignores walkTo, casts the spell, and lands on teleport coordinates.
  player = { ...player, worldX: 3120, worldZ: 9567, level: 0 };
  magicLevel = 31;
  inventory = [{ id: 563, count: 1, slot: 0 }, { id: 556, count: 3, slot: 1 }, { id: 557, count: 1, slot: 2 }];
  walkFarTargets.length = 0;
  directActions.length = 0;
  await q.teleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218, { walkTo: { x: 3246, z: 3193 } });
  assert.deepEqual(walkFarTargets, []);
  assert.equal(directActions.length, 1);
  assert.equal(player.worldX, 3221);
  assert.equal(player.worldZ, 3218);
  // Hazelmere: the first click is silent. The second spends a law and reports a rejected op
  // in the same tick. A teleport takes four ticks to land.
  player = { ...player, worldX: 2677, worldZ: 3086, level: 1 };
  const sends = [];
  let rejected = 0;
  const state = session.sdk.getState;
  session.sdk.getState = () => ({ ...state(), opFeedback: { opRejectedCount: rejected } });
  session.direct = async action => {
   if (action.type !== 'clickComponent' || action.componentId === 151) return { success: true };
   sends.push(tick);
   if (sends.length === 2) {
    const sent = tick;
    const land = () => {
     if (tick === sent + 1) { rejected++; inventory = []; }
     if (tick >= sent + 4) { player = { ...player, worldX: 3221, worldZ: 3218, level: 0 }; callbacks.delete(land); }
    };
    callbacks.add(land);
   }
   return { success: true };
  };
  await q.teleport('retry', 'magic:lumbridge_teleport', 3221, 3218);
  assert.equal(sends.length, 2);
  assert.equal(sends[1] - sends[0], 5);
  await q.dispose();
  console.log('TELEPORT_WALKTO_VERIFIED');
 } finally {
  clearInterval(timer);
 }`;
 const result = runQuestFixture(root, code);
 if (result.exitCode !== 0) throw Error(result.stderr.toString() || result.stdout.toString());
 const out = result.stdout.toString();
 expect(out).toContain('QUEST_TELEPORT_WALK {"label":"lumbridge teleport","to":{"x":3246,"z":3193},"ok":true');
 expect(out).toContain('QUEST_TELEPORT {"label":"lumbridge teleport","comp":"magic:lumbridge_teleport"');
 expect(out).toContain('"to":{"x":3221,"z":3218}');
 expect(out).toContain('TELEPORT_WALKTO_VERIFIED');
});

test('the quest keep reaches every router walk of travel and the teleport fallback, above a smaller own reserve', () => {
 expect(mergeKeep(new Map([[563, 2], [566, 1]]), new Map([[563, 1_000_000]]), undefined)).toEqual(new Map([[563, 1_000_000], [566, 1]]));
 expect(mergeKeep(new Map([[563, 0]]), undefined)).toBeUndefined();
 const root = resolve(import.meta.dir, '../..');
 const bot = pathToFileURL(resolve(root, 'packages/core/src/bot.ts')).href;
 const sweep = pathToFileURL(resolve(root, 'packages/workers/src/quest/sweep-travel.ts')).href;
 const library = pathToFileURL(resolve(root, 'scripts/generated/quest-lib.ts')).href;
 const code = `import { mock } from 'bun:test';
 import assert from 'node:assert/strict';
 const botUrl = ${JSON.stringify(bot)}, sweepUrl = ${JSON.stringify(sweep)}, libraryUrl = ${JSON.stringify(library)};
 const [actualBot, actualSweep] = await Promise.all([import(botUrl), import(sweepUrl)]);
 let tick = 0;
 const callbacks = new Set();
 let player = { lifeId: 1, respawnCount: 0, worldX: 2853, worldZ: 2956, level: 0 };
 const reserves = [];
 mock.module(botUrl, () => ({ ...actualBot, getWorld: async () => ({}) }));
 mock.module(sweepUrl, () => ({
  ...actualSweep,
  walkFar: async (_s, _w, to, _legs, opts) => {
   reserves.push(opts.reserve ? Object.fromEntries(opts.reserve) : null);
   player = { ...player, worldX: to.x, worldZ: to.z, level: to.level };
   return { ok: true };
  },
 }));
 const { openQuest } = await import(libraryUrl);
 const state = () => ({ player, inventory: [{ id: 563, count: 2, slot: 0 }, { id: 556, count: 20, slot: 1 }], skills: [{ name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 }, { name: 'Magic', level: 1, baseLevel: 1, experience: 0 }], nearbyNpcs: [], nearbyLocs: [], recentDialogs: [], gameMessages: [] });
 const session = {
  name: 'KeepTestBot', tick: () => tick, ended: new Promise(() => {}),
  onTick: cb => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: { getState: state, getInventory: () => state().inventory, getEquipment: () => [], getDialog: () => ({ isOpen: false }), getSkill: name => name === 'Magic' ? { level: 1, baseLevel: 1 } : { level: 10, baseLevel: 10 }, getSkillXp: () => 0 },
  direct: async () => ({ success: true }),
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  await q.travel('no keep', { x: 2728, z: 3346 });
  q.keepForQuest(new Map([[566, 1], [563, 2]]));
  assert.deepEqual(q.keptForQuest(), new Map([[566, 1], [563, 2]]));
  await q.travel('to legends guild gate', { x: 2853, z: 2956 });
  await q.travel('law farm', { x: 2728, z: 3346 }, { reserve: new Map([[563, 1_000_000]]) });
  await q.teleport('camelot teleport', 'magic:camelot_teleport', 2757, 3478);
  q.keepForQuest();
  await q.travel('after the wall', { x: 2853, z: 2956 });
  assert.deepEqual(reserves, [null, { 566: 1, 563: 2 }, { 566: 1, 563: 1_000_000 }, { 566: 1, 563: 2 }, null]);
  await q.dispose();
  console.log('QUEST_KEEP_VERIFIED');
 } finally {
  clearInterval(timer);
 }`;
 const result = runQuestFixture(root, code);
 if (result.exitCode !== 0) throw Error(result.stderr.toString() || result.stdout.toString());
 const out = result.stdout.toString();
 expect(out).toContain('QUEST_KEEP {"563":2,"566":1}');
 expect(out).toContain('QUEST_KEEP_VERIFIED');
});

test('talk skips the 3-tick local NPC wait when far from home and keeps it when near home', () => {
 const root = resolve(import.meta.dir, '../..');
 const bot = pathToFileURL(resolve(root, 'packages/core/src/bot.ts')).href;
 const travel = pathToFileURL(resolve(root, 'packages/workers/src/quest/sweep-travel.ts')).href;
 const walk = pathToFileURL(resolve(root, 'packages/core/src/walk.ts')).href;
 const library = pathToFileURL(resolve(root, 'scripts/generated/quest-lib.ts')).href;
 const code = `import { mock } from 'bun:test';
 import assert from 'node:assert/strict';
 const walkUrl = ${JSON.stringify(walk)}, libraryUrl = ${JSON.stringify(library)};
 const actualWalk = await import(walkUrl);
 // The far approach asks for a world plan before using the fake corridor. Supply a walking-only result
 // without loading game maps or launching a route worker on the fixture's synthetic clock.
 const botUrl = ${JSON.stringify(bot)}, travelUrl = ${JSON.stringify(travel)};
 const [actualBot, actualTravel] = await Promise.all([import(botUrl), import(travelUrl)]);
 let plans = 0;
 mock.module(botUrl, () => ({ ...actualBot, getWorld: async () => ({}) }));
 mock.module(travelUrl, () => ({ ...actualTravel, sweepPlan: async () => { plans++; return null; } }));
 let tick = 0;
 const callbacks = new Set();
 const step = () => { tick++; for (const cb of callbacks) cb(); };
 let player = { lifeId: 1, respawnCount: 0, worldX: 3188, worldZ: 3273, level: 0 };
 let nearbyNpcs = [];
 let walkCalls = 0;
 let walkStartTick = -1;
 mock.module(walkUrl, () => ({
  ...actualWalk,
  sessionWalker: async () => ({}),
  walkPath: async (_w, points) => {
   walkCalls++;
   walkStartTick = tick;
   const goal = points[points.length - 1];
   player = { ...player, worldX: goal.x, worldZ: goal.z, level: 0 };
   nearbyNpcs = [{ index: 1, name: 'Father Aereck', x: goal.x, z: goal.z, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }];
   return { ok: true, next: points.length, ticks: 1 };
  },
 }));
 const { openQuest } = await import(libraryUrl);
 let talked = false;
 const session = {
  name: 'TalkWaitTestBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: cb => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    player,
    inventory: [],
    nearbyNpcs,
    nearbyLocs: [],
    recentDialogs: [],
    gameMessages: [],
   }),
   getInventory: () => [],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false }),
   getSkill: () => ({ level: 10, baseLevel: 10 }),
   getSkillXp: () => 0,
  },
  direct: async action => {
   if (action?.type === 'interactNpc') talked = true;
   return { success: true };
  },
 };
 const bootTimer = setInterval(step, 1);
 const q = await openQuest({ session, burst: false });
 clearInterval(bootTimer);
 try {
  // Far from home (>15 tiles): walks immediately on the current tick without waiting 3 ticks.
  const farStartTick = tick;
  await q.talk('aereck', /^father aereck$/i, [], () => talked, { x: 3244, z: 3206 }, 15);
  assert.equal(walkCalls, 1);
  assert.equal(walkStartTick, farStartTick);
  assert.equal(tick, farStartTick);
  assert.equal(plans, 1);

  // Near home (<=15 tiles): waits for a delayed local NPC spawn instead of walking.
  player = { ...player, worldX: 3246, worldZ: 3193, level: 0 };
  nearbyNpcs = [];
  walkCalls = 0;
  talked = false;
  const nearStartTick = tick;
  const nearTimer = setInterval(() => {
   if (tick + 1 === nearStartTick + 2) {
    nearbyNpcs = [{ index: 2, name: 'Restless ghost', x: 3249, z: 3194, distance: 3, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }];
   }
   step();
  }, 1);
  try {
   await q.talk('ghost', /^restless ghost$/i, [], () => talked, { x: 3249, z: 3194 }, 15);
  } finally {
   clearInterval(nearTimer);
  }
  assert.equal(walkCalls, 0);
  assert.equal(tick, nearStartTick + 2);
  assert.equal(plans, 1);
  await q.dispose();
  console.log('TALK_WAIT_GUARD_VERIFIED');
 } finally {
  clearInterval(bootTimer);
 }`;
 const result = runQuestFixture(root, code);
 if (result.exitCode !== 0) throw Error(result.stderr.toString() || result.stdout.toString());
 expect(result.stdout.toString()).toContain('TALK_WAIT_GUARD_VERIFIED');
});

test('openQuest skips the entry tick wait when player state, inventory, and Hitpoints are ready, and waits when unready', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 5;
 let worldX = 3222;
 let hpBase = 10;
 const callbacks = new Set<() => void>();
 const makeSession = (): any => ({
  name: 'ReadyBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    player: { lifeId: 1, respawnCount: 0, worldX, worldZ: 3222, level: 0 },
    inventory: [],
    nearbyNpcs: [],
    nearbyLocs: [],
    recentDialogs: [],
    gameMessages: [],
   }),
   getInventory: () => [],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false }),
   getSkill: () => ({ level: hpBase, baseLevel: hpBase }),
   getSkillXp: () => 0,
  },
  direct: async () => ({ success: true }),
 });

 // Ready state (tick > 0): openQuest resolves on tick 5 with zero tick callbacks required.
 const qReady = await openQuest({ session: makeSession(), burst: false, preserveAutoRetaliate: true });
 expect(tick).toBe(5);
 await qReady.dispose();

 // Pre-first-tick state (tick === 0): waits for tick 1 even when fields are populated.
 tick = 0;
 const t0Timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const qFirst = await openQuest({ session: makeSession(), burst: false, preserveAutoRetaliate: true });
  expect(tick).toBe(1);
  await qFirst.dispose();
 } finally {
  clearInterval(t0Timer);
 }

 // Unready state (worldX === 0): waits until a later tick populates worldX and Hitpoints.
 tick = 5;
 worldX = 0;
 hpBase = 0;
 const timer = setInterval(() => {
  tick++;
  if (tick === 7) { worldX = 3222; hpBase = 10; }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const qWait = await openQuest({ session: makeSession(), burst: false, preserveAutoRetaliate: true });
  expect(tick).toBe(7);
  await qWait.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('converse bursts an explicit plan in one write when dialog is open and leaves omitted-plan path intact', async () => {
 const { openQuest } = await import('./quest-lib');
 const root = [...CONTINUE_ROOTS][0]!;
 let tick = 10;
 const callbacks = new Set<() => void>();
 const opcodes: number[] = [];
 const p2s: number[] = [];
 let flushes = 0;
 let pagesLeft = 3;
 const session: any = {
  name: 'ConversePlanBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client: {
   chatModalId: root,
   resumedPauseButton: false,
   dialogInputOpen: false,
   writeOpcode: (op: number) => { opcodes.push(op); },
   out: { p2: (v: number) => { p2s.push(v); } },
   flush: () => { flushes++; },
   getDialogOptions: () => pagesLeft > 0 ? [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }] : [],
  },
  sdk: {
   getState: () => ({
    player: { lifeId: 1, respawnCount: 0, worldX: 3249, worldZ: 3192, level: 0 },
    inventory: [],
    nearbyNpcs: [],
    nearbyLocs: [],
    recentDialogs: [],
    gameMessages: [],
   }),
   getInventory: () => [],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: pagesLeft > 0, isWaiting: false, options: pagesLeft > 0 ? [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }] : [] }),
   getSkill: () => ({ level: 10, baseLevel: 10 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => { pagesLeft = Math.max(0, pagesLeft - 1); if (pagesLeft === 0) session.client.chatModalId = -1; return { success: true }; },
   clickDialogByText: async () => ({ success: true }),
  },
  direct: async () => ({ success: true }),
 };

 const q = await openQuest({ session, burst: true, preserveAutoRetaliate: true });
 const timer = setInterval(() => {
  tick++;
  if (flushes > 0 && pagesLeft > 0) {
   pagesLeft = 0;
   session.client.chatModalId = -1;
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const startTick = tick;
  const ok = await q.converse([], () => !q.dialogOpen(), 10, true, ['R', 'R', 'R']);
  expect(ok).toBe(true);
  expect(opcodes).toHaveLength(3);
  expect(p2s).toEqual([root, root, root]);
  expect(flushes).toBe(1);
  expect(tick - startTick).toBeLessThanOrEqual(1);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talk detects a stalled approach in 2 ticks and skips idle converse waits when a plan closes the modal without ok', async () => {
 const { openQuest } = await import('./quest-lib');
 const root = [...CONTINUE_ROOTS][0]!;
 let tick = 1;
 const callbacks = new Set<() => void>();
 const interactTicks: number[] = [];
 let dialogIsOpen = false;
 let achieved = false;
 let acknowledgedAt = -1;
 let calledAt = -1;
 let modalId = -1;
 const session: any = {
  name: 'TalkTightBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client: {
   get chatModalId() { return modalId; },
   set chatModalId(v: number) { modalId = v; },
   resumedPauseButton: false,
   dialogInputOpen: false,
   writeOpcode: () => {},
   out: { p2: () => {} },
   flush: () => {
    // First plan closes the modal without setting achieved, simulating a mismatched branch.
    dialogIsOpen = false;
    modalId = -1;
   },
   getDialogOptions: () => dialogIsOpen ? [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }] : [],
  },
  sdk: {
   getState: () => ({
    player: { lifeId: 1, respawnCount: 0, worldX: 3210, worldZ: 3221, level: 1 },
    inventory: [],
    nearbyNpcs: [{ index: 1, name: 'Duke Horacio', x: 3211, z: 3221, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
    nearbyLocs: [],
    recentDialogs: [],
    gameMessages: calledAt >= 0 ? [{type: 0, text: 'Omart calls to his associate.', tick: calledAt}]
     : acknowledgedAt < 0 ? [] : [{type: 0, text: 'Looks up', tick: acknowledgedAt}],
   }),
   getInventory: () => [],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: dialogIsOpen, isWaiting: false, options: dialogIsOpen ? [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE }] : [] }),
   getSkill: () => ({ level: 10, baseLevel: 10 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => {
    if (interactTicks.length === 5 && calledAt < 0) calledAt = tick;
    else achieved = true;
    dialogIsOpen = false; modalId = -1;
    return { success: true };
   },
   clickDialogByText: async () => ({ success: true }),
  },
  direct: async (action: any) => {
   if (action?.type === 'interactNpc') {
    interactTicks.push(tick);
    // 1st click stalls (no dialog); 2nd click opens dialog for plan (which closes without ok); 3rd click opens dialog and completes.
    if (interactTicks.length === 4) {
     acknowledgedAt = tick;
    } else if (interactTicks.length >= 2) {
     dialogIsOpen = true;
     modalId = root;
    }
   }
   return { success: true };
  },
 };

 const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
 const timer = setInterval(() => { tick++;
  if (acknowledgedAt >= 0 && tick === acknowledgedAt + 3) achieved = true;
  if (calledAt >= 0 && tick === calledAt + 6) { dialogIsOpen = true; modalId = root; }
  for (const cb of callbacks) cb(); }, 1);
 try {
  await q.talk('duke', /^duke horacio$/i, [], () => achieved, { x: 3212, z: 3220 }, 15, false, ['R', 'R']);
  expect(achieved).toBe(true);
  // Click 1 at t=1 stalls for exactly 2 ticks -> click 2 at t=3 -> plan drains 1 tick (t=4) and closes without ok -> skips 3-tick shut wait -> click 3 at t=4!
  expect(interactTicks).toEqual([1, 3, 4]);
  // Acknowledgement before a delayed page must suppress the two-tick retry.
  achieved = false;
  await q.talk('duke', /^duke horacio$/i, [], () => achieved, { x: 3212, z: 3220 }, 15, false, undefined, /Looks up/);
  expect(achieved).toBe(true);
  expect(interactTicks).toHaveLength(4);
  // Omart closes the dialogue for six ticks after the first page. Another Talk-to restarts it.
  achieved = false;
  await q.talk('omart', /^duke horacio$/i, [], () => achieved, { x: 3212, z: 3220 }, 15, false, undefined, /Omart calls/);
  expect(achieved).toBe(true);
  expect(interactTicks).toHaveLength(5);
  expect(tick).toBeGreaterThanOrEqual(calledAt + 6);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('planFor returns talk-plans.json entries for active QUEST_SCRIPT_ID and respects TALK_PLANS=off', async () => {
 const { openQuest } = await import('./quest-lib');
 const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
 const prevId = handoff.QUEST_SCRIPT_ID;
 const prevEnv = process.env.TALK_PLANS;
 let tick = 1;
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'PlanLookup',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({ player: { lifeId: 1, respawnCount: 0, worldX: 2466, worldZ: 3497, level: 0 }, inventory: [], recentDialogs: [], gameMessages: [] }),
   getInventory: () => [],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
  },
  direct: async () => ({ success: true }),
 };
 try {
  delete process.env.TALK_PLANS;
  handoff.QUEST_SCRIPT_ID = 'quest-mm';
  const q = await openQuest({ session, burst: true, preserveAutoRetaliate: true });
  expect(q.planFor('zooknock')).toHaveLength(55);
  expect(q.planFor('dentures')).toEqual(['R', 2461]);
  expect(q.planFor('nonexistent label')).toBeUndefined();
  await q.dispose();

  process.env.TALK_PLANS = 'off';
  const qOff = await openQuest({ session, burst: true, preserveAutoRetaliate: true });
  expect(qOff.planFor('zooknock')).toBeUndefined();
  await qOff.dispose();
 } finally {
  handoff.QUEST_SCRIPT_ID = prevId;
  if (prevEnv === undefined) delete process.env.TALK_PLANS; else process.env.TALK_PLANS = prevEnv;
 }
});

test('resolveQuestFood prefers listed foods with fallback unless strictFood or empty, while honoring reserves', async () => {
 const { openQuest, resolveQuestFood } = await import('./quest-lib');
 const fallback = resolveQuestFood([379]);
 expect(fallback[0]).toBe(379);
 expect(fallback).toContain(333);
 expect(fallback).toContain(1891);
 expect(fallback).toContain(3144);
 expect(new Set(fallback).size).toBe(fallback.length);
 expect(resolveQuestFood([379], true)).toEqual([379]);
 expect(resolveQuestFood([])).toEqual([]);

 const eat = (id: number, slot: number) => ({ id, slot, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
 const runSustain = async (opts: { strictFood?: boolean; inventory: any[]; reservedFood?: Record<number, number>; questReserved?: Record<number, number> }) => {
  let tick = 1;
  const callbacks = new Set<() => void>();
  let inv = opts.inventory.map(i => ({ ...i }));
  let hp = 40;
  const eaten: number[] = [];
  const session: any = {
   name: 'FoodFallback',
   questReserved: opts.questReserved,
   tick: () => tick,
   ended: new Promise(() => {}),
   onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
   sdk: {
    getState: () => ({
     player: { lifeId: 1, respawnCount: 0, worldX: 3200, worldZ: 3200, level: 0 },
     skills: [{ name: 'Hitpoints', level: hp, baseLevel: 80 }],
     inventory: inv.map(i => ({ ...i })),
     recentDialogs: [],
     gameMessages: [],
    }),
    getInventory: () => inv.map(i => ({ ...i })),
    getEquipment: () => [],
    getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
    getSkill: (n: string) => n === 'Hitpoints' ? { level: hp, baseLevel: 80 } : { level: 99, baseLevel: 99 },
    getSkillXp: () => 0,
   },
   direct: async (a: any) => {
    if (a.type === 'useInventoryItem') {
     const item = inv.find(i => i.slot === a.slot);
     if (item) {
      eaten.push(item.id);
      inv = inv.filter(i => i.slot !== a.slot);
      hp += 7;
     }
    }
    return { success: true };
   },
  };
  const q = await openQuest({
   session,
   food: [379],
   strictFood: opts.strictFood,
   eatAt: 60,
   reservedFood: opts.reservedFood,
   burst: false,
   preserveAutoRetaliate: true,
  });
  const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
  try {
   await q.waitTicks(4);
   await q.dispose();
  } finally {
   clearInterval(timer);
  }
  return eaten;
 };

 // Ironman carrying bread (reserved), trout (questReserved) and salmon (unreserved) eats only salmon.
 const eatenFallback = await runSustain({
  inventory: [eat(2309, 0), eat(333, 1), eat(329, 2)],
  reservedFood: { 2309: 1 },
  questReserved: { 333: 1 },
 });
 expect(eatenFallback).toEqual([329]);

 // strictFood keeps exact-only [379] behavior and leaves non-379 food untouched.
 const eatenStrict = await runSustain({
  strictFood: true,
  inventory: [eat(333, 0), eat(329, 1)],
 });
 expect(eatenStrict).toEqual([]);
});

test('wildernessThreat triggers protective prayer and escape for approaching attackable non-fleet players', async () => {
 const { openQuest, createWildernessThreatWatch } = await import('./quest-lib');
 let tick = 1;
 const callbacks = new Set<() => void>();
 const actions: any[] = [];
 let player = { lifeId: 1, respawnCount: 0, worldX: 3239, worldZ: 3605, level: 0, combatLevel: 60, index: 1 };
 let nearbyPlayers: any[] = [];
 let activePrayers = Array(18).fill(false);
 const client: any = {
  selfSlot: 1,
  localPlayer: {},
  playerIds: [1, 2],
  playerCount: 2,
  players: [
   null,
   { name: 'QuestBot', combatLevel: 60 },
   { name: 'RivalPker', combatLevel: 62, headicons: 0, appearance: [0, 0, 0, 0x200 + 1387] },
  ],
 };
 const session: any = {
  name: 'QuestBot',
  client,
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    tick,
    player,
    skills: [{ name: 'Hitpoints', level: 60, baseLevel: 60 }, { name: 'Prayer', level: 43, baseLevel: 43 }],
    prayers: { prayerPoints: 40, activePrayers },
    inventory: [{ id: 379, slot: 0, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
    nearbyPlayers,
    nearbyNpcs: [],
    recentDialogs: [],
    gameMessages: [],
   }),
   getInventory: () => [{ id: 379, slot: 0, count: 1 }],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
   getSkill: (n: string) => n === 'Prayer' ? { level: 43, baseLevel: 43 } : { level: 60, baseLevel: 60 },
   getSkillXp: () => 0,
  },
  direct: async (a: any) => {
   actions.push(a);
   if (a.type === 'togglePrayer') activePrayers[a.prayerIndex] = !activePrayers[a.prayerIndex];
   if (a.type === 'walkTo') player = { ...player, worldX: a.x, worldZ: a.z };
   return { success: true };
  },
 };

 // Fleet friend and out-of-combat-bracket players do not trigger threat.
 const watch = createWildernessThreatWatch(session, { friends: new Set(['fleetpal']) });
 nearbyPlayers = [
  { index: 2, name: 'FleetPal', combatLevel: 60, x: 3239, z: 3607, combatTargetType: 'player', combatTargetIndex: 1 },
  { index: 3, name: 'Level3', combatLevel: 3, x: 3239, z: 3607, combatTargetType: 'none', combatTargetIndex: -1 },
 ];
 expect(watch.check()).toEqual([]);

 // Attackable non-fleet player approaching/targeting in Wildy 11 triggers prayer (Protect from Magic 12 for staff of fire 1387) and immediate retreat.
 nearbyPlayers = [{ index: 2, name: 'RivalPker', combatLevel: 62, x: 3239, z: 3608, combatTargetType: 'player', combatTargetIndex: 1 }];
 const prevPrayerEnv = process.env.PRAYER_GUARD;
 process.env.PRAYER_GUARD = '0';
 try {
  const q = await openQuest({
   session,
   burst: false,
   preserveAutoRetaliate: true,
   wildernessThreat: true,
   threatFriends: new Set(['fleetpal']),
  });
  const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
  try {
   await expect(q.waitTicks(4)).rejects.toThrow(/wilderness threat RivalPker/);
   expect(actions.some(a => a.type === 'togglePrayer' && a.prayerIndex === 12)).toBe(true);
   expect(actions.some(a => a.type === 'walkTo')).toBe(true);
  } finally {
   clearInterval(timer);
   await q.dispose();
  }
 } finally {
  if (prevPrayerEnv === undefined) delete process.env.PRAYER_GUARD; else process.env.PRAYER_GUARD = prevPrayerEnv;
 }
});


test('wildernessThreat keeps walking past an unarmed single-way attacker with the protect prayer up', async () => {
 const { openQuest, createWildernessThreatWatch } = await import('./quest-lib');
 let tick = 1;
 const callbacks = new Set<() => void>();
 const actions: any[] = [];
 let player = { lifeId: 1, respawnCount: 0, worldX: 3239, worldZ: 3605, level: 0, combatLevel: 60, index: 1 };
 let nearbyPlayers: any[] = [];
 let activePrayers = Array(18).fill(false);
 const client: any = {
  selfSlot: 1,
  localPlayer: {},
  playerIds: [1, 2],
  playerCount: 2,
  players: [
   null,
   { name: 'QuestBot', combatLevel: 60 },
   { name: 'RivalPker', combatLevel: 62, headicons: 0, appearance: [0, 0, 0, 0] },
  ],
 };
 const session: any = {
  name: 'QuestBot',
  client,
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    tick,
    player,
    skills: [{ name: 'Hitpoints', level: 60, baseLevel: 60 }, { name: 'Prayer', level: 43, baseLevel: 43 }],
    prayers: { prayerPoints: 40, activePrayers },
    inventory: [{ id: 379, slot: 0, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
    nearbyPlayers,
    nearbyNpcs: [],
    recentDialogs: [],
    gameMessages: [],
   }),
   getInventory: () => [{ id: 379, slot: 0, count: 1 }],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
   getSkill: (n: string) => n === 'Prayer' ? { level: 43, baseLevel: 43 } : { level: 60, baseLevel: 60 },
   getSkillXp: () => 0,
  },
  direct: async (a: any) => {
   actions.push(a);
   if (a.type === 'togglePrayer') activePrayers[a.prayerIndex] = !activePrayers[a.prayerIndex];
   if (a.type === 'walkTo') player = { ...player, worldX: a.x, worldZ: a.z };
   return { success: true };
  },
 };

 // Fleet friend and out-of-combat-bracket players do not trigger threat.
 const watch = createWildernessThreatWatch(session, { friends: new Set(['fleetpal']) });
 nearbyPlayers = [
  { index: 2, name: 'FleetPal', combatLevel: 60, x: 3239, z: 3607, combatTargetType: 'player', combatTargetIndex: 1 },
  { index: 3, name: 'Level3', combatLevel: 3, x: 3239, z: 3607, combatTargetType: 'none', combatTargetIndex: -1 },
 ];
 expect(watch.check()).toEqual([]);

 // Attackable non-fleet player approaching/targeting in Wildy 11 triggers prayer (Protect from Magic 12 for staff of fire 1387) and immediate retreat.
 nearbyPlayers = [{ index: 2, name: 'RivalPker', combatLevel: 62, x: 3239, z: 3608, combatTargetType: 'player', combatTargetIndex: 1 }];
 const prevPrayerEnv = process.env.PRAYER_GUARD;
 process.env.PRAYER_GUARD = '0';
 try {
  const q = await openQuest({
   session,
   burst: false,
   preserveAutoRetaliate: true,
   wildernessThreat: true,
   threatFriends: new Set(['fleetpal']),
  });
  const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
  try {
   await q.waitTicks(4);
   expect(actions.some(a => a.type === 'togglePrayer' && a.prayerIndex === 14)).toBe(true);
   expect(actions.some(a => a.type === 'walkTo')).toBe(false);
  } finally {
   clearInterval(timer);
   await q.dispose();
  }
 } finally {
  if (prevPrayerEnv === undefined) delete process.env.PRAYER_GUARD; else process.env.PRAYER_GUARD = prevPrayerEnv;
 }
});


test('questRetryLine names the retry kind, step label, attempt, tick and tile', async () => {
    const { questRetryLine } = await import('./quest-lib');
    expect(questRetryLine('talk', 'curator', 2, 4810, '3257,3449,0')).toBe(
        'QUEST_RETRY {"kind":"talk","label":"curator","attempt":2,"tick":4810,"at":"3257,3449,0"}',
    );
});

test('every quest retry is counted through noteRetry, so each one prints a QUEST_RETRY line', async () => {
    const src = await Bun.file(new URL('./quest-lib.ts', import.meta.url)).text();
    expect(src.match(/stats\.retries\+\+/g)?.length).toBe(1);
    expect([...src.matchAll(/noteRetry\('(step|talk|walk)'/g)].map(m => m[1]).sort()).toEqual(['step', 'step', 'talk', 'walk']);
    expect(src.slice(src.indexOf('await castUntilLanded('))).toContain("if (attempt) noteRetry('step', label, attempt)");
});

test('a quest walk passes unarmed single-way attackers and leaves for weapons, multi-way, unread worn items, spells and half hp', async () => {
 const { wildyRetreatReason } = await import('./quest-lib');
 const threat = (o: { name?: string; weapon?: number; multi?: boolean; targeting?: boolean; last?: 'melee' | 'magic' | 'ranged' } = {}): any => ({
  record: { name: o.name ?? 'Puncher', combat: 90, wild: 14, multi: o.multi ?? false, worn: o.weapon === undefined ? {} : { weapon: o.weapon },
   targeting: o.targeting ? 'HaggisIron' : null, lastAttack: o.last ? { style: o.last, tick: 1 } : null, nearest: { dist: 2 } },
  style: 'melee', cover: 'melee', by: 'weapon', canHit: ['HaggisIron'], dangerous: true,
 });
 const me = { hp: 76, maxHp: 76, multi: false };
 const known = () => true;
 // Live HaggisIron left Merlin's Crystal for Nickzenith (cb 119, melee) at Wilderness 14 with 99 of 99 hp.
 expect(wildyRetreatReason([threat({ targeting: true })], me, known)).toBeNull();
 expect(wildyRetreatReason([threat(), threat({ name: 'Puncher2', targeting: true })], me, known)).toBeNull();
 expect(wildyRetreatReason([], me, known)).toBeNull();
 expect(wildyRetreatReason([threat({ weapon: 1333 })], me, known)).toMatch(/armed 1333/);
 // The Chaos Temple and the walk to it from Varrock are multi-way (isMulti at 3239,3608 and 3243,3530).
 expect(wildyRetreatReason([threat({ multi: true, targeting: true })], { ...me, multi: true }, known)).toBeNull();
 expect(wildyRetreatReason([threat({ multi: true }), threat({ name: 'Puncher2', multi: true })], me, known)).toMatch(/2 players on multi-way ground/);
 expect(wildyRetreatReason([threat(), threat({ name: 'Puncher2' })], { ...me, multi: true }, known)).toMatch(/multi-way/);
 expect(wildyRetreatReason([threat()], me, () => false)).toMatch(/worn items unread/);
 expect(wildyRetreatReason([threat({ last: 'magic' })], me, known)).toMatch(/attacks with magic/);
 expect(wildyRetreatReason([threat({ targeting: true })], { ...me, hp: 38 }, known)).toMatch(/hp 38 of 76/);
 expect(wildyRetreatReason([threat()], { ...me, hp: 38 }, known)).toBeNull();
});

test.each(['fresh', 'stale', 'refused'])('a step clicks only an actionable message page with one send and no retry (%s)', async mode => {
 const { openQuest } = await import('./quest-lib');
 // The Witch's House pot (quest_ball.rs2:7-8): the message opens the tick after the click, the key comes the tick
 // after the message is clicked. Route run 50062386793 clicked it 10 ticks late and sent the pot a second time.
 let tick = 0, sends = 0, openAt = Infinity, keyAt = Infinity;
 const clicks: number[] = [];
 const callbacks = new Set<() => void>();
 // Hetty leaves a continue page on screen until the next state. A dispatched loc replaces it,
 // a locally refused loc leaves it actionable. A fresh page can appear on the very next tick.
 const page = () => (mode !== 'fresh' || tick >= openAt) && keyAt === Infinity;
 const session: any = {
  name: 'PotBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { worldX: 2899, worldZ: 3474, level: 0, hp: 50, maxHp: 50, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, xp: 101333 }],
    inventory: tick >= keyAt ? [{ id: 2409, name: 'Door key', count: 1, slot: 0 }] : [],
    equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], gameMessages: [], varps: {},
    dialog: { isOpen: page(), text: '', options: [] },
   }),
   getInventory: () => (tick >= keyAt ? [{ id: 2409, name: 'Door key', count: 1, slot: 0 }] : []),
   getDialog: () => (page()
    ? { isOpen: true, isWaiting: false, options: [{ index: 1, text: 'Click here to continue', componentId: 972, buttonType: 6 }] }
    : { isOpen: false, isWaiting: false, options: [] }),
   getSkill: () => ({ level: 50, baseLevel: 50 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => {
    clicks.push(tick);
    if (page() && tick >= openAt) keyAt = tick + 1;
    return { success: true };
   },
  },
  direct: async () => ({ success: mode !== 'refused' }),
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  const start = tick;
  await q.step('pot', () => {
   sends++;
   openAt = mode === 'refused' ? tick : tick + 1;
   if (mode !== 'fresh') return q.opLoc({ id: 2024, x: 2967, z: 3205 });
  }, () => tick >= keyAt, 10, 4);
  expect(sends).toBe(1);
  expect(clicks).toEqual([openAt]);
  expect(tick - start).toBeLessThan(8);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('a step opens the shut door in front of a loc that the client clicked without a route', async () => {
 const { openQuest } = await import('./quest-lib');
 // Creature of Fenkenstrain, hosted run 52683589079 seed 9: the client reported success with data.routed false for the
 // stairwell door behind the shut hall door, and each retry sent the same click.
 let tick = 0, hallOpen = false, stairsOpen = false;
 const sent: string[] = [];
 const callbacks = new Set<() => void>();
 const shut = (x: number, reachable: boolean) => ({ id: 1530, name: 'Door', x, z: 3555, level: 0, distance: 3545 - x, reachable, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] });
 const session: any = {
  name: 'DoorBot',
  tick: () => tick,
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  onMessage: () => () => {},
  dispose: async () => {},
  client: { var: [] },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { worldX: 3545, worldZ: 3555, level: 0, hp: 50, maxHp: 50, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, xp: 101333 }],
    inventory: [], equipment: [], nearbyNpcs: [], groundItems: [], gameMessages: [], varps: {},
    nearbyLocs: [...(hallOpen ? [] : [shut(3545, true)]), ...(stairsOpen ? [] : [shut(3540, hallOpen)])],
    dialog: { isOpen: false, text: '', options: [] },
   }),
   getInventory: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
   getSkill: () => ({ level: 50, baseLevel: 50 }),
   getSkillXp: () => 0,
  },
  direct: async (a: any) => {
   if (a.type === 'interactLoc') sent.push(`${a.x}`);
   const routed = a.x === 3545 || hallOpen;
   if (a.x === 3545) hallOpen = true;
   else if (routed) stairsOpen = true;
   return { success: true, data: { routed } };
  },
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  await q.step('stairwell door', () => q.opLoc({ id: 1530, x: 3540, z: 3555 }), () => stairsOpen, 6, 3);
  expect(sent).toEqual(['3540', '3545', '3540']);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('a step sends again at once after "I can\'t reach that!", not at the end of its wait', async () => {
 const { openQuest } = await import('./quest-lib');
 // Tourist Trap, Ana in the mine cart (route chain 50226565062): the use sent in the last tick of the walk got "I can't
 // reach that!" and no opFeedback count; the step waited 11 of its 12 ticks, then the same send worked.
 let tick = 0, sends = 0, doneAt = Infinity, unreachedAt = -1, resentAt = -1;
 const messages: { type: number; text: string; tick: number; observationId: number }[] = [];
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'CartBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { worldX: 3319, worldZ: 9431, level: 0, hp: 50, maxHp: 50, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, xp: 101333 }],
    inventory: [], equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], varps: {},
    gameMessages: messages.filter(m => m.tick <= tick),
    dialog: { isOpen: false, text: '', options: [] },
   }),
   getInventory: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
   getSkill: () => ({ level: 50, baseLevel: 50 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async () => ({ success: true }),
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  const start = tick;
  await q.step('ana in cart', () => {
   sends++;
   if (sends === 1) { unreachedAt = tick + 2; messages.push({ type: 0, text: "I can't reach that!", tick: unreachedAt, observationId: 1 }); }
   else { resentAt = tick; doneAt = tick + 1; }
  }, () => tick >= doneAt, 12, 3);
  expect(sends).toBe(2);
  expect(tick - start).toBeLessThan(9);
  // The message ends the op: the step sends again on the state that shows it, not 2 ticks later.
  expect(resentAt - unreachedAt).toBeLessThanOrEqual(1);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('a step opens the shut door before a loc that has no route, on its second try', async () => {
 const { openQuest } = await import('./quest-lib');
 // Hazeel Cult at stage 7 (bench run 51802175532): the stairs stood behind the shut door of the sitting room, and each of
 // the four tries clicked them without a route. The door of the next room is nearer to the stairs, but it has no route.
 let tick = 0, open = false, up = false;
 const clicks: number[] = [];
 const callbacks = new Set<() => void>();
 const door = (id: number, x: number, z: number, reachable: boolean) => ({ id, name: 'Door', x, z, distance: 2, reachable, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] });
 const stairs = { id: 1722, name: 'Staircase', x: 2568, z: 3268, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] };
 const session: any = {
  name: 'HallBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { worldX: 2567, worldZ: 3269, level: up ? 1 : 0, hp: 50, maxHp: 50, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, xp: 101333 }],
    inventory: [], equipment: [], nearbyNpcs: [], groundItems: [], varps: {}, gameMessages: [],
    nearbyLocs: [stairs, door(31, 2570, 3270, false), ...(open ? [] : [door(32, 2567, 3271, true)])],
    dialog: { isOpen: false, text: '', options: [] },
   }),
   getInventory: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
   getSkill: () => ({ level: 50, baseLevel: 50 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async (a: any) => {
   if (a.type !== 'interactLoc') return { success: true };
   clicks.push(a.locId);
   if (a.locId === 32) { open = true; return { success: true }; }
   if (!open) return { success: false, reason: 'cant_reach', message: 'Failed to interact with location: cant_reach' };
   up = true;
   return { success: true };
  },
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  await q.climb('house stairs', () => stairs, /climb-up/i, () => q.lvl() === 1);
  expect(clicks.filter(id => id === 32)).toEqual([32]);
  expect(clicks).not.toContain(31);
  expect(clicks[0]).toBe(1722);
  expect(clicks.at(-1)).toBe(1722);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('the Waterfall step and the Gnome Stronghold gate end their wait on "I can\'t reach that!"', () => {
 const { readFileSync } = require('node:fs') as typeof import('node:fs');
 const { join } = require('node:path') as typeof import('node:path');
 // Route chain 50226565062: the Hadley stairs waited 19 ticks and the Stronghold gate 14 after the message, each seed.
 const waterfall = readFileSync(join(import.meta.dir, 'waterfall.ts'), 'utf8');
 const step = waterfall.slice(waterfall.indexOf('const step = async'), waterfall.indexOf('const converse = async'));
 expect(step).toContain('|| unreached(), { timeoutTicks:');
 expect(step).toContain('if ((lastEat > sentAt || unreached()) && !died && resends < 15) {');
 const barcrawl = readFileSync(join(import.meta.dir, 'quest-barcrawl.ts'), 'utf8');
 const gate = barcrawl.slice(barcrawl.indexOf('const gate = async'), barcrawl.indexOf('const treeDoor = async'));
 expect(gate).toContain("q.msgCount(/can't reach that/i) > unreached0, 10);");
 expect(gate).toContain("if (!through() && !q.dialogOpen() && q.msgCount(/can't reach that/i) > unreached0) { await q.waitTicks(1); continue; }");
});

test('refusal() sees a send the server refused: an opFeedback count or "I can\'t reach that!"', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 0, rejected = 5938;
 const messages: { type: number; text: string; tick: number; observationId: number }[] = [];
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'NarnodeBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { worldX: 2465, worldZ: 3493, level: 0, hp: 50, maxHp: 50, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, xp: 101333 }],
    inventory: [], equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], varps: {},
    gameMessages: messages.filter(m => m.tick <= tick),
    dialog: { isOpen: false, text: '', options: [] },
    opFeedback: { opRejectedCount: rejected },
   }),
   getInventory: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
   getSkill: () => ({ level: 50, baseLevel: 50 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async () => ({ success: true }),
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  // Route chain 50247987017, the Grand Tree: the Talk-to sent in the tick the tree door let the player in raised
  // opRejectedCount 5938 -> 5940 one tick later, and no page opened.
  const byCount = q.refusal();
  expect(byCount()).toBe(false);
  rejected += 2;
  expect(byCount()).toBe(true);
  const byMessage = q.refusal();
  expect(byMessage()).toBe(false);
  messages.push({ type: 0, text: "I can't reach that!", tick, observationId: 1 });
  await q.waitTicks(1);
  expect(byMessage()).toBe(true);
  // A refusal taken after the refused send does not see it.
  expect(q.refusal()()).toBe(false);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('a lapsed Talk-to retries after three stationary ticks and respects an active script', async () => {
 const { talkLapse } = await import('./quest-lib');
 let tick = 5, worldX = 2465, delayed = false, animId = -1;
 const lapsed = talkLapse(() => tick, () => ({worldX, worldZ: 3495, delayed, animId}));
 tick = 7;
 expect(lapsed()).toBe(false);
 worldX++;
 expect(lapsed()).toBe(false);
 tick = 9;
 expect(lapsed()).toBe(false);
 tick = 10;
 delayed = true;
 expect(lapsed()).toBe(false);
 delayed = false;
 animId = 828;
 expect(lapsed()).toBe(false);
 animId = -1;
 expect(lapsed()).toBe(true);
});

test('the Grand Tree and Monkey Madness talk loops end their 20-tick wait on a refused Talk-to', () => {
 const { readFileSync } = require('node:fs') as typeof import('node:fs');
 const { join } = require('node:path') as typeof import('node:path');
 // Route chain 50247987017: King Narnode, 20 ticks after a refused Talk-to on every seed, in both rows.
 for (const [file, from, to] of [['quest-grandtree.ts', 'const talkOnce = async', 'if (!ok()) await q.fail(`talk ${label}`);'], ['quest-mm.ts', 'const until = q.T() + TALK_PAGE_TICKS;', 'if (i === 0 && q.dialogOpen()) {']] as const) {
  const src = readFileSync(join(import.meta.dir, file), 'utf8');
  const loop = src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
  expect(loop).toContain('const refused = q.refusal();');
  expect(loop).toContain('const lapsed = talkLapse(q.T, () => q.st()?.player);');
  expect(loop).toContain('await q.waitUntil(() => q.dialogOpen() || ok() || refused() || lapsed(), 20);');
  expect(loop.indexOf('const refused = q.refusal();')).toBeLessThan(loop.indexOf('await q.talkTo('));
 }
});

test('spareSlots drops the copies of a kept item past its cap, and every item not kept', () => {
    // Route chain 50252742357 seed 7 (Dig Site): workman picks gave 9 brushes (670), 4 gloves (1059) and 4 ropes (954).
    const inv = [
        { id: 670, slot: 0 }, { id: 954, slot: 1 }, { id: 1059, slot: 2 }, { id: 952, slot: 3 },
        { id: 670, slot: 4 }, { id: 954, slot: 5 }, { id: 954, slot: 6 }, { id: 1059, slot: 7 }, { id: 995, slot: 8 },
    ];
    const keep = new Set([670, 954, 1059, 995]);
    expect(spareSlots(inv, keep, { 670: 1, 1059: 1, 954: 2 })).toEqual([3, 4, 6, 7]);
    // With no cap every kept copy stays: the pack filled this way.
    expect(spareSlots(inv, keep)).toEqual([3]);
    // The first copies in slot order stay, whatever order the list has.
    expect(spareSlots([...inv].reverse(), keep, { 670: 1 })).toEqual([3, 4]);
});

test('the Dig Site drop leaves the items the account held at the start', () => {
    // Live HaggisAgain plan-25-dig-site: knife 946, log 1511, fly fishing rod 309 and feathers 314 held at the start.
    const own = ownItems([{ id: 946 }, { id: 1511 }, { id: 995 }, { id: 309 }, { id: 314 }, { id: 526 }], new Set([526, 687]));
    expect([...own]).toEqual([946, 1511, 995, 309, 314]);
    const pack = [946, 1511, 995, 309, 314, 526, 687, 676].map((id, slot) => ({ id, slot }));
    expect(spareSlots(pack, new Set([676, 995, ...own]))).toEqual([5, 6]);
});

test('the Dig Site drop caps the brush, gloves and ropes a workman gives, and the boots a dig finds', () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const src = readFileSync(resolve(import.meta.dir, 'quest-dig.ts'), 'utf8');
    expect(src).toContain('const KEEP_MAX: Record<number, number> = { [ITEM.brush]: 1, [ITEM.gloves]: 1, [ITEM.boots]: 1, [ITEM.rope]: 2 };');
    // Route chain 50379890971 seed 7, DIGS 120: the pack at 28 items, 15 of them leather boots (1061).
    const ids = [954, 954, 590, 556, 676, 1061, 1755, 995, 703, 233, 677, 669, 1061, 1061, 1061, 1061, 973, 1061, 1061, 1061, 670, 1061, 1061, 1061, 1061, 1061, 1061, 1061];
    const inv = ids.map((id, slot) => ({ id, slot }));
    const keep = new Set([954, 590, 556, 676, 1061, 1755, 995, 703, 233, 677, 669, 973, 670]);
    expect(spareSlots(inv, keep, { 670: 1, 1059: 1, 954: 2 })).toEqual([]);
    expect(spareSlots(inv, keep, { 670: 1, 1059: 1, 1061: 1, 954: 2 }).length).toBe(14);
    expect(src).toContain('const dropJunk = async (keepFree = 4, most = KEEP_MAX)');
    expect(src).toContain('for (const slot of spareSlots(q.inv(), new Set([...KEEP, ...own]), most))');
});

test('talk returns on the state before a plan last batch reaches the server (route chain 50268828597 seed 7, Mizgog t487-490)', async () => {
    const { planLastBatchNext } = await import('./quest-lib');
    // 12 tokens sent on state 487 drain in 3 batches, in ticks 488-490: the early return is on state 489.
    expect([487, 488, 489, 490].map(t => planLastBatchNext(t, 487, 3))).toEqual([false, false, true, false]);
    // A plan of one batch has no early return.
    expect(planLastBatchNext(487, 487, 1)).toBe(false);
});

test('killSettled ends a kill on 0 hitpoints, on the target leaving view, or on an attack that did not land', () => {
 const st = (npcs: { index: number; hp?: number | null }[], inCombat: boolean) => ({ nearbyNpcs: npcs, player: { combat: { inCombat } } });
 // Route chain 50284592498 seed 8, Lumbridge chickens: the attack goes out at 13725.
 expect(killSettled(st([{ index: 2919, hp: null }], true), 2919, 13725, 13726)).toBe(false);
 expect(killSettled(st([{ index: 2919, hp: 1 }], true), 2919, 13725, 13727)).toBe(false);
 expect(killSettled(st([{ index: 2919, hp: 0 }], true), 2919, 13725, 13727)).toBe(true);
 expect(killSettled(st([], false), 2919, 13725, 13728)).toBe(true);
 // Out of combat with the chicken alive and unhit: the attack did not land (13730, not the 10-tick bound at 13735).
 expect(killSettled(st([{ index: 2919, hp: null }], false), 2919, 13725, 13726)).toBe(false);
 expect(killSettled(st([{ index: 2919, hp: null }], false), 2919, 13725, 13730)).toBe(true);
});

test('sendUntil sends again 2 ticks after a refused op, not at the end of its bound (route chain 50304550294 seed 8, Shilo fissure candle)', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 0, rejected = 0, sends = 0, usedAt = -1;
 const callbacks = new Set<() => void>();
 const state = () => ({
  inGame: true,
  player: { worldX: 2922, worldZ: 2998, level: 0, hp: 50, maxHp: 50, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, xp: 101333 }],
  inventory: [], equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], gameMessages: [], varps: {},
  dialog: { isOpen: false, text: '', options: [] },
  opFeedback: { opRejectedCount: rejected },
 });
 const session: any = {
  name: 'FissureBot', tick: () => tick, ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: { getState: state, getInventory: () => [], getDialog: () => ({ isOpen: false }), getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0, sendClickDialog: async () => ({ success: true }) },
  // The first use lands inside the dig script's last p_delay: the engine drops it with UNSET_MAP_FLAG.
  direct: async () => { sends++; if (sends === 1) rejected++; else usedAt = tick + 1; return { success: true }; },
 };
 const timer = setInterval(() => { tick++; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  const used = () => usedAt >= 0 && tick >= usedAt;
  const t0 = tick;
  await q.sendUntil(() => session.direct({ type: 'useItemOnLoc' }), (refused, left) => q.waitUntil(() => used() || refused(), left()), used, 15);
  expect(sends).toBe(2);
  expect(used()).toBe(true);
  expect(tick - t0).toBeLessThan(8);
  // With no refusal the op is sent once and the bound is the wait.
  sends = 1; usedAt = -1;
  const t1 = tick;
  await q.sendUntil(() => { sends++; usedAt = tick + 3; }, (refused, left) => q.waitUntil(() => used() || refused(), left()), used, 15);
  expect(sends).toBe(2);
  expect(tick - t1).toBeLessThan(8);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

// Goblin Diplomacy, route chain 50378174471 seed 8. The last batch drains while the SDK still reports an open page.
test('a talk after a talk plan returns early clicks the npc on that tick, not into the old page', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 0;
 const callbacks = new Set<() => void>();
 const talks: { npc: number; click: number; openAt: number; closeAt: number }[] = [];
 const open = () => talks.some(t => t.openAt <= tick && tick < t.closeAt);
 let current: (typeof talks)[number] | undefined, pending = 0;
 const npcs = [1, 2].map(index => ({ index, name: index === 1 ? 'General Wartface' : 'General Bentnoze', x: 2958, z: 3510, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }));
 const client: any = {
  chatModalId: -1,
  writeOpcode: () => { pending++; },
  out: { p1: () => {}, p2: () => {} },
  flush: () => { if (current && pending) current.closeAt = tick + Math.ceil(pending / 5); pending = 0; },
 };
 const state = () => ({
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: 2958, worldZ: 3509, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
  inventory: [], equipment: [], nearbyNpcs: npcs, nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
 });
 const page = () => ({ isOpen: open(), isWaiting: false, text: '', options: open() ? [{ index: 1, text: 'Click here to continue', componentId: 4886 }] : [], allComponents: [] });
 const session: any = {
  name: 'TalkEarlyBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: state,
   getInventory: () => [],
   getDialog: page,
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') { current = { npc: a.npcIndex, click: tick, openAt: tick + 1, closeAt: Infinity }; talks.push(current); }
   return { success: true };
  },
 };
 const timer = setInterval(() => { tick++; client.chatModalId = open() ? 4882 : -1; for (const cb of callbacks) cb(); }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  const R = ['R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
  await q.talk('wartface 2', /wartface/i, [], () => talks.length >= 1 && tick >= talks[0]!.openAt, { x: 2958, z: 3509 }, 15, false, R);
  const early = tick;
  await q.talk('bentnoze', /bentnoze/i, [], () => talks.some(t => t.npc === 2 && tick >= t.openAt), { x: 2958, z: 3509 }, 15, true, R);
  const second = talks.find(t => t.npc === 2);
  expect(talks[0]!.closeAt - talks[0]!.openAt).toBeGreaterThan(1);
  expect(early).toBe(talks[0]!.closeAt - 1);
  expect(talks).toHaveLength(2);
  expect(second?.click).toBe(early);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talk waits through a delayed sailing cutscene modal without re-clicking the NPC', async () => {
 // Run 50670547089 s7: Monk of Entrana (3043,3236 & 2836,3335) and Ardougne sailor (2675,3276) open ship_journey
 // (mainModalId=3281) and p_delay(13) after chatbox closes; talkTurns aborted converse after 3 ticks and sent 6-7
 // refused OpNpc|delayed packets during the voyage.
 const { openQuest } = await import('./quest-lib');
 let tick = 0;
 let arrived = false;
 let sailEnd = -1;
 const callbacks = new Set<() => void>();
 let talkClicks = 0;
 let dialogOpen = false;
 let arrivalDialog = false;
 const npc = { index: 5, name: 'Monk of Entrana', x: 3044, z: 3236, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] };
 const client: any = {
  chatModalId: -1,
  mainModalId: -1,
  writeOpcode: () => {},
  out: { p1: () => {}, p2: () => {} },
  flush: () => {},
 };
 const state = () => ({
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: arrived ? 2834 : 3043, worldZ: arrived ? 3331 : 3236, level: arrived ? 1 : 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
  inventory: [], equipment: [], nearbyNpcs: [npc], nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
 });
 const page = () => ({
  isOpen: dialogOpen,
  isWaiting: false,
  text: arrivalDialog ? 'The ship arrives at Entrana.' : 'Ready to sail?',
  options: dialogOpen ? [{ index: 0, text: 'Click here to continue', componentId: 4886 }] : [],
  allComponents: [],
 });
 const session: any = {
  name: 'SailCutsceneBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: state,
   getInventory: () => [],
   getDialog: page,
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => {
    if (arrivalDialog) {
     dialogOpen = false;
     client.chatModalId = -1;
     arrivalDialog = false;
    } else if (dialogOpen) {
     // Last dialogue continue starts ship_journey (3281) for 10 ticks.
     dialogOpen = false;
     client.chatModalId = -1;
     client.mainModalId = 3281;
     sailEnd = tick + 10;
    }
    return { success: true };
   },
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') {
    talkClicks++;
    if (client.mainModalId === -1 && !arrived) {
     dialogOpen = true;
     client.chatModalId = 4882;
    }
   }
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  if (sailEnd > 0 && tick === sailEnd) {
   client.mainModalId = -1;
   arrived = true;
   arrivalDialog = true;
   dialogOpen = true;
   client.chatModalId = 4882;
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  await q.talk('sail entrana', /monk of entrana/i, [], () => arrived, { x: 3043, z: 3236 }, 30, false);
  expect(arrived).toBe(true);
  expect(talkClicks).toBe(1);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talk clicks the NPC and waits for its fresh dialog before sending a plan when a stale dialog is already open', async () => {
 // Run 50670547089 s7: bravek 2 (t=38027), rantz cooked (t=52152), edmond pull (t=37819), ted (t=37892),
 // and Observatory bronze/glass/lens entered q.talk while a prior stopOpen/mesbox/closeModal dialog was still
 // open; talkTurns skipped talkTo and blasted the full talk plan into the stale dialog.
 const { openQuest } = await import('./quest-lib');
 let tick = 1, activeDialog: 'stale' | 'closed' | 'fresh' = 'stale';
 let pendingClickAt = -1, talkClicks = 0, stalePlanPackets = 0, freshPlanPackets = 0;
 let hasWarrant = false;
 const callbacks = new Set<() => void>();
 const client: any = {
  chatModalId: 356,
  mainModalId: -1,
  writeOpcode: () => {
   if (activeDialog === 'fresh') freshPlanPackets++;
   else stalePlanPackets++;
  },
  out: { p1: () => {}, p2: () => {} },
  flush: () => { if (freshPlanPackets >= 3) { hasWarrant = true; activeDialog = 'closed'; client.chatModalId = -1; } },
 };
 const state = () => ({
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: 2533, worldZ: 3314, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
  inventory: hasWarrant ? [{ id: 1503, name: 'Warrant', count: 1, slot: 0 }] : [],
  equipment: [],
  nearbyNpcs: [{ index: 11, name: 'Bravek', x: 2534, z: 3314, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
  nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
 });
 const page = () => {
  if (activeDialog === 'closed') return { isOpen: false, isWaiting: false, text: '', options: [], allComponents: [] };
  const text = activeDialog === 'stale' ? 'Bravek hands you a tatty piece of paper.' : '*uurgh* My head still hurts...';
  return { isOpen: true, isWaiting: false, pageId: activeDialog, text, options: [{ index: 1, text: 'Click here to continue', componentId: 4886 }], allComponents: [] };
 };
 const session: any = {
  name: 'StaleDialogBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: state,
   getInventory: () => state().inventory,
   getDialog: page,
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => {
    if (activeDialog === 'stale') { activeDialog = 'closed'; client.chatModalId = -1; }
    else if (activeDialog === 'fresh') { hasWarrant = true; activeDialog = 'closed'; client.chatModalId = -1; }
    return { success: true };
   },
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') {
    talkClicks++;
    pendingClickAt = tick;
   }
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  // Simulate OpNpcHandler: clearPendingAction() + new dialog on the tick after OpNpc is sent.
  if (pendingClickAt >= 0 && tick === pendingClickAt + 1) {
   pendingClickAt = -1;
   activeDialog = 'fresh';
   client.chatModalId = 4882;
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  await q.talk('bravek 2', /^bravek$/i, [], () => hasWarrant, { x: 2533, z: 3314 }, 30, true, ['R', 'R', 'R']);
  expect(hasWarrant).toBe(true);
  expect(talkClicks).toBe(1);
  expect(stalePlanPackets).toBe(0);
  expect(freshPlanPackets).toBe(3);
  expect(q.stats.retries).toBe(0);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talk withholds its plan if OpNpc is refused while a stale dialog remains open', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 1, activeDialog: 'stale' | 'closed' | 'fresh' = 'stale';
 let talkClicks = 0, openFreshAt = -1, stalePlanPackets = 0, freshPlanPackets = 0;
 let done = false;
 const callbacks = new Set<() => void>();
 const client: any = {
  chatModalId: 356,
  mainModalId: -1,
  writeOpcode: () => {
   if (activeDialog === 'fresh') freshPlanPackets++;
   else stalePlanPackets++;
  },
  out: { p1: () => {}, p2: () => {} },
  flush: () => { if (freshPlanPackets >= 2) { done = true; activeDialog = 'closed'; client.chatModalId = -1; } },
 };
 const state = () => ({
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: 2574, worldZ: 3333, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
  inventory: [], equipment: [],
  nearbyNpcs: [{ index: 7, name: 'Edmond', x: 2575, z: 3333, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
  nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
 });
 const page = () => {
  if (activeDialog === 'closed') return { isOpen: false, isWaiting: false, text: '', options: [], allComponents: [] };
  const text = activeDialog === 'stale' ? 'Stale prior page.' : 'Edmond fresh page.';
  return { isOpen: true, isWaiting: false, pageId: activeDialog, text, options: [{ index: 1, text: 'Click here to continue', componentId: 4886 }], allComponents: [] };
 };
 const session: any = {
  name: 'RefusedStaleBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: state,
   getInventory: () => [],
   getDialog: page,
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') {
    talkClicks++;
    // 1st click is dropped (delayed), leaving stale dialog intact; 2nd click opens fresh dialog next tick.
    if (talkClicks >= 2) openFreshAt = tick + 1;
   }
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  if (openFreshAt > 0 && tick === openFreshAt) {
   openFreshAt = -1;
   activeDialog = 'fresh';
   client.chatModalId = 4882;
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  await q.talk('edmond 2', /^edmond$/i, [], () => done, { x: 2574, z: 3333 }, 30, true, ['R', 'R']);
  expect(done).toBe(true);
  expect(talkClicks).toBe(2);
  expect(stalePlanPackets).toBe(0);
  expect(freshPlanPackets).toBe(2);
  expect(q.stats.retries).toBe(0);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talk stays in converse after sendPlan closes the dialog into startedMessage and p_delay before ok', async () => {
 // Run 50676814344 s7/s9 (alrena.rs2:17-26): sendPlan closes chatbox -> mes("Alrena crushes the berries...") ->
 // p_delay(2)+p_delay(2) -> inv_add(gasmask). Skipping converse caused QUEST_RETRY alrena + 2 refused OpNpc|delayed.
 const { openQuest } = await import('./quest-lib');
 let tick = 1, dialogOpen = false, hasMask = false, planDoneAt = -1, talkClicks = 0;
 const gameMessages: { type: number; text: string; tick: number }[] = [];
 const callbacks = new Set<() => void>();
 const client: any = {
  chatModalId: -1,
  mainModalId: -1,
  writeOpcode: () => {},
  out: { p1: () => {}, p2: () => {} },
  flush: () => {
   dialogOpen = false;
   client.chatModalId = -1;
   planDoneAt = tick;
   gameMessages.push({ type: 0, text: 'Alrena crushes the berries into a smooth paste.', tick });
  },
 };
 const state = () => ({
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: 2574, worldZ: 3333, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
  inventory: hasMask ? [{ id: 1506, name: 'Gas mask', count: 1, slot: 0 }] : [],
  equipment: [],
  nearbyNpcs: [{ index: 5, name: 'Alrena', x: 2575, z: 3333, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
  nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages, varps: {},
 });
 const page = () => ({ isOpen: dialogOpen, isWaiting: false, text: '', options: dialogOpen ? [{ index: 1, text: 'Click here to continue', componentId: 4886 }] : [], allComponents: [] });
 const session: any = {
  name: 'AlrenaDelayBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: state,
   getInventory: () => state().inventory,
   getDialog: page,
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') {
    talkClicks++;
    if (planDoneAt < 0) { dialogOpen = true; client.chatModalId = 4882; }
   }
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  if (planDoneAt >= 0 && tick === planDoneAt + 6) {
   hasMask = true;
   dialogOpen = true;
   client.chatModalId = 4882;
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  await q.talk('alrena', /^alrena$/i, [], () => hasMask, { x: 2574, z: 3333 }, 30, true, ['R', 'R', 'R', 'R'], /crushes the berries/i);
  expect(hasMask).toBe(true);
  expect(talkClicks).toBe(1);
  expect(q.stats.retries).toBe(0);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talk does not mistake an unrelated mesbox for a fresh dialog after rejected OpNpc', async () => {
 // Run 50676816422 s7/s9 (chompybird rantz cooked): OpNpc(Rantz) rejected while spit roast was still delayed
 // (opRejectedCount++), then spit roast opened its own mesbox; talkTurns must retry OpNpc instead of sending plan.
 const { openQuest } = await import('./quest-lib');
 let tick = 1, opRejectedCount = 0, activeDialog: 'none' | 'spit' | 'rantz' = 'none';
 let talkClicks = 0, click1At = -1, click2At = -1, wrongPlan = 0, rightPlan = 0, questDone = false;
 const callbacks = new Set<() => void>();
 const client: any = {
  chatModalId: -1,
  mainModalId: -1,
  writeOpcode: () => { if (activeDialog === 'rantz') rightPlan++; else wrongPlan++; },
  out: { p1: () => {}, p2: () => {} },
  flush: () => { if (rightPlan >= 2) { questDone = true; activeDialog = 'none'; client.chatModalId = -1; } },
 };
 const state = () => ({
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: 2630, worldZ: 2989, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
  inventory: [], equipment: [],
  nearbyNpcs: [{ index: 9, name: 'Rantz', x: 2630, z: 2981, distance: 8, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
  nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
  opFeedback: { opRejectedCount },
 });
 const page = () => activeDialog === 'none'
  ? { isOpen: false, isWaiting: false, text: '', options: [], allComponents: [] }
  : { isOpen: true, isWaiting: false, pageId: activeDialog, text: activeDialog === 'spit' ? 'You roast the chompy.' : 'Hey creature!', options: [{ index: 1, text: 'Click here to continue', componentId: 4886 }], allComponents: [] };
 const session: any = {
  name: 'RantzRejectBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: state,
   getInventory: () => [],
   getDialog: page,
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') {
    talkClicks++;
    if (talkClicks === 1) click1At = tick;
    else click2At = tick;
   }
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  if (click1At >= 0 && tick === click1At + 1) {
   // First click rejected while delayed, and spit roast mesbox pops up on the next tick.
   opRejectedCount++;
   activeDialog = 'spit';
   client.chatModalId = 356;
  }
  if (click2At >= 0 && tick === click2At + 1) {
   activeDialog = 'rantz';
   client.chatModalId = 4882;
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  await q.talk('rantz cooked', /^rantz$/i, [], () => questDone, { x: 2630, z: 2981 }, 30, false, ['R', 'R']);
  expect(questDone).toBe(true);
  expect(talkClicks).toBe(2);
  expect(wrongPlan).toBe(0);
  expect(rightPlan).toBe(2);
  expect(q.stats.retries).toBe(0);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talkShutExhausted extends shut budget during mid-dialogue if_close + p_delay cutscenes without unbounded hangs', () => {
 expect(TALK_SHUT_TICKS).toBe(3);
 expect(TALK_HOLD_OPEN_SHUT_TICKS).toBe(14);
 expect(talkShutExhausted(2, false, false)).toBe(false);
 expect(talkShutExhausted(3, false, false)).toBe(true);
 expect(talkShutExhausted(3, true, false)).toBe(false);
 expect(talkShutExhausted(10, true, false)).toBe(false);
 expect(talkShutExhausted(13, true, false)).toBe(false);
 expect(talkShutExhausted(14, true, false)).toBe(true);
 expect(talkShutExhausted(14, true, true)).toBe(false);
});

test('q.talk with holdOpen rides out a 10-tick mid-dialogue if_close + p_delay cutscene without re-clicking the NPC', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 0;
 const callbacks = new Set<() => void>();
 let talkClicks = 0;
 let phase: 'none' | 'objbox' | 'drinking' | 'after' | 'done' = 'none';
 let drinkEndTick = -1;
 const recentDialogs: Array<{ text: string[] }> = [];
 const client: any = {
  chatModalId: -1,
  resumedPauseButton: false,
  dialogInputOpen: false,
  getDialogOptions: () => phase === 'objbox' || phase === 'after'
   ? [{ text: 'Click here to continue', buttonType: BUTTON_CONTINUE, index: 0, componentId: 1 }]
   : [],
 };
 const page = () => {
  if (phase === 'objbox') {
   return { isOpen: true, isWaiting: false, text: 'You give Harold a Blurberry Special.', allComponents: [], options: [{ text: 'Click here to continue', index: 0, componentId: 1, buttonType: BUTTON_CONTINUE }] };
  }
  if (phase === 'after') {
   return { isOpen: true, isWaiting: false, text: 'Now THAT hit the spot!', allComponents: [], options: [{ text: 'Click here to continue', index: 0, componentId: 1, buttonType: BUTTON_CONTINUE }] };
  }
  return { isOpen: false, isWaiting: false, text: '', allComponents: [], options: [] };
 };
 const session: any = {
  name: 'HaroldCutsceneBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: () => ({
    player: { lifeId: 1, respawnCount: 0, worldX: 2905, worldZ: 3540, level: 1, combatLevel: 99 },
    inventory: [],
    equipment: [],
    nearbyNpcs: [{ name: 'Harold', index: 12, x: 2905, z: 3539, distance: 1, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
    nearbyLocs: [],
    recentDialogs,
    gameMessages: [],
    opFeedback: { opRejectedCount: 0 },
   }),
   getInventory: () => [],
   getDialog: page,
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => {
    if (phase === 'objbox') {
     // death_guard_equiproom.rs2:289-297: if_close + p_delay(0) + 3x p_delay(2) = 10 shut ticks.
     phase = 'drinking';
     client.chatModalId = -1;
     drinkEndTick = tick + 10;
    } else if (phase === 'after') {
     phase = 'done';
     client.chatModalId = -1;
    }
    return { success: true };
   },
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') {
    talkClicks++;
    if (phase === 'none') {
     phase = 'objbox';
     client.chatModalId = 356;
     recentDialogs.push({ text: ['You give Harold a Blurberry Special.'] });
    }
   }
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  if (phase === 'drinking' && tick >= drinkEndTick) {
   phase = 'after';
   client.chatModalId = 4882;
   recentDialogs.push({ text: ['Now THAT hit the spot!'] });
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  await q.talk(
   'harold ale',
   /^harold$/i,
   [],
   () => q.sawText(/now that hit the spot/i),
   { x: 2905, z: 3539 },
   40,
   false,
   undefined,
   undefined,
   () => q.sawText(/you give harold a blurberry special/i) && !q.sawText(/now that hit the spot/i),
  );
  expect(talkClicks).toBe(1);
  expect(phase as string).toBe('done');
  expect(q.stats.retries).toBe(0);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('openQuest closes an already-open bank modal before IfButton 151 and skips 151 when auto-retaliate is already off', async () => {
 // Server truth (IfButtonHandler.ts:20): component 151 is invisible while bank modal=5 is open, so sending 151 before
 // closeModal is refused and leaves the bank open (50778880843 watchtower s7/s8/s9).
 const { openQuest } = await import('./quest-lib');
 let tick = 1, bankOpen = true, closeAt = -1;
 const ops: string[] = [];
 const callbacks = new Set<() => void>();
 const makeSession = (autoRetaliateEnabled: boolean | undefined) => {
  tick = 1; bankOpen = true; closeAt = -1; ops.length = 0; callbacks.clear();
  const state = () => ({
   inGame: true,
   autoRetaliateEnabled,
   player: { lifeId: 1, respawnCount: 0, worldX: 3252, worldZ: 3420, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
   skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
   inventory: [],
   equipment: [],
   bank: { isOpen: bankOpen, items: bankOpen ? [{ id: 995, count: 39653 }] : [] },
   nearbyNpcs: [], nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
  });
  return {
   name: 'test_bank_handoff',
   tick: () => tick,
   onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
   sdk: { getState: state, getInventory: () => [], getDialog: () => null, getSkill: () => ({ level: 99, baseLevel: 99 }), getSkillXp: () => 0 },
   direct: async (a: any) => {
    if (a?.type === 'closeModal') { closeAt = tick; ops.push(`closeModal:bank=${bankOpen}`); }
    if (a?.type === 'clickComponent' && a.componentId === 151) ops.push(`151:bank=${bankOpen}`);
    return { success: true };
   },
  } as any;
 };
 const timer = setInterval(() => {
  tick++;
  if (closeAt >= 0 && tick >= closeAt + 1) bankOpen = false;
  for (const cb of callbacks) cb();
 }, 1);
 try {
  // Auto-retaliate ON + bank open: must close bank FIRST, wait for bankOpen=false, THEN click 151.
  const q1 = await openQuest({ session: makeSession(true), burst: false });
  expect(ops).toEqual(['closeModal:bank=true', '151:bank=false']);
  expect(q1.st()?.bank?.isOpen).toBe(false);
  await q1.dispose();

  // Auto-retaliate already OFF + bank open: zero packets sent, open bank preserved cleanly.
  const q2 = await openQuest({ session: makeSession(false), burst: false });
  expect(ops).toEqual([]);
  expect(q2.st()?.bank?.isOpen).toBe(true);
  await q2.dispose();
 } finally {
  clearInterval(timer);
 }
 // Observatory reception ladder waits past opLoc tick before trusting dialogOpen (stale professor dialog).
 const { readFileSync } = await import('node:fs');
 const obs = readFileSync('scripts/generated/quest-itgronigen.ts', 'utf8');
 expect(obs).toContain('await q.waitUntil(() => z() > 9000 || (q.T() > t0 && q.dialogOpen()), 6);');
});

test('step() suppresses same-tick stale continue ResumePauseButton after non-OpLoc sends (OpObj/IfButton/OpHeld)', async () => {
 const { openQuest, stepMessageReady } = await import('./quest-lib');
 const cont = { isOpen: true, isWaiting: false, options: [{ index: 0, text: 'Click here to continue' }] };
 expect(stepMessageReady(10, -1, 10, -1, cont)).toBe(false);
 expect(stepMessageReady(10, 10, -1, -1, cont)).toBe(false);
 expect(stepMessageReady(10, -1, -1, 10, cont)).toBe(false);
 expect(stepMessageReady(11, -1, 10, -1, cont)).toBe(true);

 // Integration through q.step(): dialog is open when OpObj fires on tick 1, closes on tick 2 when pickup succeeds.
 // Pre-fix, message() only checked locSentAt and fired a refused sendClickDialog(0) on tick 1 behind OpObj.
 let tick = 1, dialogOpen = true, picked = false;
 const events: string[] = [];
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'test_step_same_tick_dialog',
  tick: () => tick,
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { lifeId: 1, respawnCount: 0, worldX: 3376, worldZ: 3378, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
    inventory: picked ? [{ id: 708, count: 1, slot: 0 }] : [],
    equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
   }),
   getInventory: () => picked ? [{ id: 708, count: 1, slot: 0 }] : [],
   getEquipment: () => [],
   getDialog: () => dialogOpen ? cont : { isOpen: false, isWaiting: false, options: [] },
   sendClickDialog: async (opt: number) => { events.push(`click:${tick}:${opt}`); return { success: false }; },
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
  },
  direct: async (a: any) => {
   if (a?.type === 'pickupItem') events.push(`pickup:${tick}`);
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  if (tick >= 2) { dialogOpen = false; picked = true; }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  await q.step('pickup root', () => session.direct({ type: 'pickupItem', x: 3376, z: 3378, itemId: 708, reason: 'SDK' }), () => picked, 10, 2);
  expect(events).toEqual([`pickup:${events[0]!.split(':')[1]}`]);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('step() does not take the level-up box of the last action for the page that it waits for', async () => {
 const { openQuest } = await import('./quest-lib');
 const page = (text: string) => ({ isOpen: true, isWaiting: false, text, options: [{ index: 0, text: 'Click here to continue' }] });
 let tick = 1, talkAt = -1;
 let text = 'Congratulations, you just advanced a magic level.';
 const sent: string[] = [];
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'test_step_level_up',
  tick: () => tick,
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client: { chatModalId: 6247, getDialogText: () => [text] },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { lifeId: 1, respawnCount: 0, worldX: 2963, worldZ: 3376, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
    inventory: [], equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {}, dialog: page(text),
   }),
   getInventory: () => [], getEquipment: () => [],
   getDialog: () => page(text),
   sendClickDialog: async () => { sent.push('click'); return { success: true }; },
   getSkill: () => ({ level: 99, baseLevel: 99 }), getSkillXp: () => 0,
  },
  direct: async (a: any) => { sent.push(a.type); if (a.type === 'useItemOnNpc') talkAt = tick; return { success: true }; },
 };
 const timer = setInterval(() => {
  tick++;
  if (talkAt >= 0 && tick > talkAt + 1) text = 'Hi, what ales are you serving?';
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
  // Outside a step the box is an open dialog, as for the loops that click pages away.
  expect(q.dialogOpen()).toBe(true);
  await q.step('card', () => q.dialogOpen() ? Promise.reject(Error('the box is no page')) : session.direct({ type: 'useItemOnNpc' }), () => q.dialogOpen(), 12, 2);
  expect(sent.filter(a => a === 'useItemOnNpc')).toHaveLength(1);
  expect(text).toContain('what ales');
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('talk() withholds sendPlan when sustain OpHeld closes the chat modal on the same tick', async () => {
 const { openQuest, talkDialogIntact } = await import('./quest-lib');
 expect(talkDialogIntact(10, 10)).toBe(false);
 expect(talkDialogIntact(10, 9)).toBe(true);

 // Reproduces 50741396388 s7 t=49291 (3146,3201 Lost City warrior): sustain eats food on the tick dialog opens,
 // closing modal=2 on the server before SDK updates. Pre-fix, talkTurns blasted all plan tokens into modal=0.
 let tick = 1, hp = 40, modalOpen = false, doneFlag = false, openAfterEat = -1;
 let inv = [{ id: 379, name: 'Lobster', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
 const planWritesWhileClosed: number[] = [];
 const planWritesWhileOpen: number[] = [];
 const callbacks = new Set<() => void>();
 const client: any = {
  chatModalId: -1,
  out: { p1() {}, p2() {} },
  writeOpcode(op: number) {
   if (modalOpen) planWritesWhileOpen.push(op);
   else planWritesWhileClosed.push(op);
  },
  flush() { if (modalOpen) { modalOpen = false; client.chatModalId = -1; doneFlag = true; } },
 };
 const session: any = {
  name: 'test_sustain_talk_plan',
  client,
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { lifeId: 1, respawnCount: 0, worldX: 3146, worldZ: 3201, level: 0, hp, maxHp: 99, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: hp, baseLevel: 99, xp: 13034431 }],
    inventory: inv.map(i => ({ ...i })),
    equipment: [],
    nearbyNpcs: [{ index: 7, name: 'Warrior', x: 3146, z: 3202, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
    nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
   }),
   getInventory: () => inv.map(i => ({ ...i })),
   getEquipment: () => [],
   getDialog: () => modalOpen
    ? { isOpen: true, isWaiting: false, text: 'Hello', options: [{ index: 0, text: 'Click here to continue' }] }
    : { isOpen: false, isWaiting: false, options: [] },
   sendClickDialog: async () => ({ success: modalOpen }),
   getSkill: (n: string) => n === 'Hitpoints' ? { level: hp, baseLevel: 99 } : { level: 99, baseLevel: 99 },
   getSkillXp: () => 0,
  },
  direct: async (a: any) => {
   if (a?.type === 'useInventoryItem' && inv.length) {
    // Eating closes modal=2 on server immediately; SDK sees modal=0 on next tick.
    inv = [];
    hp = 60;
    modalOpen = false;
    client.chatModalId = -1;
    return { success: true };
   }
   if (a?.type === 'interactNpc') {
    openAfterEat = tick + 1;
    return { success: true };
   }
   return { success: true };
  },
 };
 const q = await openQuest({ session, food: [379], strictFood: true, eatAt: 50, burst: false, preserveAutoRetaliate: true });
 // Start at hp=60 so sustain doesn't eat before the first talk, then drop hp=40 on the tick the dialog opens.
 hp = 60;
 const timer = setInterval(() => {
  tick++;
  if (openAfterEat === tick) {
   modalOpen = true;
   client.chatModalId = 4882;
   if (inv.length) hp = 40; // Trigger sustain eat on the exact tick modal opens!
  }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  await q.talk('warrior', /^warrior$/i, [], () => doneFlag, { x: 3146, z: 3201 }, 30, false, ['R', 'R', 'R']);
  expect(planWritesWhileClosed).toEqual([]);
  expect(planWritesWhileOpen.length).toBeGreaterThanOrEqual(3);
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

test('sendPlan paces long (>10 token) fence-free plans 5/tick and aborts remaining batches if modal closes early', async () => {
 const { openQuest, splitPlanBatches } = await import('./quest-lib');
 expect(splitPlanBatches(['R', 'R', 'R', 'R', 'R', 'R', 'R'])).toBeNull();
 expect(splitPlanBatches([2485, ...Array(19).fill('R'), 'F'])).toBeNull();
 expect(splitPlanBatches([2485, ...Array(19).fill('R')])?.map(b => b.length)).toEqual([5, 5, 5, 5]);

 let tick = 0, modalOpen = false, doneFlag = false, openAt = -1;
 const callbacks = new Set<() => void>();
 const writesByTick: number[] = [];
 const client: any = {
  chatModalId: -1,
  writeOpcode: () => { writesByTick.push(tick); },
  out: { p1: () => {}, p2: () => {} },
  flush: () => {},
 };
 const state = () => ({
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: 2896, worldZ: 2728, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
  inventory: [], equipment: [],
  nearbyNpcs: [{ index: 7, name: 'Waydar', x: 2896, z: 2728, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
  nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
 });
 const session: any = {
  name: 'PacedPlanBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client,
  sdk: {
   getState: state,
   getInventory: () => [],
   getDialog: () => ({ isOpen: modalOpen, isWaiting: false, text: modalOpen ? 'Where is Lumdo?' : '', options: modalOpen ? [{ index: 1, text: 'Continue', componentId: 4886 }] : [], allComponents: [] }),
   getSkill: () => ({ level: 99, baseLevel: 99 }),
   getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }),
  },
  direct: async (a: any) => {
   if (a?.type === 'interactNpc') openAt = tick + 1;
   return { success: true };
  },
 };
 const timer = setInterval(() => {
  tick++;
  if (tick === openAt) { modalOpen = true; client.chatModalId = 4882; }
  // Simulate Lumdo wandering > 10 tiles away: dialog ends after first 5-packet batch.
  if (openAt > 0 && tick === openAt + 1) { modalOpen = false; client.chatModalId = -1; doneFlag = true; }
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst: false });
  await q.talk('waydar lumdo', /^waydar$/i, [], () => doneFlag, { x: 2896, z: 2728 }, 20, false, [2485, ...Array(19).fill('R')]);
  // Only batch 0 (5 packets) went out; batches 1-3 (15 packets) were aborted when modal closed!
  expect(writesByTick).toHaveLength(5);

  // Also verify stopOpen=true early done() while modal stays open cancels remaining paced batches.
  writesByTick.length = 0;
  openAt = -1;
  modalOpen = false;
  client.chatModalId = -1;
  let stopOpenDone = false;
  const origDirect = session.direct;
  session.direct = async (a: any) => {
   if (a?.type === 'interactNpc') { openAt = tick + 1; stopOpenDone = false; }
   return origDirect(a);
  };
  const keepOpen = () => {
   if (openAt > 0 && tick >= openAt) { modalOpen = true; client.chatModalId = 4882; }
   if (openAt > 0 && tick === openAt + 1) stopOpenDone = true;
  };
  callbacks.add(keepOpen);
  await q.talk('waydar stopOpen', /^waydar$/i, [], () => stopOpenDone, { x: 2896, z: 2728 }, 20, true, [2485, ...Array(19).fill('R')]);
  const writesAtExit = writesByTick.length;
  // Wait 5 ticks while modal stays open: remaining paced batches must NOT fire after talk() exited.
  const tExit = tick;
  await new Promise<void>(r => { const chk = () => { if (tick >= tExit + 5) { callbacks.delete(chk); r(); } }; callbacks.add(chk); });
  expect(writesByTick.length).toBe(writesAtExit);
  expect(writesAtExit).toBeLessThan(20);

  // Also verify q.dispose() mid-paced-plan cancels remaining batches even while modal stays open.
  writesByTick.length = 0;
  const conP = q.converse([], () => false, 20, false, [2485, ...Array(19).fill('R')]);
  await new Promise<void>(r => setTimeout(r, 2));
  await q.dispose();
  const writesAfterDispose = writesByTick.length;
  const tDisp = tick;
  await new Promise<void>(r => { const chk = () => { if (tick >= tDisp + 5) { callbacks.delete(chk); r(); } }; callbacks.add(chk); });
  expect(writesByTick.length).toBe(writesAfterDispose);
  expect(writesAfterDispose).toBeLessThan(20);
  callbacks.delete(keepOpen);
  void conP;
 } finally {
  clearInterval(timer);
 }
});

test('q.attack, q.attackNpc, and q.fireBlow skip dying NPCs (hp===0 in npc_delay) without sending refused OpNpc/OpNpcT', async () => {
 const { openQuest } = await import('./quest-lib');
 let tick = 20;
 const sent: any[] = [];
 const dying = { index: 9, id: 100, name: 'Earth Elemental', hp: 0, lastCombatTick: 19, distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
 const alive = { index: 10, id: 100, name: 'Earth Elemental', hp: 12, lastCombatTick: 19, distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
 const state = () => ({
  tick,
  inGame: true,
  player: { lifeId: 1, respawnCount: 0, worldX: 2706, worldZ: 9905, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
  skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }, { name: 'Magic', level: 1, baseLevel: 1, xp: 0 }],
  inventory: [], equipment: [],
  nearbyNpcs: [dying, alive],
  nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {},
 });
 const session: any = {
  name: 'DyingNpcBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: () => () => {},
  sdk: {
   getState: state,
   getInventory: () => [],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false, isWaiting: false, text: '', options: [], allComponents: [] }),
   getSkill: (n: string) => ({ level: n === 'Hitpoints' ? 99 : 1, baseLevel: n === 'Hitpoints' ? 99 : 1 }),
   getSkillXp: () => 0,
  },
  direct: async (a: any) => { sent.push(a); return { success: true }; },
 };
 const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
 const { fireBlow } = q;
 await q.attack(dying);
 await q.attackNpc(dying);
 await fireBlow(dying);
 // Raw q.s.direct Attack / spellOnNpc on dying NPCs is also suppressed (covers all 22 quest scripts using q.s.direct)
 await q.s.direct({ type: 'interactNpc', npcIndex: dying.index, optionIndex: 2, reason: 'SDK' });
 await q.s.direct({ type: 'spellOnNpc', npcIndex: dying.index, spellComponent: 1183, reason: 'SDK' });
 expect(sent).toEqual([]);
 // Non-attack ops (e.g. Pluck / Talk-to) and attacks on live NPCs pass through unchanged.
 const pluckable = { index: 11, id: 1550, name: 'Chompy bird', hp: 0, lastCombatTick: 19, distance: 1, optionsWithIndex: [{ text: 'Pluck', opIndex: 1 }] };
 dying.optionsWithIndex = [{ text: 'Talk-to', opIndex: 1 }, { text: 'Attack', opIndex: 2 }];
 await q.s.direct({ type: 'interactNpc', npcIndex: dying.index, optionIndex: 1, reason: 'SDK' });
 expect(sent).toHaveLength(1);
 expect(sent[0].optionIndex).toBe(1);
 await q.attack(alive);
 expect(sent).toHaveLength(2);
 expect(sent[1].npcIndex).toBe(10);
 const origDirect = session.direct;
 await q.dispose();
 // dispose restores the unwrapped session.direct so chained sessions never stack wrappers.
 expect(session.direct).not.toBe(origDirect);
 await session.direct({ type: 'interactNpc', npcIndex: pluckable.index, optionIndex: 1, reason: 'SDK' });
 expect(sent).toHaveLength(3);
});

test('the HP floor holds its eats and its escape while a scene locks the input', async () => {
 const { installHpFloor } = await import('../../packages/core/src/hp-floor');
 const { openQuest } = await import('./quest-lib');
 let locked = false;
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'LockedBot', tick: () => 1, ended: new Promise(() => {}),
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client: { ifMutable: () => ({ text: '' }), chatModalId: -1, writeOpcode: () => {}, out: { p2: () => {} } },
  sdk: {
   getState: () => ({ player: { lifeId: 1, respawnCount: 0, worldX: 2138, worldZ: 4647, level: 1 }, inventory: [], recentDialogs: [], gameMessages: [] }),
   getInventory: () => [], getDialog: () => ({ isOpen: false }), getSkill: () => ({ level: 99, baseLevel: 99 }), getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }), clickDialogByText: async () => ({ success: true }),
  },
  direct: async () => ({ success: true }),
 };
 const floor = installHpFloor(session, { log: () => {}, stop: () => {} });
 const q = await openQuest({ session, burst: false, inputLocked: () => locked });
 try {
  expect(floor.isPlannedLowHp()).toBe(false);
  locked = true;
  expect(floor.isPlannedLowHp()).toBe(true);
 } finally { await q.dispose(); floor.stop(); }
});

test('an attack with a bow and an empty quiver takes the arrows of the pack, else the bow comes off first', async () => {
 const { openQuest, emptyBow } = await import('./quest-lib');
 const bow = { id: 841, count: 1, slot: 3 }, arrows = { id: 884, count: 5, slot: 0 }, worn = { id: 884, count: 5, slot: 13 };
 expect(emptyBow([bow, worn], [], 99)).toBeUndefined();
 expect(emptyBow([{ id: 1333, count: 1, slot: 3 }], [arrows], 99)).toBeUndefined();
 expect(emptyBow([], [arrows], 99)).toBeUndefined();
 expect(emptyBow([bow], [arrows], 99)).toEqual({ bow, arrows });
 expect(emptyBow([bow], [{ id: 385, count: 1 }], 99)).toEqual({ bow, arrows: undefined });

 let tick = 20, equipment: any[] = [], inventory: any[] = [], combat: any = { inCombat: false };
 const sent: string[] = [];
 const ghast = { index: 9, id: 1053, name: 'Ghast', hp: 30, combatLevel: 30, distance: 1, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }, { text: 'Attack', opIndex: 2 }] };
 const session: any = {
  name: 'EmptyBowBot', tick: () => tick, ended: new Promise(() => {}), onTick: () => () => {},
  bot: {
   equipItem: async (i: any) => { sent.push(`equip ${i.id}`); equipment.push({ ...i, slot: 13 }); inventory = inventory.filter(k => k !== i); return { success: true }; },
   unequipItem: async (i: any) => { sent.push(`off ${i.id}`); equipment = equipment.filter(k => k !== i); inventory.push(i); return { success: true }; },
  },
  sdk: {
   getState: () => ({ tick, inGame: true, player: { lifeId: 1, respawnCount: 0, worldX: 3430, worldZ: 3330, level: 0, hp: 99, maxHp: 99, combat },
    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 998458 }], inventory, equipment, nearbyNpcs: [ghast], nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {} }),
   getInventory: () => inventory, getEquipment: () => equipment,
   getDialog: () => ({ isOpen: false, isWaiting: false, text: '', options: [], allComponents: [] }),
   getSkill: () => ({ level: 99, baseLevel: 99 }), getSkillXp: () => 0,
  },
  direct: async (a: any) => { sent.push(`${a.type} ${a.optionIndex}`); return { success: true }; },
 };
 const q = await openQuest({ session, burst: false, preserveAutoRetaliate: true });
 const attack = async (worn: any[], pack: any[]) => { equipment = worn; inventory = pack; sent.length = 0; await q.attack(ghast); return [...sent]; };
 expect(await attack([bow], [])).toEqual(['off 841', 'interactNpc 2']);
 expect(await attack([bow], [arrows])).toEqual(['equip 884', 'interactNpc 2']);
 expect(await attack([bow, worn], [])).toEqual(['interactNpc 2']);
 expect(await attack([bow], Array.from({ length: 28 }, (_, slot) => ({ id: 385, count: 1, slot })))).toEqual(['interactNpc 2']);
 equipment = [bow]; inventory = []; sent.length = 0;
 await q.s.direct({ type: 'interactNpc', npcIndex: 9, optionIndex: 1, reason: 'SDK' });
 expect(sent).toEqual(['interactNpc 1']);
 // q.attackNpc wields a bow for its arrows only: with none left the hands stay free from blow to blow.
 equipment = []; inventory = [bow]; sent.length = 0;
 await q.attackNpc(ghast); await q.attackNpc(ghast);
 expect(sent).toEqual(['interactNpc 2', 'interactNpc 2']);
 equipment = []; inventory = [bow, arrows]; sent.length = 0;
 await q.attackNpc(ghast);
 expect(sent[0]).toBe('equip 841');
 // A strike takes no rune that the quest keeps for a later step: with the mind rune kept, the blow is the weapon's.
 const runes = [{ id: 558, count: 1, slot: 0 }, { id: 554, count: 4, slot: 1 }, { id: 556, count: 12, slot: 2 }];
 combat = { inCombat: false }; equipment = [worn]; inventory = runes; sent.length = 0; tick += 10;
 q.keepForQuest(new Map([[558, 1]]));
 await q.attackNpc(ghast);
 expect(sent).toEqual(['interactNpc 2']);
 q.keepForQuest(); sent.length = 0;
 await q.attackNpc(ghast);
 expect(sent).toEqual(['spellOnNpc undefined']);
 // The ghast hits back, so the client keeps it as the target: only an empty bow asks for a new click.
 combat = { inCombat: true, targetType: 'npc', targetIndex: 9 };
 for (const [kit, fights] of [[[bow, worn], true], [[], true], [[bow], false]] as const) {
  equipment = [...kit]; q.engaged(ghast);
  expect([q.fighting(ghast), q.engaged(ghast)]).toEqual([fights, fights]);
 }
 expect(q.fighting({ index: 8 })).toBe(false);
 await q.dispose();
});

for (const burst of [false, true]) test(`no step takes the box of a kitten for the page that it waits for${burst ? ', with fast talk' : ''}`, async () => {
 const { openQuest } = await import('./quest-lib');
 const { kittenBoxOpen } = await import('../../packages/core/src/bot');
 const page = (text: string) => ({ isOpen: true, isWaiting: false, pageId: text, options: [{ index: 1, text: 'Click here to continue', componentId: 972 }],
  allComponents: [{ id: 970, text: 'Bot' }, { id: 971, text }] });
 let tick = 1, doorAt = -1, text = "I think it's feeling lonely.";
 const sent: string[] = [];
 const line = { id: 971, layerId: 968, text: '' };
 const callbacks = new Set<() => void>();
 const session: any = {
  name: 'test_step_kitten',
  tick: () => tick,
  onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
  client: { chatModalId: 968, getDialogText: () => [text], ifMutable: (id: number) => line.id === id ? line : null },
  sdk: {
   getState: () => ({
    inGame: true,
    player: { lifeId: 1, respawnCount: 0, worldX: 3439, worldZ: 3337, level: 0, hp: 99, maxHp: 99, combat: { inCombat: false } },
    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99, xp: 13034431 }],
    inventory: [], equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], recentDialogs: [], gameMessages: [], varps: {}, dialog: page(text),
   }),
   getInventory: () => [], getEquipment: () => [],
   // As attachKittenBox leaves it.
   getDialog: () => kittenBoxOpen(page(text)) ? null : page(text),
   sendClickDialog: async () => { sent.push('click'); return { success: true }; },
   getSkill: () => ({ level: 99, baseLevel: 99 }), getSkillXp: () => 0,
  },
  direct: async (a: any) => { sent.push(a.type); if (a.type === 'interactLoc') doorAt = tick; return { success: true }; },
 };
 const timer = setInterval(() => {
  tick++;
  if (doorAt >= 0 && tick > doorAt + 1) text = 'A shifting apparition appears in front of you.';
  for (const cb of callbacks) cb();
 }, 1);
 try {
  const q = await openQuest({ session, burst, preserveAutoRetaliate: true });
  session.client.ifMutable(971).text = text; // the packet of the box
  // Also outside a step: the session answers this box, so no loop has to click it away.
  expect(q.dialogOpen()).toBe(false);
  await q.step('door', () => session.direct({ type: 'interactLoc' }), () => q.dialogOpen(), 12, 2);
  expect(sent).toEqual(['interactLoc']);
  expect(text).toContain('apparition');
  await q.dispose();
 } finally {
  clearInterval(timer);
 }
});

// The server swings only while no chat is open (Player.ts canAccess). The foe goes on, so the client still shows a fight.
test('an open chat ends the fight for a loop, and a refused NPC of another player is no own one', async () => {
 let tick = 10, chat = false;
 const messages: any[] = [];
 const npc = (index: number, distance: number) => ({ index, id: 4, name: 'Chompy bird', x: 2478, z: 3463, distance, targetIndex: -1, hp: null, optionsWithIndex: [] });
 const state = () => ({ tick, player: { lifeId: 1, respawnCount: 0, worldX: 2478, worldZ: 3463, level: 1, combat: { inCombat: true, targetType: 'npc', targetIndex: 1, lastDamageTick: tick } },
  inventory: [], recentDialogs: [], gameMessages: messages, nearbyNpcs: [npc(1, 1), npc(5, 3)], combatEvents: [] });
 const session: any = {
  name: 'SharedBot', tick: () => tick, ended: new Promise(() => {}), onTick: () => () => {},
  client: { selfSlot: 7, writeOpcode: () => {}, out: { p2: () => {} } },
  sdk: { getState: state, getInventory: () => [], getEquipment: () => [], getDialog: () => ({ isOpen: chat }), getSkill: () => ({ level: 99, baseLevel: 99 }), getSkillXp: () => 0,
   sendClickDialog: async () => ({ success: true }), clickDialogByText: async () => ({ success: true }) },
  direct: async () => ({ success: true }),
 };
 const { openQuest } = await import('./quest-lib');
 const q = await openQuest({ session, preserveAutoRetaliate: true });
 try {
  // The first look at a foe only starts its contact clock (createQuestEngagement).
  q.engaged({ index: 1 } as any);
  expect([q.fighting({ index: 1 }), q.engaged({ index: 1 } as any)]).toEqual([true, true]);
  chat = true;
  expect([q.fighting({ index: 1 }), q.engaged({ index: 1 } as any)]).toEqual([false, false]);
  const bird = q.ownNpc({ is: n => n.name === 'Chompy bird', shared: true });
  expect(bird.find().index).toBe(1);
  await q.attack(bird.find());
  tick++;
  messages.push({ type: 0, text: 'This is not your Chompy Bird to shoot.', tick, observationId: 1 });
  expect(bird.find().index).toBe(5);
 } finally { await q.dispose(); }
});

test('a travel without a route never walks from the surface toward an underground tile', () => {
 // From 3112,3289 toward the cellar at 3112,9688 the plain walk went to 3178,3966, deep in the Wilderness.
 expect(plainWalkAllowed({z:3289},{z:9688})).toBe(false);
 expect(plainWalkAllowed({z:9688},{z:3289})).toBe(false);
 expect(plainWalkAllowed({z:3289},{z:3400})).toBe(true);
 expect(plainWalkAllowed({z:9688},{z:9650})).toBe(true);
});
