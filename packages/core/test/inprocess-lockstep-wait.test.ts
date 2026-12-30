import {test,expect,afterEach} from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {BotSDK} from '../../../vendor/rs-sdk/sdk/index';
import {ClientProt} from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import {BotActions} from '../../../vendor/rs-sdk/sdk/actions';
import {createShim} from '../src/inprocess';
import {installTickActionWaits} from '../src/inprocess/lockstep';
import {trackRemoteRouteWork} from '../src/route-query';

// A client whose game ticks the test fires by hand.
function tickClient(){
 let notify:(()=>void)|null=null;
 const state={inGame:true,player:{worldX:3094,worldZ:3491,level:0},skills:[],inventory:[],gameMessages:[],opFeedback:{opRejectedCount:0}};
 const client={
  collectBotState:(tick:number)=>structuredClone({...state,tick}),
  executeBotAction:()=>({success:true,message:'dispatched'}),
  setOnGameTickCallback:(cb:(()=>void)|null)=>{notify=cb;},
  fire:()=>notify?.(),
 };
 const sdk=new BotSDK({botUsername:'waittest',password:'fixture',autoLaunchBrowser:false,autoReconnect:false} as any);
 return{client,sdk,state};
}
const saved={lockstep:process.env.SIM_LOCKSTEP,tickMs:process.env.SIM_WAIT_TICK_MS};
afterEach(()=>{
 if(saved.lockstep===undefined)delete process.env.SIM_LOCKSTEP;else process.env.SIM_LOCKSTEP=saved.lockstep;
 if(saved.tickMs===undefined)delete process.env.SIM_WAIT_TICK_MS;else process.env.SIM_WAIT_TICK_MS=saved.tickMs;
});

for (const inherited of [false, true]) test(`one lockstep acknowledgement per tick, inherited=${inherited}`,async()=>{
 process.env.SIM_LOCKSTEP='1';
 const {client,sdk}=tickClient(),pending:number[]=[],writes:number[][]=[];
 const out={pos:0}, heartbeat=ClientProt.NO_TIMEOUT;
 const methods={
  writeOpcode(op:number){pending.push(op);out.pos++;},
  flush(){if(out.pos)writes.push(pending.splice(0));out.pos=0;},
 };
 const c=Object.assign(inherited?Object.create(methods):{...methods},client,{conn:{out}}) as typeof client & typeof methods;
 const shim=createShim(c,sdk);
 const ack=()=>new Promise<void>(resolve=>setImmediate(resolve));
 try{
  shim.start();
  c.fire();
  const wait=sdk.waitForCondition(s=>s.tick>=3,30_000);
  c.writeOpcode(heartbeat);
  c.writeOpcode(86);
  c.writeOpcode(heartbeat);
  c.flush();
  expect(writes).toEqual([]);
  await ack();
  expect(writes).toEqual([[86]]);
  c.fire();
  c.writeOpcode(heartbeat);
  await ack();
  expect(writes).toEqual([[86],[heartbeat]]);
  c.writeOpcode(heartbeat);
  c.fire();
  await wait;
  shim.onTick(()=>shim.stop('closed-during-tick'));
  c.fire();
 }finally{shim.stop('fixture-ended');}
 expect(writes).toHaveLength(2);
 expect(c.flush).toBe(methods.flush);
 expect(c.writeOpcode).toBe(methods.writeOpcode);
 expect(Object.hasOwn(c,'writeOpcode')).toBe(!inherited);
 expect(Object.hasOwn(c,'flush')).toBe(!inherited);
 c.writeOpcode(heartbeat);c.flush();
 expect(writes).toHaveLength(3);
});

// The flush of a client whose connection was cut throws. It runs in a timer, so the throw would end the whole process
// before the session loop reports the lost connection (run 52678520998).
test('an acknowledgement to a cut connection does not end the process',async()=>{
 process.env.SIM_LOCKSTEP='1';
 const {client,sdk}=tickClient();
 let flushes=0;
 const c=Object.assign({...client},{writeOpcode(){},flush(){flushes++;throw Error('cut');},conn:{out:{pos:0}}});
 const shim=createShim(c as never,sdk);
 try{
  shim.start();
  c.fire();
  void sdk.waitForCondition(s=>s.tick>=3,30_000).catch(()=>{});
  await new Promise<void>(resolve=>setImmediate(resolve));
  expect(flushes).toBe(1);
 }finally{shim.stop('fixture-ended');}
});

