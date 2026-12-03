import { test, expect, spyOn } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as ticks from '../../core/src/ticks';
import * as walking from '../../core/src/walk';
import { BotActions } from '../../../vendor/rs-sdk/sdk/actions';
import { runGeFiremaking, geFiremakingOptions, validateGeFiremakingOptions, NATIVE_GE_FIREMAKING_SITE, geFiremakingStop, lineTiles, LOGS } from '../src/bank-artisan';
function fixture(){let open=false,generation=0,inputs=0;const client:any={executeBotAction:()=>({success:true})},player={worldX:3185,worldZ:3436,level:0,lifeId:1,respawnCount:0,isDead:false},inv:any[]=[],gear:any[]=[],skills=[{name:'Firemaking',level:1,baseLevel:1,experience:0},{name:'Hitpoints',level:99,baseLevel:99,experience:100}],booth={id:2213,name:'Bank booth',x:3186,z:3436,distance:1,optionsWithIndex:[{text:'Bank',opIndex:2}]};const state=()=>({player,inventory:inv,equipment:gear,skills,bank:{isOpen:open,items:[],noteMode:false},interface:{isOpen:open},dialog:{isOpen:false},gameMessages:[],nearbyLocs:[booth],nearbyNpcs:[],prayers:{activePrayers:Array(15).fill(false)},autoRetaliateEnabled:false,combatStyle:{known:true,currentStyle:0}}),s:any={name:'Owned',client,tick:()=>0,ended:new Promise(()=>{}),onTick:()=>()=>{},bankObservation:()=>open?{generation,items:[]}:null,direct:async()=>{inputs++;return{success:true};},sdk:{getState:state,getStateAge:()=>0,getInventory:()=>inv,getEquipment:()=>gear,getSkill:(n:string)=>skills.find(i=>i.name===n),getSkillXp:(n:string)=>skills.find(i=>i.name===n)?.experience,getNearbyLocs:()=>[booth],findNearbyNpc:()=>null,sendCloseModal:async()=>{inputs++;open=false;return{success:true};},sendInteractLoc:async()=>{inputs++;open=true;generation++;return{success:true};},waitForCondition:async(test:any)=>{if(!test(state()))throw Error('condition absent');return state();}}};return{s,player,client,inputs:()=>inputs};}
test('all six native log choices select finite owned-only regular burning and reject purchases/modern options',()=>{for(const log of Object.keys(LOGS))expect(geFiremakingOptions({LOG:log,MAX_LOGS:'2'})).toMatchObject({log,maxLogs:2,burnOnly:true,toolBudget:0});for(const env of[{LOG:'redwood'},{TOOL_BUDGET:'1'},{BURN_ONLY:'0'},{PROGRESSIVE:'1'},{MAX_LOGS:'1001'},{CAP:'20001'}])expect(()=>geFiremakingOptions(env)).toThrow();expect(()=>validateGeFiremakingOptions({...geFiremakingOptions({}),cap:0})).toThrow();});
test('native GE adaptation uses actual local bank and two bounded regular-fire rows',()=>{expect(NATIVE_GE_FIREMAKING_SITE.bank).toEqual({x:3185,z:3436});expect(lineTiles(NATIVE_GE_FIREMAKING_SITE.rows)).toHaveLength(54);expect(NATIVE_GE_FIREMAKING_SITE.localEntry).toBe(true);const native=readFileSync('vendor/rs-sdk/server/engine/src/engine/market/GrandExchange.ts','utf8');expect(native).toContain('x: 3180, z: 3443');expect(native).toContain('x: 3181, z: 3445');});
test('adapter forwards exact finite request and selected site to one existing firemaking worker',async()=>{const f=fixture(),o=geFiremakingOptions({MAX_LOGS:'2'});let calls=0;const r=await runGeFiremaking(f.s,o,()=>false,async(s,v,site)=>{calls++;expect(s.name).toBe('Owned');expect(s.onTick).toBeFunction();expect(v).toBe(o);expect(site).toBe(NATIVE_GE_FIREMAKING_SITE);return{ok:true,logsBurnt:2}as any;});expect(r).toMatchObject({ok:true,atBank:true,controlsPreserved:true,logsBurnt:2});expect(calls).toBe(1);expect(f.inputs()).toBe(0);});
test('actual existing firemaking bank consumer refuses absent logs without buying or burning',async()=>{const f=fixture(),r=await runGeFiremaking(f.s,geFiremakingOptions({MAX_LOGS:'2'}));expect(r).toMatchObject({ok:false,stop:'refused',logsBurnt:0,atBank:true});expect(r.refused).toContain('short log stock');expect(f.inputs()).toBe(1);});
test('initial stop, wrong native area or new input owner prevents dispatch and forward progress',async()=>{const f=fixture();await expect(runGeFiremaking(f.s,geFiremakingOptions({}),()=>true)).rejects.toThrow('stop');expect(f.inputs()).toBe(0);f.player.worldX=3164;f.player.worldZ=3487;await expect(runGeFiremaking(f.s,geFiremakingOptions({}))).rejects.toThrow('stage observed native');const g=fixture();await expect(runGeFiremaking(g.s,geFiremakingOptions({}),()=>false,async view=>{g.client.executeBotAction=()=>({success:true});await view.sdk.sendCloseModal();return{ok:true}as any;})).rejects.toThrow('original owner');expect(g.inputs()).toBe(0);});
test('success requires original controls and actual bank return, not a successful staged burn alone',async()=>{for(const changed of['position','gear']){const f=fixture();const r=await runGeFiremaking(f.s,geFiremakingOptions({}),()=>false,async()=>{if(changed==='position')f.player.worldZ=3431;else f.s.sdk.getEquipment=()=>[{id:1289,slot:3,count:1}];return{ok:true}as any;});expect(r.ok).toBe(false);}});
test('global/account/role stop names use injected predicates only',()=>{for(const path of['.practice/stop-all','.practice/stop-Owned','.practice/stop-microbot-ge-firemaking'])expect(geFiremakingStop('Owned',()=>false,p=>p===path)).toBe(true);});

