import{test,expect}from'bun:test';import{readFileSync}from'node:fs';import{GLIDER_COST,SPIRIT_TREE_COST,loadTravel,npcTravel,teleportTravel,travelAllowed,type Travel}from'../src/travel';import{planTripOutcome}from'../src/trip';import{walkRoute}from'../src/walk';import{createWorld,rsPathLength}from'../src/world';
test('Native serialized glider buttons survive while ordinary NPC travel remains unchanged',()=>{const records=JSON.parse(readFileSync('knowledge/npc-travel.json','utf8')).records;for(const component of ['glidermap:com_21','glidermap:com_22']){const row=records.find((r:any)=>r.button?.component===component),edge=npcTravel([row])[0]!;expect(edge.run).toHaveProperty('button.component',component);}const row=records.find((r:any)=>!r.button&&r.to&&!r.items?.some((i:any)=>i.use==='forbidden')&&!/entrana|jail/i.test(r.id+' '+r.destination));const edge=npcTravel([row])[0]!;expect(edge.run).not.toHaveProperty('button');expect(edge.run).toMatchObject({how:'npc',npc:row.npc.name,op:row.op.index,options:row.options.map((o:any)=>o.text)});});
function fixture(mode='success'){let tick=0;const calls:any[]=[],ac=new AbortController(),state:any={player:{worldX:2465,worldZ:3501,level:3,lifeId:1,respawnCount:0},nearbyNpcs:[{id:170,index:7,name:'Gnome pilot',distance:1}],dialog:{isOpen:false,isWaiting:false,options:[]},modalInterface:-1},client={executeBotAction:()=>({success:true})};const s:any={client,sdk:{getState:()=>state,getDialog:()=>state.dialog},tick:()=>tick,onTick:(cb:()=>void)=>{queueMicrotask(()=>{tick++;cb();});return()=>{};},direct:async(a:any)=>{calls.push(a);if(a.type==='interactNpc')state.dialog={isOpen:true,isWaiting:false,pageId:'pilot-choice',options:[{index:2,text:'Can you take me on the glider?'}]};if(a.type==='clickDialogOption'){state.dialog.isOpen=false;state.modalInterface=mode==='wrong-interface'?803:802;if(mode==='foreign')client.executeBotAction=()=>({success:true});if(mode==='life')state.player.lifeId++;if(mode==='abort')ac.abort('caller stop');}if(a.type==='clickComponent'){if(mode==='uncertain')throw Error('reply lost');if(mode!=='no-landing')Object.assign(state.player,{worldX:2971,worldZ:2969,level:0});}return{success:true};}};const t:Travel={id:'native-glider',kind:'glider',name:'Gandius',from:{x:2464,z:3501,level:3},to:{x:2971,z:2969,level:0},coins:0,needs:[],runes:[],cost:15,run:{how:'npc',npc:'Gnome pilot',op:1,options:['Can you take me on the glider?'],button:{component:'glidermap:com_21'}}};return{s,t,calls,ac};}
test('generic travel observes the Native map then sends exactly one button and requires landing',async()=>{const f=fixture();expect(await walkRoute(f.s,[{kind:'travel',travel:f.t,at:f.t.from,to:f.t.to}],{maxRetriesPerLeg:3})).toMatchObject({ok:true});expect(f.calls.map(a=>a.type)).toEqual(['interactNpc','clickDialogOption','clickComponent']);expect(f.calls[2].componentId).toBe(824);});