// route-chain --set SIM_ACK_FILE names a file in a folder that no step makes (run 50034895718: ENOENT on the first held tick).
test('ack tracing makes the folder of SIM_ACK_FILE',()=>{
 const previous=process.env.SIM_ACK_FILE;
 process.env.SIM_LOCKSTEP='1';
 const dir=mkdtempSync(join(tmpdir(),'ack-fixture-'));
 const sub=join(dir,'seed-8','warmtrace');
 process.env.SIM_ACK_FILE=join(sub,'chain.ack');
 const {client,sdk}=tickClient();
 const shim=createShim(client,sdk);
 try{
  shim.start();
  expect(existsSync(sub)).toBe(true);
 }finally{
  shim.stop('fixture-ended');
  if(previous===undefined)delete process.env.SIM_ACK_FILE;else process.env.SIM_ACK_FILE=previous;
  rmSync(dir,{recursive:true,force:true});
 }
});

test('ack tracing keeps inherited SDK actions distinct from explicit overrides',()=>{
 const previous=process.env.SIM_ACK_FILE;
 process.env.SIM_LOCKSTEP='1';
 const dir=mkdtempSync(join(tmpdir(),'ack-fixture-'));
 process.env.SIM_ACK_FILE=join(dir,'timings.log');
 const {client,sdk}=tickClient(),other=tickClient().sdk;
 const base=Object.getPrototypeOf(sdk),original=sdk.sendBankDeposit;
 const custom=sdk.sendBankWithdraw.bind(sdk);
 sdk.sendBankWithdraw=custom;
 const shim=createShim(client,sdk);
 try{
  shim.start();
  expect(sdk).toBeInstanceOf(BotSDK);
  expect(sdk.sendBankDeposit).not.toBe(original);
  expect(other.sendBankDeposit).toBe(original);
  expect(sdk.sendBankWithdraw).toBe(custom);
  for(const method of ['sendBankDeposit','sendUseEquipmentItem','sendUseItem','sendPickup']){
   expect(Object.prototype.hasOwnProperty.call(sdk,method)).toBe(false);
  }
  // Pure synchronous read getters stay unwrapped on the shared trace prototype.
  expect(sdk.getState).toBe(BotSDK.prototype.getState);
  expect(sdk.getInventory).toBe(BotSDK.prototype.getInventory);
  const {client:c2,sdk:sdk2}=tickClient();
  const shim2=createShim(c2,sdk2);
  try{
   shim2.start();
   expect(Object.getPrototypeOf(sdk2)).toBe(Object.getPrototypeOf(sdk));
  }finally{shim2.stop('fixture-ended');}
  expect(Object.getPrototypeOf(sdk2)).toBe(base);
 }finally{
  shim.stop('fixture-ended');
  if(previous===undefined)delete process.env.SIM_ACK_FILE;else process.env.SIM_ACK_FILE=previous;
  rmSync(dir,{recursive:true,force:true});
 }
 expect(Object.getPrototypeOf(sdk)).toBe(base);
 expect(sdk.sendBankDeposit).toBe(original);
});