test('runGeFiremaking walks back to GE bank after burning MAX_LOGS on an empty pack', async () => {
    let tick = 0;
    let open = false;
    let generation = 0;
    let pending = 0;
    const bank = [{ id: LOGS.normal.id, name: 'Logs', count: 10 }, { id: 590, name: 'Tinderbox', count: 1 }];
    const inv: any[] = [{ id: 590, name: 'Tinderbox', count: 1, slot: 0 }];
    const skills = [{ name: 'Firemaking', level: 1, baseLevel: 1, experience: 0 }, { name: 'Hitpoints', level: 99, baseLevel: 99, experience: 100 }];
    const player = { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
    const booth = { id: 2213, name: 'Bank booth', x: 3186, z: 3436, distance: 1, optionsWithIndex: [{ text: 'Bank', opIndex: 2 }] };
    const state = () => ({
        player,
        inventory: inv,
        equipment: [],
        skills,
        bank: { isOpen: open, items: open ? bank : [], noteMode: false },
        interface: { isOpen: open },
        dialog: { isOpen: false },
        gameMessages: [],
        nearbyLocs: [booth],
        nearbyNpcs: [],
        prayers: { activePrayers: Array(15).fill(false) },
        autoRetaliateEnabled: false,
        combatStyle: { known: true, currentStyle: 0 },
    });
    const client: any = { executeBotAction: () => ({ success: true }) };
    const s: any = {
        name: 'Owned',
        client,
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: () => () => {},
        bankObservation: () => (open ? { generation, at: tick, items: bank } : null),
        direct: async () => ({ success: true }),
        sdk: {
            getState: state,
            getStateAge: () => 0,
            getInventory: () => inv,
            getEquipment: () => [],
            getSkill: (n: string) => skills.find(i => i.name === n),
            getSkillXp: (n: string) => skills.find(i => i.name === n)?.experience,
            getNearbyLocs: () => [booth],
            findNearbyNpc: () => null,
            sendCloseModal: async () => ({ success: true }),
            sendInteractLoc: async () => ({ success: true }),
            sendUseItemOnItem: async (_a: number, b: number) => {
                pending = inv.find(i => i.slot === b)?.id ?? 0;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => { open = true; generation++; return { success: true }; },
            closeBank: async () => { open = false; return { success: true }; },
            withdrawItem: async (row: any, n: number) => {
                row.count -= n;
                for (let i = 0; i < n; i++) inv.push({ id: row.id, count: 1, name: row.name, slot: inv.length });
                generation++;
                return { success: true };
            },
        },
    };
    const advance = () => {
        tick++;
        if (pending) {
            const idx = inv.findIndex(i => i.id === pending);
            if (idx >= 0) inv.splice(idx, 1);
            skills[0]!.experience += 40;
            pending = 0;
        }
    };
    const spies = [
        spyOn(BotActions.prototype, 'openBank').mockImplementation(s.bot.openBank),
        spyOn(BotActions.prototype, 'closeBank').mockImplementation(s.bot.closeBank),
        spyOn(BotActions.prototype, 'withdrawItem').mockImplementation(s.bot.withdrawItem),
        spyOn(ticks, 'waitTicks').mockImplementation(async () => { advance(); }),
        spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            for (let i = 0; i < 4; i++) {
                if (pred(undefined)) return true;
                advance();
            }
            return false;
        }),
        spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
        spyOn(walking, 'walkPath').mockImplementation(async (_d, points) => {
            const p = points.at(-1)!;
            player.worldX = p.x;
            player.worldZ = p.z;
            return { ok: true } as any;
        }),
    ];
    try {
        const r = await runGeFiremaking(s, geFiremakingOptions({ LOG: 'normal', MAX_LOGS: '2' }));
        expect(r).toMatchObject({ ok: true, atBank: true, logsBurnt: 2, bankTrips: 1 });
    } finally {
        for (const spy of spies) spy.mockRestore();
    }
});