test('a glider landing on the pilot requires an observed free side before talking', async () => {
    for (const mode of ['open', 'blocked', 'no-move', 'abort', 'new-life']) {
        const { s, t, ac, calls } = fixture();
        const state = s.sdk.getState();
        state.player.worldX = 2464;
        Object.assign(state.nearbyNpcs[0], { x: 2464, z: 3501, distance: 0, size: 1 });
        const flags = new Int32Array(104 * 104).fill(0x280100);
        flags[50 * 104 + 50] = 0;
        if (mode !== 'blocked') flags[51 * 104 + 50] = 0;
        Object.assign(s.client, { collision: [{ flags: new Int32Array(104 * 104).fill(0x280100) }, null, null, { flags }],
            minusedlevel: 3, mapBuildBaseX: 2414, mapBuildBaseZ: 3451 });
        const direct = s.direct;
        s.direct = async (a: any) => {
            if (a.type === 'interactNpc' && state.player.worldX === 2464) {
                calls.push(a);
                return { success: true };
            }
            if (a.type === 'walkTo') {
                expect([a.x, a.z]).toEqual([2465, 3501]);
                if (mode !== 'no-move') state.player.worldX = a.x;
                if (mode === 'new-life') state.player.lifeId++;
                if (mode === 'abort') ac.abort();
            }
            return direct(a);
        };
        const result = await walkRoute(s, [{ kind: 'travel', travel: t, at: t.from, to: t.to }],
            { maxRetriesPerLeg: 1, signal: ac.signal });
        expect(result.ok).toBe(mode === 'open');
        expect(calls.map(a => a.type)).toEqual(mode === 'open'
            ? ['walkTo', 'interactNpc', 'clickDialogOption', 'clickComponent']
            : mode === 'blocked' ? [] : ['walkTo']);
    }
});
test('a pilot already moving off the landing tile needs no extra walk', async () => {
    const { s, t, calls } = fixture();
    Object.assign(s.sdk.getState().nearbyNpcs[0], { x: 2465, z: 3501, tileX: 2464, tileZ: 3501, size: 1 });
    expect((await walkRoute(s, [{ kind: 'travel', travel: t, at: t.from, to: t.to }])).ok).toBe(true);
    expect(calls.map(a => a.type)).toEqual(['interactNpc', 'clickDialogOption', 'clickComponent']);
});

test('unknown map never receives a button or repeats the NPC interaction',async()=>{const f=fixture('wrong-interface');expect((await walkRoute(f.s,[{kind:'travel',travel:f.t,at:f.t.from,to:f.t.to}],{maxRetriesPerLeg:3})).ok).toBe(false);expect(f.calls.filter(a=>a.type==='clickComponent')).toHaveLength(0);expect(f.calls.filter(a=>a.type==='interactNpc')).toHaveLength(1);});
test('lost button reply and absent landing cannot retry a possibly paid glider',async()=>{for(const mode of ['uncertain','no-landing']){const f=fixture(mode);expect((await walkRoute(f.s,[{kind:'travel',travel:f.t,at:f.t.from,to:f.t.to}],{maxRetriesPerLeg:3})).ok).toBe(false);expect(f.calls.filter(a=>a.type==='clickComponent')).toHaveLength(1);expect(f.calls.filter(a=>a.type==='interactNpc')).toHaveLength(1);}});
test('executor replacement or caller abort after dialogue emits no glider button',async()=>{for(const mode of ['foreign','life','abort']){const f=fixture(mode);expect((await walkRoute(f.s,[{kind:'travel',travel:f.t,at:f.t.from,to:f.t.to}],{maxRetriesPerLeg:3,signal:f.ac.signal})).ok).toBe(false);expect(f.calls.filter(a=>a.type==='clickComponent')).toHaveLength(0);}});

test('ordinary NPC travel keeps its existing interaction and arrival path',async()=>{const f=fixture();if(f.t.run.how!=='npc')throw Error('fixture');delete f.t.run.button;f.s.direct=async(a:any)=>{f.calls.push(a);Object.assign(f.s.sdk.getState().player,{worldX:2971,worldZ:2969,level:0});return{success:true};};expect((await walkRoute(f.s,[{kind:'travel',travel:f.t,at:f.t.from,to:f.t.to}])).ok).toBe(true);expect(f.calls.map(a=>a.type)).toEqual(['interactNpc']);});

