import{test,expect}from'bun:test';import{readFileSync}from'node:fs';import{guildActorFacts}from'../src/guild-observation';import{accountForSdk,registerRouteActor}from'../src/door-policy';import{npcTravel,teleportTravel,travelAllowed}from'../src/travel';import{createWorld,type PathLength}from'../src/world';
const nativeRecord=()=>JSON.parse(readFileSync('knowledge/npc-travel.json','utf8')).records.find((r:any)=>r.id==='gnomepilot:gandius-karamja-shipyard');
const strongholdSpiritRecord=()=>JSON.parse(readFileSync('knowledge/teleports.json','utf8')).teleports.find((r:any)=>r.id==='spirit_tree:ent');
function fixture(){let colour=0x00f800;const state:any={inGame:true,player:{worldX:2465,worldZ:3501,level:3},inventory:[],equipment:[],skills:[]},sdk={getState:()=>state},client:any={ingame:true,membersAccount:1,ifType:(id:number)=>({colour:id===7361?colour:0xff0000})};for(const key of ['var','getVarp','varps'])Object.defineProperty(client,key,{get(){throw Error('private quest read');}});registerRouteActor(sdk,client);return{state,sdk,client,setColour:(c:number)=>{colour=c;}};}
test('public own completed GrandTree yields semantic glider admission without an exact stage',()=>{const f=fixture(),facts=guildActorFacts(f.client,f.state),account=accountForSdk(f.sdk),edge=npcTravel([nativeRecord()])[0]!;expect(facts.unlocks).toContain('grandtree-glider');expect(facts.questStages.grandtree).toBeUndefined();expect(account.varps.grandtree).toBeUndefined();expect(account.questStages?.grandtree).toBeUndefined();expect(travelAllowed(edge,account)).toBe(true);const length:PathLength=(a,b)=>a.level===b.level&&Math.max(Math.abs(a.x-b.x),Math.abs(a.z-b.z))<=8?Math.max(Math.abs(a.x-b.x),Math.abs(a.z-b.z)):null,world=createWorld({transports:[],doors:[],travel:[edge],pathLength:length});const route=world.route(edge.from!,edge.to,account);expect(route.ok).toBe(true);if(route.ok)expect(route.legs.some(l=>l.kind==='travel'&&l.travel.run.how==='npc'&&l.travel.run.button?.component==='glidermap:com_21')).toBe(true);f.setColour(0xf8f800);expect(world.route(edge.from!,edge.to,accountForSdk(f.sdk)).ok).toBe(false);});
test('started/default/unknown and nonmember/stale/replaced clients cannot retain the completion unlock',()=>{const edge=npcTravel([nativeRecord()])[0]!;for(const colour of [0xf8f800,0xff0000,0x00ff00,0xf80000,undefined]){const f=fixture();f.setColour(colour as number);expect(travelAllowed(edge,accountForSdk(f.sdk))).toBe(false);}for(const member of [0,undefined,true]){const f=fixture();f.client.membersAccount=member;expect(travelAllowed(edge,accountForSdk(f.sdk))).toBe(false);}const f=fixture();expect(accountForSdk(f.sdk).unlocks).toContain('grandtree-glider');f.setColour(0xff0000);expect(accountForSdk(f.sdk).unlocks).not.toContain('grandtree-glider');f.setColour(0x00f800);f.client.ingame=false;expect(travelAllowed(edge,accountForSdk(f.sdk))).toBe(false);f.client.ingame=true;f.state.inGame=false;expect(travelAllowed(edge,accountForSdk(f.sdk))).toBe(false);f.state.inGame=true;registerRouteActor(f.sdk,{ingame:true,membersAccount:1,ifType:()=>({colour:0xff0000})});expect(travelAllowed(edge,accountForSdk(f.sdk))).toBe(false);});
test('completion bridge is only exact native GrandTree glider admission and cannot override known contrary stages',()=>{const f=fixture(),account=accountForSdk(f.sdk),edge=npcTravel([nativeRecord()])[0]!;for(const n of [0,1,159,161]){expect(travelAllowed(edge,{...account,varps:{grandtree:n}})).toBe(false);expect(travelAllowed(edge,{...account,questStages:{grandtree:n}})).toBe(false);}for(const changed of [{...edge,kind:'boat'},{...edge,id:'other'},{...edge,needs:[{varp:'grandtree',op:'>=',value:160}]},{...edge,needs:[{varp:'grandtree',op:'=',value:159}]},{...edge,needs:[{varp:'other',op:'=',value:160}]}])expect(travelAllowed(changed,account)).toBe(false);if(edge.run.how!=='npc')throw Error('fixture');expect(travelAllowed({...edge,run:{...edge.run,button:undefined}},account)).toBe(false);expect(travelAllowed({...edge,run:{...edge.run,button:{component:'other:com_21'}}},account)).toBe(false);});
test('public own completed GrandTree admits Gnome Stronghold spirit_tree:ent without exposing a private stage or overriding contrary stages', () => {
    const f = fixture();
    const account = accountForSdk(f.sdk);
    const edges = teleportTravel([strongholdSpiritRecord()]);
    expect(edges.length).toBe(3);
    for (const edge of edges) {
        expect(travelAllowed(edge, account)).toBe(true);
        for (const n of [0, 1, 159, 161]) {
            expect(travelAllowed(edge, { ...account, varps: { grandtree: n } })).toBe(false);
            expect(travelAllowed(edge, { ...account, questStages: { grandtree: n } })).toBe(false);
        }
    }
    const edge = edges[0]!;
    for (const changed of [
        { ...edge, kind: 'passage' },
        { ...edge, id: 'spirit_tree:other:Battlefield of Khazard@2460,3445' },
        { ...edge, needs: [{ varp: 'grandtree', op: '>=', value: 160 }] },
        { ...edge, needs: [{ varp: 'grandtree', op: '=', value: 159 }] },
        { ...edge, run: { ...edge.run, loc: 'stronghold_ent' } },
    ] as any[]) {
        expect(travelAllowed(changed, account)).toBe(false);
    }
    f.setColour(0xf8f800);
    expect(travelAllowed(edge, accountForSdk(f.sdk))).toBe(false);
    f.setColour(0x00f800);
    f.client.membersAccount = 0;
    expect(travelAllowed(edge, accountForSdk(f.sdk))).toBe(false);
});