test('buffered ack tracing flushes both held ACK lines and ACK_STAT on stop with in-flight async SDK labels',async()=>{
 const { readFileSync } = await import('node:fs');
 const previous=process.env.SIM_ACK_FILE;
 const prevBusy=process.env.SIM_BUSY_MS;
 process.env.SIM_LOCKSTEP='1';
 process.env.SIM_BUSY_MS='50';
 const dir=mkdtempSync(join(tmpdir(),'ack-buf-'));
 const file=join(dir,'buffered.ack');
 process.env.SIM_ACK_FILE=file;
 const {client,sdk}=tickClient();
 const shim=createShim(client,sdk);
 try{
  shim.start();
  client.fire();
  const pending=sdk.waitForCondition(()=>false,5000).catch(()=>{});
  // Let the tick acknowledge, then hold one tick with a short route work delay > 2 ms while waitForCondition is in flight.
  await new Promise(r=>setTimeout(r,20));
  await trackRemoteRouteWork(async()=>{
   client.fire();
   await new Promise(r=>setTimeout(r,15));
  });
  await new Promise(r=>setTimeout(r,20));
  shim.stop('fixture-ended');
  void pending;
  const content=readFileSync(file,'utf8');
  expect(content).toContain('ACK tick=2');
  expect(content).toContain('sdk=waitForCondition');
  expect(content).toContain('ACK_STAT ');
 }finally{
  shim.stop('fixture-ended');
  if(previous===undefined)delete process.env.SIM_ACK_FILE;else process.env.SIM_ACK_FILE=previous;
  if(prevBusy===undefined)delete process.env.SIM_BUSY_MS;else process.env.SIM_BUSY_MS=prevBusy;
  rmSync(dir,{recursive:true,force:true});
 }
});

test('on a lockstep engine an SDK wait times out in game ticks, not in wall time',async()=>{
 process.env.SIM_LOCKSTEP='1';process.env.SIM_WAIT_TICK_MS='400';
 const {client,sdk}=tickClient(),shim=createShim(client,sdk);
 shim.start();
 try{
  client.fire();
  let failed:unknown=null;
  // 1000 ms at 400 ms a tick: the wait fails on the third tick after it starts.
  const wait=sdk.waitForCondition(()=>false,1000).catch(e=>{failed=e;});
  client.fire();client.fire();
  await Promise.resolve();
  expect(failed).toBeNull();
  client.fire();
  await wait;
  expect(String(failed)).toContain('waitForCondition timed out');
 }finally{shim.stop('fixture-ended');}
});

test('on a lockstep engine an SDK wait still ends on the tick its condition comes true',async()=>{
 process.env.SIM_LOCKSTEP='1';
 const {client,sdk,state}=tickClient(),shim=createShim(client,sdk);
 shim.start();
 try{
  client.fire();
  const wait=sdk.waitForCondition(s=>s.player?.worldX===3095,30_000);
  client.fire();
  state.player.worldX=3095;
  client.fire();
  expect((await wait).player?.worldX).toBe(3095);
 }finally{shim.stop('fixture-ended');}
});

test('on a lockstep engine the client ages animations by game ticks, just before the next tick is read',async()=>{
 process.env.SIM_LOCKSTEP='1';
 const {client:base,sdk}=tickClient();
 let cycles=0,available=0;
 const client={...base,tickSpeedMultiplier:7,tickCycle(){cycles++;},pumpPackets:async()=>{},conn:{stream:{get available(){return available;}}}};
 const shim=createShim(client,sdk);
 shim.start();
 try{
  // The session loop's 20 ms pass no longer ages, and the speed is the one of a 300 ms server.
  client.tickCycle();
  expect(cycles).toBe(0);
  expect(client.tickSpeedMultiplier).toBeCloseTo(1.4);
  base.fire();base.fire();
  await client.pumpPackets();
  expect(cycles).toBe(0); // nothing to read: the cycles wait for the next tick's packets
  available=10;
  await client.pumpPackets();
  expect(cycles).toBe(30); // two ticks of 15 cycles
  await client.pumpPackets();
  expect(cycles).toBe(30);
 }finally{shim.stop('fixture-ended');}
 expect(client.tickSpeedMultiplier).toBe(7);
});