test('spirit_tree and glider costs are priced in walk-tile equivalents so Edgeville->Paterdomus walks directly without runes while true Spirit Tree/Glider routes still win', async () => {
    const npcRecords = JSON.parse(readFileSync('knowledge/npc-travel.json', 'utf8')).records;
    const teleRecords = JSON.parse(readFileSync('knowledge/teleports.json', 'utf8')).teleports;
    const gliders = npcTravel(npcRecords).filter(t => t.kind === 'glider');
    const spiritTrees = teleportTravel(teleRecords).filter(t => t.kind === 'spirit_tree');
    expect(gliders.length).toBeGreaterThan(0);
    expect(spiritTrees.length).toBeGreaterThan(0);
    expect(gliders.every(t => t.cost === GLIDER_COST)).toBe(true);
    expect(spiritTrees.every(t => t.cost === SPIRIT_TREE_COST)).toBe(true);

    const world = createWorld({ pathLength: await rsPathLength({ lazyLabels: true }), travel: loadTravel('') });
    const acct: any = {
        skills: { magic: 99, agility: 99, hitpoints: 99 },
        varps: { grandtree: 160, treequest: 9, prieststart: 60 },
        items: [],
        counts: {},
        coins: 5000,
        unlocks: ['grandtree-glider'],
    };

    // Edgeville (3096,3468) -> Paterdomus (3405,3506) with 0 Law runes: direct walk (~179t) must beat 14-leg Spirit Tree + Grand Tree + Glider detour (~260t).
    const edgeToPat = planTripOutcome(world, { x: 3096, z: 3468, level: 0 }, { x: 3405, z: 3506, level: 0 }, acct, undefined);
    expect(edgeToPat.plan).not.toBeNull();
    expect(edgeToPat.plan!.legs.some(l => l.kind === 'travel' && (l.travel.kind === 'spirit_tree' || l.travel.kind === 'glider'))).toBe(false);

    // Edgeville -> Paterdomus WITH Varrock Teleport runes still takes Varrock Teleport.
    const withVarrock = { ...acct, items: ['lawrune', 'airrune', 'firerune'], counts: { lawrune: 5, airrune: 30, firerune: 10 } };
    const edgeToPatTele = planTripOutcome(world, { x: 3096, z: 3468, level: 0 }, { x: 3405, z: 3506, level: 0 }, withVarrock, undefined);
    expect(edgeToPatTele.plan!.legs.some(l => l.kind === 'travel' && l.travel.kind === 'spell')).toBe(true);

    // Genuinely faster Spirit Tree & Glider routes still win cleanly over overland walking.
    const varrockToStronghold = planTripOutcome(world, { x: 3212, z: 3424, level: 0 }, { x: 2461, z: 3444, level: 0 }, acct, undefined);
    expect(varrockToStronghold.plan!.legs.some(l => l.kind === 'travel' && l.travel.kind === 'spirit_tree')).toBe(true);

    const kharidToWhiteWolf = planTripOutcome(world, { x: 3293, z: 3182, level: 0 }, { x: 2848, z: 3497, level: 0 }, acct, undefined);
    expect(kharidToWhiteWolf.plan!.legs.some(l => l.kind === 'travel' && l.travel.kind === 'glider')).toBe(true);

    const grandTreeToDigsite = planTripOutcome(world, { x: 2465, z: 3495, level: 0 }, { x: 3321, z: 3427, level: 0 }, acct, undefined);
    expect(grandTreeToDigsite.plan!.legs.some(l => l.kind === 'travel' && l.travel.kind === 'glider')).toBe(true);
});

test('a completed Grand Tree opens the root door of its mine, and the quest list alone tells it', () => {
    const door = loadTravel().filter(t => t.id.startsWith('loc:grandtree_rootdoor@'));
    const account = (unlocks: string[]): any => ({ skills: {}, varps: {}, items: [], counts: {}, coins: 0, unlocks });
    expect(door).toHaveLength(4);
    expect(door.filter(t => travelAllowed(t, account([])))).toHaveLength(0);
    expect(door.filter(t => travelAllowed(t, account(['grandtree-glider'])))).toHaveLength(4);
});

test('the root door is the only way into the mine, so no walk between two other places goes through it', async () => {
    const world = createWorld({ pathLength: await rsPathLength({ lazyLabels: true }), travel: loadTravel('') }), account = (unlocks: string[]): any => ({ skills: {}, varps: {}, items: [], counts: {}, coins: 0, unlocks });
    const outside = { x: 2466, z: 9901, level: 0 }, mine = [{ x: 2438, z: 9903, level: 0 }, { x: 2487, z: 9914, level: 0 }];
    for (const rock of mine) {
        for (const [from, to] of [[outside, rock], [rock, outside]] as const) {
            expect(planTripOutcome(world, from, to, account([]), undefined).plan).toBeFalsy();
            const legs = planTripOutcome(world, from, to, account(['grandtree-glider']), undefined).plan!.legs;
            expect(legs.filter(l => l.kind === 'travel').map(l => l.kind === 'travel' && l.travel.run.how === 'loc' && l.travel.run.loc)).toEqual(['grandtree_rootdoor']);
        }
    }
});