// Bench --profile, extra:firemaking-stock-low: 18 ticks held to SIM_BUSY_MS with sdk=waitForObservation,waitForCondition
// and state=1/1. A script whose first SDK wait is open at the first tick check set the lowest listener count to that
// wait, and the ack then never counted a single SDK wait again.
test('a lockstep tick is acknowledged at once while an SDK wait that was open at the first check is pending', async () => {
    const saved = { lockstep: process.env.SIM_LOCKSTEP, busy: process.env.SIM_BUSY_MS };
    process.env.SIM_LOCKSTEP = '1'; process.env.SIM_BUSY_MS = '400';
    try {
        let cb: (() => void) | null = null;
        const acks: number[] = [];
        const client: any = {
            collectBotState: (tick: number) => ({ tick, inGame: true, player: { worldX: 3222, worldZ: 3218, level: 0 }, skills: [], inventory: [], gameMessages: [] }),
            executeBotAction: () => ({ success: true, message: 'ok' }),
            setOnGameTickCallback(c: () => void) { cb = c; }, getMaxMessageLength: () => 400,
            flush() {}, writeOpcode() { acks.push(performance.now()); },
        };
        const sdk = new BotSDK({ botUsername: 't', password: 'x', autoLaunchBrowser: false, autoReconnect: false } as any);
        const shim = createShim(client, sdk);
        shim.start();
        // The wait opens before the first tick, so the first check already sees it.
        const wait = sdk.waitForCondition(st => st.tick >= 99, 5000).catch(() => {});
        const held: number[] = [];
        for (let t = 0; t < 3; t++) {
            const t0 = performance.now(), n0 = acks.length;
            cb!();
            while (acks.length === n0 && performance.now() - t0 < 1500) await new Promise(r => setTimeout(r, 2));
            held.push(acks[n0]! - t0);
        }
        shim.stop('done'); void wait;
        expect(held.every(ms => ms < 200)).toBe(true);
    } finally {
        if (saved.lockstep === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = saved.lockstep;
        if (saved.busy === undefined) delete process.env.SIM_BUSY_MS; else process.env.SIM_BUSY_MS = saved.busy;
    }
});

// route-chain ironman-strict hetty: bot.withdrawItem's amount-X wait runs with no executor action running, so the tick
// on which the count dialog opened went out at once and the submit landed in that tick or the next as the executor's
// 50 ms poll fell. The tick now waits for the submit while the dialog is open.
test('a lockstep tick holds for the count-dialog submit while the dialog is open', async () => {
    const saved = { lockstep: process.env.SIM_LOCKSTEP, busy: process.env.SIM_BUSY_MS };
    process.env.SIM_LOCKSTEP = '1'; process.env.SIM_BUSY_MS = '400';
    try {
        let cb: (() => void) | null = null, open = false;
        const acks: number[] = [];
        class Executor {
            async waitForCountDialogAndSubmit() {
                while (!open) await new Promise(r => setTimeout(r, 5));
                await new Promise(r => setTimeout(r, 60)); // the executor's poll
                open = false;
            }
        }
        const client: any = {
            executor: new Executor(),
            collectBotState: (tick: number) => ({ tick, inGame: true, player: { worldX: 3222, worldZ: 3218, level: 0 }, skills: [], inventory: [], gameMessages: [] }),
            executeBotAction: () => ({ success: true, message: 'ok' }),
            setOnGameTickCallback(c: () => void) { cb = c; }, getMaxMessageLength: () => 400,
            isChatBackInputOpen: () => open,
            flush() {}, writeOpcode() { acks.push(performance.now()); },
        };
        const sdk = new BotSDK({ botUsername: 't', password: 'x', autoLaunchBrowser: false, autoReconnect: false } as any);
        const shim = createShim(client, sdk);
        shim.start();
        const tick = async () => {
            const t0 = performance.now(), n0 = acks.length;
            cb!();
            while (acks.length === n0 && performance.now() - t0 < 1500) await new Promise(r => setTimeout(r, 2));
            return acks[n0]! - t0;
        };
        // The script's next wait, open across the dialog, so the tick goes out as soon as the submit is done.
        const after = sdk.waitForCondition(st => st.tick >= 99, 5000).catch(() => {});
        await tick(); // the first check wraps the executor's wait
        const submit = client.executor.waitForCountDialogAndSubmit();
        open = true;
        const held = await tick();
        await submit;
        shim.stop('done'); void after;
        expect(open).toBe(false);
        expect(held).toBeGreaterThanOrEqual(50);
        expect(held).toBeLessThan(400);
    } finally {
        if (saved.lockstep === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = saved.lockstep;
        if (saved.busy === undefined) delete process.env.SIM_BUSY_MS; else process.env.SIM_BUSY_MS = saved.busy;
    }
});

test('lockstep bounds ActionExecutor.waitForCountDialogAndSubmit by game ticks instead of wall time', async () => {
    const saved = { lockstep: process.env.SIM_LOCKSTEP, busy: process.env.SIM_BUSY_MS, waitMs: process.env.SIM_WAIT_TICK_MS };
    process.env.SIM_LOCKSTEP = '1'; process.env.SIM_BUSY_MS = '400'; process.env.SIM_WAIT_TICK_MS = '600';
    try {
        let cb: (() => void) | null = null, open = false;
        const submitted: number[] = [];
        class CountDialogExecutor {
            async waitForCountDialogAndSubmit(amount: number, successMsg: string) {
                const deadline = Date.now() + 5000;
                while (Date.now() < deadline) {
                    if (open) { submitted.push(amount); open = false; return { success: true, message: successMsg }; }
                    await new Promise(r => setTimeout(r, 50));
                }
                return { success: false, message: 'Timeout waiting for count dialog' };
            }
        }
        const client: any = {
            executor: new CountDialogExecutor(),
            collectBotState: (tick: number) => ({ tick, inGame: true, player: { worldX: 2655, worldZ: 3283, level: 0 }, skills: [], inventory: [], gameMessages: [] }),
            executeBotAction: () => ({ success: true, message: 'ok' }),
            setOnGameTickCallback(c: () => void) { cb = c; }, getMaxMessageLength: () => 400,
            isChatBackInputOpen: () => open,
            submitCountDialog: (v: number) => { submitted.push(v); open = false; return true; },
            flush() {}, writeOpcode() {},
        };
        const sdk = new BotSDK({ botUsername: 't', password: 'x', autoLaunchBrowser: false, autoReconnect: false } as any);
        const shim = createShim(client, sdk);
        shim.start();
        // Part A: when no P_COUNTDIALOG arrives, lockstep times out in ceil(5000 / 600) = 9 game ticks, not 5000 ms.
        const missing = client.executor.waitForCountDialogAndSubmit(20, 'Withdrawing 20');
        let resolved: any = null;
        void missing.then((r: any) => { resolved = r; });
        for (let t = 0; t < 8; t++) { cb!(); await Promise.resolve(); }
        expect(resolved).toBeNull();
        cb!(); // tick 9 -> timeout
        const resA = await Promise.race([missing, new Promise<'hung'>(r => setTimeout(() => r('hung'), 300))]);
        expect(resA).toEqual({ success: false, message: 'Timeout waiting for count dialog' });
        expect(submitted).toEqual([]);

        // Part B: when P_COUNTDIALOG arrives on the next tick, lockstep submits immediately on that tick.
        const active = client.executor.waitForCountDialogAndSubmit(400, 'Withdrawing 400');
        open = true;
        cb!();
        const resB = await Promise.race([active, new Promise<'hung'>(r => setTimeout(() => r('hung'), 300))]);
        expect(resB).toEqual({ success: true, message: 'Withdrawing 400' });
        expect(submitted).toEqual([400]);
        expect(open).toBe(false);
        shim.stop('done');
    } finally {
        if (saved.lockstep === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = saved.lockstep;
        if (saved.busy === undefined) delete process.env.SIM_BUSY_MS; else process.env.SIM_BUSY_MS = saved.busy;
        if (saved.waitMs === undefined) delete process.env.SIM_WAIT_TICK_MS; else process.env.SIM_WAIT_TICK_MS = saved.waitMs;
    }
});

test('lockstep wakes immediately on route completion without 1 ms timer spinning and cleans up on stop', async () => {
    const saved = { lockstep: process.env.SIM_LOCKSTEP, busy: process.env.SIM_BUSY_MS, route: process.env.SIM_ROUTE_MS };
    process.env.SIM_LOCKSTEP = '1'; process.env.SIM_BUSY_MS = '500'; process.env.SIM_ROUTE_MS = '5000';
    const origSetTimeout = globalThis.setTimeout;
    let routePollTimers = 0;
    try {
        const { client, sdk } = tickClient();
        const acks: number[] = [];
        const c: any = {
            ...client,
            conn: { out: { pos: 0 } },
            writeOpcode() { c.conn.out.pos++; },
            flush() { if (c.conn.out.pos > 0) { acks.push(performance.now()); c.conn.out.pos = 0; } },
        };
        const shim = createShim(c, sdk);
        shim.start();
        const after = sdk.waitForCondition(st => st.tick >= 99, 5000).catch(() => {});
        // Hold tick while off-thread route work is pending for 80 ms.
        let finishRoute!: () => void;
        const pending = trackRemoteRouteWork(() => new Promise<void>(r => { finishRoute = r; }));
        const wrappedSetTimeout = ((fn: any, ms?: number, ...args: any[]) => {
            if (ms !== undefined && ms <= 25) routePollTimers++;
            return origSetTimeout(fn, ms, ...args);
        }) as typeof setTimeout;
        globalThis.setTimeout = wrappedSetTimeout;
        c.fire();
        await new Promise(r => origSetTimeout(r, 80));
        expect(acks).toHaveLength(0);
        const releasedAt = performance.now();
        finishRoute();
        await pending;
        // Ack must fire promptly via onRouteWorkDone without waiting for a full 25 ms timer.
        const waitDeadline = performance.now() + 200;
        while (acks.length === 0 && performance.now() < waitDeadline) await new Promise(r => origSetTimeout(r, 1));
        globalThis.setTimeout = origSetTimeout;
        expect(acks).toHaveLength(1);
        expect(acks[0]! - releasedAt).toBeLessThan(50);
        // 80 ms hold with 25 ms bounded fallback must schedule at most a handful of timers (not ~60-80 1 ms polls).
        expect(routePollTimers).toBeLessThanOrEqual(8);
        // Stopping mid-route-hold cleans up listeners/timers without stray acks.
        let finishSecond!: () => void;
        const pending2 = trackRemoteRouteWork(() => new Promise<void>(r => { finishSecond = r; }));
        c.fire();
        await new Promise(r => origSetTimeout(r, 5));
        shim.stop('done'); void after;
        finishSecond();
        await pending2;
        await new Promise(r => origSetTimeout(r, 15));
        expect(acks).toHaveLength(1);
    } finally {
        globalThis.setTimeout = origSetTimeout;
        if (saved.lockstep === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = saved.lockstep;
        if (saved.busy === undefined) delete process.env.SIM_BUSY_MS; else process.env.SIM_BUSY_MS = saved.busy;
        if (saved.route === undefined) delete process.env.SIM_ROUTE_MS; else process.env.SIM_ROUTE_MS = saved.route;
    }
});

// Route chain 52341853122 seed 16: the Wilderness warning cancelled an attack, and the attack's 5 s of wall time held the
// bot for 1,230 practice ticks. Live, 5 s is 13 ticks.
test('an action effect that never comes ends after its timeout in game ticks',async()=>{
 process.env.SIM_LOCKSTEP='1';process.env.SIM_WAIT_TICK_MS='400';
 const {client,sdk,state}=tickClient(),shim=createShim(client as any,sdk),bot=new BotActions(sdk);
 Object.assign(state,{dialog:{isOpen:false,options:[]},interface:{isOpen:false}});
 try{
  shim.start();
  installTickActionWaits(bot,()=>shim.tick());
  let ended='';
  client.fire();
  const from=shim.tick();
  const wait=(bot as any).waitForActionCondition(()=>false,5000).then(()=>{ended='true';},(e:Error)=>{ended=`${e.message} after ${shim.tick()-from}`;});
  for(let i=0;i<40&&!ended;i++){client.fire();await new Promise<void>(r=>setImmediate(r));}
  await Promise.race([wait,new Promise(r=>setTimeout(r,200))]);
  expect(ended).toBe('waitForActionCondition timed out after 13');
  expect(await (bot as any).waitForActionCondition(()=>true,5000)).toBeTruthy();
 }finally{shim.stop('test end');}
});
