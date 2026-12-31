import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { skeletonWalkGoesOn, skeletonWalkMove, fallsWayOut, goOnInFalls, runWaterfall, TOMB_COFFIN_STAND, tombGoesOn, waterfallFood, prepareWaterfallPack, waterfallConserved, waterfallDialogue, waterfallResumeAtBookcase, dropWaterfallRunes, needsAlmeraTravel, talkToAlmera, waterfallPreRaftMissing, tombBanned, prayerAfterSpiders, waterfallEntryNeedsAltar, crateWayStep, waterfallLoneRat, waterfallShieldRat, waterfallLedgeMissing, WATERFALL_CROSS_PRAYER, WATERFALL_ALMERA_BURST, WATERFALL_HUDON_BURST, WATERFALL_BOLREN_START_PLAN, canUseBolrenMazeExit, sendWaterfallDialogBurst } from './waterfall';
import type { Session } from '../../packages/core/src/inprocess';
import { waterfallApproach } from './waterfall';
import { installHpFloor } from '../../packages/core/src/hp-floor';
import { watchRandomEvents } from '../../packages/core/src/randomevents';

test('the flee guard leaves the way out of the falls alone, and only there and only with no food', () => {
    const at = (worldX: number, worldZ: number) => ({ player: { worldX, worldZ }, prayers: { prayerPoints: 0 } });
    expect(fallsWayOut(at(2575, 9863), false)).toBe(true);
    expect(fallsWayOut(at(2575, 9863), true)).toBe(false);
    expect(fallsWayOut(at(2511, 3463), false)).toBe(false);
    expect(fallsWayOut(at(2543, 9818), false)).toBe(false);
    // The Moss giants on the walk from the barrel to the altar, and neither the barrel nor the altar.
    expect(fallsWayOut(at(2550, 3396), false)).toBe(true);
    expect(fallsWayOut(at(2550, 3396), true)).toBe(false);
    for (const [x, z] of [[2527, 3413], [2557, 3444], [2617, 3308]] as const) expect(fallsWayOut(at(x, z), false)).toBe(false);
});

// Hosted route 52696001101 seed 14, ticks 2389-2396: the spiders took the last prayer point, a hit of 1, one bread left.
async function spiderHit(goOn: boolean) {
    const at = [[2572, 9875, 10, 1], [2570, 9875, 9, 1], [2568, 9875, 10, 0], [2566, 9877, 10, 0], [2564, 9879, 10, 0], [2564, 9880, 10, 0]] as const;
    let i = 0;
    const lines: string[] = [], sent: any[] = [], listeners = new Set<() => void>();
    const state = () => {
        const [worldX, worldZ, hp, bread] = at[i]!;
        const spider = { index: 2685, id: 58, name: 'Shadow spider', combatLevel: 52, x: worldX + 1, z: worldZ, tileX: worldX + 1, tileZ: worldZ, distance: 1, reachable: true, targetIndex: i ? 32769 : -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        return {
            tick: 2389 + i, player: { index: 1, worldX, worldZ, level: 0, hp, maxHp: 10, lifeId: 1, isDead: false, animId: -1 }, prayers: { prayerPoints: 0, prayerLevel: 47, activePrayers: [] },
            skills: [{ name: 'Hitpoints', level: hp, baseLevel: 10 }, { name: 'Prayer', level: 0, baseLevel: 47 }],
            inventory: bread ? [{ id: 2309, slot: 6, count: 1, name: 'Bread', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }] : [],
            equipment: [], nearbyNpcs: [spider], nearbyPlayers: [], groundItems: [],
        };
    };
    const client = { selfSlot: 1, executeBotAction(a: any) { sent.push(a); return { success: true }; } };
    const s: any = {
        name: 'x', bot: {}, client, tick: () => 2389 + i, sdk: { getState: state, send: () => {}, handleMessage: () => {} }, ended: new Promise(() => {}),
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); }, direct: async (a: any) => client.executeBotAction(a),
    };
    const floor = installHpFloor(s, { log: l => { lines.push(l); }, stop: () => {} });
    if (goOn) goOnInFalls(s);
    const watcher = watchRandomEvents(s, { pf: null, ifReader: null, danger: new Map(), events: false, log: l => { lines.push(l); }, flee: { hp: 0.3, plannedLowHp: () => floor.isPlannedLowHp(), onSafe: () => {} } });
    try {
        for (; ; i++) { for (const cb of [...listeners]) cb(); await new Promise(r => setTimeout(r, 0)); if (i === at.length - 1) break; }
        // A guard that holds the script never answers this walk.
        const walk = await Promise.race([s.direct({ type: 'walkTo', x: 2564, z: 9880, running: true, reason: 'SDK' }), new Promise(r => setTimeout(() => r({ success: false }), 20))]) as any;
        return { lines, ate: sent.some(a => a.type === 'useInventoryItem'), turned: sent.some(a => a.type === 'walkTo' && a.reason !== 'SDK'), walk: walk.success as boolean };
    } finally { watcher.stop(); floor.stop(); }
}

test('a spider hit in the falls at 0 prayer points and 10 of 10 Hitpoints eats the bread and goes on to the door', async () => {
    const before = await spiderHit(false);
    expect(before.lines.some(l => /^EVENT flee_guard flee t=\d+ hp=10\/10 /.test(l))).toBe(true);
    expect(before.lines.some(l => /^HP_FLOOR escape hp=10\/10 floor=10 /.test(l))).toBe(true);
    expect(before).toMatchObject({ turned: true, walk: false });
    const now = await spiderHit(true);
    expect(now.lines.filter(l => /flee_guard flee|HP_FLOOR (escape|stop|dead)/.test(l))).toEqual([]);
    expect(now).toMatchObject({ ate: true, turned: false, walk: true });
});

// Hosted run 52698333641 seed 15: the quest is complete, and the account stands behind the fire giants at 2566,9901.
async function leaveAfterQuest(points: number) {
    let tick = 1, x = 2566, z = 9901, keyDoor = true;
    const listeners = new Set<() => void>(), sent: any[] = [];
    const skills: Record<string, number> = { Hitpoints: 10, Prayer: 47, Magic: 1, Attack: 60, Strength: 60 };
    const state = () => ({
        tick, player: { index: 1, name: 'x', worldX: x, worldZ: z, level: 0, hp: 10, maxHp: 10, lifeId: 1, respawnCount: 0, isDead: false, animId: -1 },
        prayers: { prayerPoints: points, prayerLevel: 47, activePrayers: Array.from({ length: 15 }, (_, i) => i === 14 && points > 0) },
        skills: Object.entries(skills).map(([name, level]) => ({ name, level: name === 'Prayer' ? points : level, baseLevel: level })),
        inventory: [{ id: 298, slot: 20, count: 1, name: 'Key', optionsWithIndex: [] }], equipment: [], nearbyNpcs: [], nearbyPlayers: [], groundItems: [], gameMessages: [], combatEvents: [], recentDialogs: [],
        nearbyLocs: keyDoor ? [{ id: 2002, x: 2568, z: 9893, distance: 1, optionsWithIndex: [] }] : [],
    });
    const act = (a: any) => {
        sent.push(a);
        if (a.type === 'useItemOnLoc' && a.locId === 2002) { keyDoor = false; x = 2568; z = 9893; }
        if (a.type === 'walkTo') { x = a.x; z = a.z; }
        if (a.type === 'interactLoc' && a.locId === 2000) { x = 2511; z = 3463; }
        if (a.type === 'interactLoc' && a.locId === 2022) { x = 2527; z = 3413; }
        return { success: true };
    };
    const skill = (name: string) => ({ name, level: skills[name] ?? 1, baseLevel: skills[name] ?? 1 });
    const s: any = {
        name: 'x', bot: {}, questFrom: 10, client: { selfSlot: 1, executeBotAction: act }, tick: () => tick, ended: new Promise(() => {}), direct: async (a: any) => act(a),
        sdk: { getState: state, getSkill: skill, getSkillXp: () => 0, getInventory: () => state().inventory, getEquipment: () => [], getDialog: () => null, send: () => {}, handleMessage: () => {} },
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
    };
    const clock = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 0);
    try {
        const error = await runWaterfall({ session: s, keepAlive: true, exitFalls: true, cap: 200 }).then(() => undefined, e => String(e));
        return { error, at: [x, z], sent };
    } finally { clearInterval(clock); }
}

for (const points of [19, 2, 0]) test(`an account inside the falls after the quest leaves by the ledge exit and the barrel with ${points} prayer points`, async () => {
    const out = await leaveAfterQuest(points);
    expect(out.error).toBeUndefined();
    expect(out.at).toEqual([2527, 3413]);
    // The key door, the two walks through the giant room, the hall, the ledge exit and the barrel, in this order.
    expect(out.sent.filter(a => ['useItemOnLoc', 'walkTo', 'interactLoc'].includes(a.type)).map(a => a.locId ?? `${a.x},${a.z}`))
        .toEqual([2002, '2568,9891', '2565,9883', '2564,9880', '2575,9863', 2000, 2022]);
});

test('the falls hand the low Hitpoints to the script on each way in and on the way out', () => {
    const source = readFileSync(join(import.meta.dir, 'waterfall.ts'), 'utf8');
    for (const name of ['coverHall = (): void', 'leaveHall = async ()']) {
        const from = source.indexOf(`const ${name}`);
        expect(from).toBeGreaterThan(0);
        expect(source.slice(from, from + 160)).toContain('goOnInFalls(s)');
    }
    // The rule stays on for the walk to the altar, and ends with the script.
    const out = source.indexOf('const leaveHall = async ()');
    expect(source.slice(out, source.indexOf('const reserveLow'))).not.toContain('plannedLowHp: undefined');
    expect(source.slice(source.lastIndexOf('} finally {'))).toContain('plannedLowHp: undefined');
});

test('a hit in the tomb with no food left goes on under Protect from Melee, and stops the run anywhere else', () => {
    const at = (worldX: number, worldZ: number, points = 30, on = true) => ({ player: { worldX, worldZ }, prayers: { prayerPoints: points, activePrayers: { 14: on } } });
    expect(tombGoesOn(at(2543, 9818), false)).toBe(true);
    expect(tombGoesOn(at(2543, 9818), true)).toBe(false);
    expect(tombGoesOn(at(2543, 9818, 0), false)).toBe(false);
    expect(tombGoesOn(at(2543, 9818, 30, false), false)).toBe(false);
    expect(tombGoesOn(at(2575, 9880), false)).toBe(false);
    expect(tombGoesOn(undefined, false)).toBe(false);
    // The guard has the prayer off between attacks.
    const guarded = { ...at(2542, 9817, 21, false), skills: [{ name: 'Prayer', level: 21, baseLevel: 47 }] };
    expect(tombGoesOn(guarded, false)).toBe(true);
    expect(tombGoesOn({ ...guarded, prayers: { prayerPoints: 0 } }, false)).toBe(false);
});

test('the route searches the coffin of the tomb from the side of the way in, out of the reach of its guardian', () => {
    const guardian = { x: 2542, z: 9819 }, stand = TOMB_COFFIN_STAND;
    // The coffin covers 2542,9811 and 2542,9812.
    expect(Math.abs(stand.x - 2542) + Math.max(0, stand.z - 9812, 9811 - stand.z)).toBe(1);
    // An NPC drops a target more than its wander range + 3 tiles from its start (Npc.ts targetWithinMaxRange).
    expect(Math.max(Math.abs(stand.x - guardian.x), Math.abs(stand.z - guardian.z))).toBeGreaterThan(6);
    expect(stand.z).toBeGreaterThan(9811);
    const source = readFileSync(join(import.meta.dir, 'waterfall.ts'), 'utf8');
    expect(source).toContain("walk('coffin', [[TOMB_COFFIN_STAND.x, TOMB_COFFIN_STAND.z, 0]])");
});

test('the walk to the chest of the tomb runs until the account has both amulets', async () => {
    const { wantsTombChest } = await import('./waterfall');
    const amulet = [{ id: 295, count: 1 }];
    expect(wantsTombChest([], [])).toBe(true);
    // One amulet: takeSpareAmulet wears it and searches the chest for the second.
    expect(wantsTombChest(amulet, [])).toBe(true);
    expect(wantsTombChest([], amulet)).toBe(true);
    expect(wantsTombChest(amulet, amulet)).toBe(false);
    const source = readFileSync(join(import.meta.dir, 'waterfall.ts'), 'utf8');
    expect(source.match(/^.*shield\.walk\(TOMB_CHEST_STAND\).*$/gm)?.map(line => line.trim())).toEqual(['if (wantsTombChest(inv(), s.sdk.getEquipment())) await shield.walk(TOMB_CHEST_STAND);']);
});

test('the allowance of low Hitpoints ends at the ground of the tombstone', () => {
    const at = (worldX: number, worldZ: number) => ({ player: { worldX, worldZ }, skills: [{ name: 'Prayer', level: 30, baseLevel: 47 }], prayers: { prayerPoints: 30, activePrayers: { 14: true } } });
    expect(tombGoesOn(at(2557, 3444), false)).toBe(true);
    for (const [x, z] of [[2561, 9844], [2543, 9851], [2565, 3444], [2557, 3451], [2527, 3413], [2617, 3308]] as const) expect(tombGoesOn(at(x, z), false)).toBe(false);
});

test('a Waterfall interaction resolves its target on arrival, without waiting for an unsent action', async () => {
    let walks = 0;
    const walk = async () => { walks++; };
    const find = () => walks ? 'ladder' : undefined;
    expect(await waterfallApproach(find, walk)).toBe('ladder');
    expect(await waterfallApproach(find, walk)).toBe('ladder');
    expect(walks).toBe(1);
    expect(await waterfallApproach(() => undefined, walk)).toBeUndefined();
    expect(walks).toBe(2);
});
function runeDropFixture(mode: 'moving' | 'missing-credit' | 'occupied' | 'neighbour' | 'unstable' = 'moving') {
    let tick = 0;
    const listeners = new Set<() => void>(), actions: { tick: number; action: any; z: number }[] = [];
    const state: any = { tick, player: { worldX: 2557, worldZ: 3443, level: 0, isDead: false },
        inventory: [556,557,555].map((id,slot) => ({ id, count: 6, slot })), groundItems: [] };
    if (mode === 'occupied') state.groundItems.push({ id: 556, count: 6, x: 2557, z: 3444 });
    if (mode === 'neighbour' || mode === 'missing-credit') state.groundItems.push({ id: 556, count: 6, x: 2557, z: 3443 });
    const timer = setInterval(() => {
        tick++; state.tick = tick;
        state.player.worldZ = mode === 'unstable' ? (tick % 2 ? 3444 : 3443) : tick === 2 ? 3443 : 3444;
        for (const cb of [...listeners]) cb();
    }, 1);
    const s = { tick: () => tick, onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        sdk: { getState: () => state, getStateAge: () => 0 }, direct: async (action: any) => {
            actions.push({ tick, action, z: state.player.worldZ });
            if (action.type === 'dropItem') {
                const item = state.inventory.find((i: any) => i.slot === action.slot)!;
                state.inventory = state.inventory.filter((i: any) => i !== item);
                if (mode !== 'missing-credit') state.groundItems.push({ ...item, x: 2557, z: 3444 });
            }
            return { success: true };
        } } as unknown as Session;
    return { s, state, actions, close: () => clearInterval(timer) };
}
test('owned rune drop waits for two stable publications after pending movement before sending one batch', async () => {
    const f = runeDropFixture();
    try {
        const receipt = await dropWaterfallRunes(f.s, () => false, 12);
        expect(receipt).toMatchObject({ x: 2557, z: 3444 });
        const drops = f.actions.filter(a => a.action.type === 'dropItem');
        expect(drops).toHaveLength(3); expect(drops.every(a => a.tick >= 4 && a.z === 3444)).toBe(true);
        expect(f.state.inventory).toEqual([]); expect(receipt.counts.every(c => c.count === 6)).toBe(true);
    } finally { f.close(); }
});
test('inventory debit and an unrelated neighbouring pile cannot substitute for owned ground credit', async () => {
    const f = runeDropFixture('missing-credit');
    try {
        await expect(dropWaterfallRunes(f.s, () => false, 9)).rejects.toThrow('stopped/stale/deadline');
        expect(f.actions.filter(a => a.action.type === 'dropItem')).toHaveLength(3);
        expect(f.state.inventory).toEqual([]); expect(f.state.groundItems).toHaveLength(1);
    } finally { f.close(); }
});
test('an occupied exact tile refuses before dropping; a neighbouring pile stays untouched', async () => {
    const f = runeDropFixture('occupied'), n = runeDropFixture('neighbour');
    try {
        await expect(dropWaterfallRunes(f.s, () => false, 12)).rejects.toThrow('empty tile');
        expect(f.actions.filter(a => a.action.type === 'dropItem')).toHaveLength(0);
        await dropWaterfallRunes(n.s, () => false, 12);
        expect(n.state.groundItems.find((i: any) => i.z === 3443).count).toBe(6);
    } finally { f.close(); n.close(); }
});
test('an unstable actor and an owner stop cannot send rune drops', async () => {
    const f = runeDropFixture('unstable'), stopped = runeDropFixture();
    try {
        await expect(dropWaterfallRunes(f.s, () => false, 7)).rejects.toThrow('stopped/stale/deadline');
        expect(f.actions.filter(a => a.action.type === 'dropItem')).toHaveLength(0);
        await expect(dropWaterfallRunes(stopped.s, () => true)).rejects.toThrow('stopped/stale/deadline');
        expect(stopped.actions).toEqual([]);
    } finally { f.close(); stopped.close(); }
});
test('old lobster thresholds remain6/9; owned fish30HP retains more than two max11hits', () => {
    expect(waterfallFood()).toMatchObject({ id: 379, heal: 12, eatAt: 6, crossAt: 9 });
    expect(waterfallFood('salmon')).toMatchObject({ id: 329, heal: 9, eatAt: 30, crossAt: 30, count: 16 });
    expect(waterfallFood('trout')).toMatchObject({ id: 333, heal: 7, eatAt: 30 });
    expect(() => waterfallFood('salmon', 20)).toThrow('margin'); expect(() => waterfallFood('salmon',30,18)).toThrow('food/count');
});
function fixture(short = false) {
    type Item = { id:number;count:number;slot:number;name:string };
    const inv:Item[] = [{id:309,count:1,slot:0,name:'Fly fishing rod'},{id:314,count:29,slot:1,name:'Feather'},{id:946,count:1,slot:2,name:'Knife'},{id:52,count:30,slot:3,name:'Arrow shaft'},{id:995,count:13,slot:4,name:'Coins'}];
    const equipment:Item[]=[{id:1277,count:1,slot:3,name:'Bronze sword'}];
    const bank:Item[]=[[954,2],[556,6],[557,6],[555,6],[329,381],[333,558],[995,25]].map(([id,count],slot)=>({id:id!,count:count!,slot,name:String(id)}));
    const listeners = new Set<()=>void>(); const timer=setInterval(()=>{for(const cb of [...listeners])cb();},1);
    const add=(items:Item[],id:number,count:number)=>{const i=items.find(i=>i.id===id);if(i)i.count+=count;else items.push({id,count,name:String(id),slot:items.length});};
    const s={sdk:{getState:()=>({player:{worldX:2654,worldZ:3283,level:0},bank:{items:bank}}),getInventory:()=>inv,getEquipment:()=>equipment},
        onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},bot:{openBank:async()=>({success:true}),closeBank:async()=>({success:true}),
        depositItem:async(item:Item)=>{const amount=inv.filter(i=>i.id===item.id).reduce((n,i)=>n+i.count,0);add(bank,item.id,amount);for(let i=inv.length-1;i>=0;i--)if(inv[i]!.id===item.id)inv.splice(i,1);return{success:true};},
        unequipItem:async(item:Item)=>{equipment.splice(equipment.indexOf(item),1);add(inv,item.id,item.count);return{success:true};},
        withdrawItem:async(item:Item,count:number)=>{const amount=short?1:count;item.count-=amount;if(item.id===954||item.id===329){for(let i=0;i<amount;i++)inv.push({id:item.id,count:1,slot:inv.length,name:item.name});}else add(inv,item.id,amount);return{success:true};}}
    } as unknown as Session;
    return{s,inv,bank,equipment,close:()=>clearInterval(timer)};
}
test('Mighty preparation stores knife/shafts/coins/wornweapon and loads only23ownedquest slots',async()=>{
    const f=fixture();try{const original=await prepareWaterfallPack(f.s,waterfallFood('salmon'));
        expect(original.get(995)).toBe(38);expect(original.get(1277)).toBe(1);expect(f.equipment).toEqual([]);
        for(const id of [309,314,946,52,995,1277])expect(f.bank.some(i=>i.id===id&&i.count>0)).toBe(true);
        expect(f.inv.length).toBe(21);expect(f.inv.filter(i=>i.id===329).length).toBe(16);expect(f.inv.some(i=>[946,52,995,1277].includes(i.id))).toBe(false);
    }finally{f.close();}
});
test('partial preparation withdrawal banks the actual leftovers before failing',async()=>{
    const f=fixture(true);try{await expect(prepareWaterfallPack(f.s,waterfallFood('salmon'))).rejects.toThrow('withdrawal shortfall');expect(f.inv).toEqual([]);expect(f.bank.find(i=>i.id===954)?.count).toBe(2);}finally{f.close();}
});
test('final asset proof allows only six consumed runes and actual confirmed food, not lost kit',()=>{
    const start=new Map([[329,381],[556,6],[557,6],[555,6],[946,1],[52,30],[995,38]]);
    const final=new Map([[329,375],[946,1],[52,30],[995,38]]);
    expect(waterfallConserved(start,final,329,6)).toBe(true);final.set(946,0);expect(waterfallConserved(start,final,329,6)).toBe(false);
});

function dialogueFixture(pages: any[]) {
    let tick=0; const clicks:number[]=[]; const listeners=new Set<()=>void>();
    const timer=setInterval(()=>{tick++;for(const cb of [...listeners])cb();},1);
    const s={tick:()=>tick,onTick:(cb:()=>void)=>{listeners.add(cb);return()=>listeners.delete(cb);},sdk:{
        getDialog:()=>pages[Math.min(tick,pages.length-1)],getState:()=>({player:{worldX:2512,worldZ:3481,level:0},gameMessages:[]}),
        sendClickDialog:async(index:number)=>{clicks.push(index);return{success:true};}
    }} as unknown as Session;
    return{s,clicks,close:()=>clearInterval(timer)};
}
test('mandatory dialogue needs positive proof; closed pages alone never complete it',async()=>{
    const f=dialogueFixture([{isOpen:true,allComponents:[{text:'Hello son'}],options:[]},{isOpen:false}]);
    try{const r=await waterfallDialogue(f.s,{proof:/fine alone/i,maxTicks:6});expect(r.ok).toBe(false);expect(r.proofSeen).toBe(false);expect(r.trace.length).toBeGreaterThan(0);}finally{f.close();}
});
test('mandatory dialogue captures component-only delayed proof then waits for closure',async()=>{
    const f=dialogueFixture([{isOpen:false},{isOpen:false},{isOpen:true,isWaiting:true,allComponents:[{text:"I'm fine alone."}]},{isOpen:true,allComponents:[{text:"Ok, I'll leave you to it."}],options:[]},{isOpen:false}]);
    try{const r=await waterfallDialogue(f.s,{proof:/fine alone/i,maxTicks:8});expect(r.ok).toBe(true);expect(r.proofSeen).toBe(true);expect(f.clicks).toEqual([0]);}finally{f.close();}
});
test('stage2 repeat dialogue is valid proof; unexpected choices stop without bare continue',async()=>{
    const f=dialogueFixture([{isOpen:true,allComponents:[{text:"I'll find that treasure soon"}],options:[{index:1,text:'Continue',buttonType:6}]},{isOpen:false}]);
    try{expect((await waterfallDialogue(f.s,{proof:/find that treasure soon/i,maxTicks:5})).ok).toBe(true);}finally{f.close();}
    const g=dialogueFixture([{isOpen:true,options:[{index:1,text:'Go away',buttonType:1}]}]);
    try{const r=await waterfallDialogue(g.s,{proof:/fine alone/i,maxTicks:5});expect(r.ok).toBe(false);expect(r.reason).toBe('unexpected choice');expect(g.clicks).toEqual([]);}finally{g.close();}
});
test('bookcase resume is explicit and restricted to the observed upstairs location',()=>{
    expect(waterfallResumeAtBookcase({worldX:2519,worldZ:3427,level:1})).toBe(true);
    expect(waterfallResumeAtBookcase({worldX:2519,worldZ:3427,level:0})).toBe(false);
    expect(waterfallResumeAtBookcase({worldX:2654,worldZ:3283,level:1})).toBe(false);
});
test('proof published during an awaited click is retained with its page diagnostics',async()=>{
    const f=dialogueFixture([{isOpen:true,allComponents:[{text:'Hello son'}],options:[]},
        {isOpen:true,isWaiting:true,pageId:42,allComponents:[{text:"I'm fine alone."}]}, {isOpen:false}]);
    f.s.sdk.sendClickDialog=async()=>{await new Promise<void>(resolve=>{let n=0;const off=f.s.onTick(()=>{if(++n===3){off();resolve();}});});return{success:true} as any;};
    try{const r=await waterfallDialogue(f.s,{proof:/fine alone/i,maxTicks:8});expect(r.ok).toBe(true);expect(JSON.stringify(r.trace)).toContain('fine alone');expect(JSON.stringify(r.trace)).toContain('42');}finally{f.close();}
});
test('a proved line still needs the final page to close; an ended guard stops further input',async()=>{
    const f=dialogueFixture([{isOpen:true,isWaiting:true,allComponents:[{text:"I'm fine alone."}]}]);
    try{const r=await waterfallDialogue(f.s,{proof:/fine alone/i,maxTicks:3});expect(r.ok).toBe(false);expect(r.proofSeen).toBe(true);expect(f.clicks).toEqual([]);
        expect((await waterfallDialogue(f.s,{proof:/fine alone/i,maxTicks:3,stop:()=>true})).reason).toBe('stopped');}finally{f.close();}
});
test('needsAlmeraTravel skips travel at preset/near Almera and travels from far/wrong-level starts',()=>{
    expect(needsAlmeraTravel({worldX:2522,worldZ:3494,level:0},false)).toBe(false);
    expect(needsAlmeraTravel({worldX:2600,worldZ:3100,level:0},true)).toBe(false);
    expect(needsAlmeraTravel({worldX:2606,worldZ:3093,level:0},false)).toBe(true);
    expect(needsAlmeraTravel({worldX:2522,worldZ:3494,level:1},false)).toBe(true);
    expect(needsAlmeraTravel(undefined,false)).toBe(true);
});

test('waterfallPreRaftMissing blocks empty or partial rune/rope inventories before boarding Almera raft', () => {
    expect(waterfallPreRaftMissing([])).toEqual(['rope(954)x1', 'air(556)x6', 'earth(557)x6', 'water(555)x6']);
    expect(waterfallPreRaftMissing([{ id: 954, count: 1 }, { id: 556, count: 6 }, { id: 557, count: 5 }, { id: 555, count: 6 }])).toEqual(['earth(557)x6']);
    expect(waterfallPreRaftMissing([{ id: 954, count: 1 }, { id: 556, count: 6 }, { id: 557, count: 6 }, { id: 555, count: 6 }])).toEqual([]);
});

test("Glarial's tombstone refuses weapons, tools, armour, arrows and runes; quest items and food pass", () => {
    for (const name of ['Bronze axe', 'Bronze pickaxe', 'Bronze dagger', 'Bronze sword', 'Wooden shield', 'Shortbow', 'Bronze arrows', 'Air rune', 'Body rune', 'Knife', 'Arrow shaft', 'Bow string', 'Leather gloves', 'Staff of air', 'Ball of wool', 'Needle', 'Thread', 'Leather', 'Logs', 'Willow logs', 'Clue scroll', 'Mystic robe top', 'Mystic boots', 'Bronze boots', 'Adamant boots', 'Rune boots', 'Splitbark greaves', 'Mirror shield']) {
        expect(tombBanned(name)).toBe(true);
    }
    for (const name of ["Glarial's pebble", "Glarial's amulet", 'Rope', 'Lobster', 'Shears', 'Bowl', 'Coins', 'Ghostspeak amulet', 'Book on baxtorian', 'Climbing boots', undefined]) {
        expect(tombBanned(name)).toBe(false);
    }
});

// Live MoreHaggis plan-05-waterfall: PRAYER_GUARD points [47,6], spider drains 46 -> 23 -> 12 -> 6 on the crate trip,
// then "RESULT fail insufficient prayer before the giant room at=2527,3413,0".
test('each shadow spider attack takes half the prayer, and a low resume prays before the raft', () => {
    expect(prayerAfterSpiders(46, 3)).toBe(6);
    expect(prayerAfterSpiders(47, 2)).toBe(12);
    expect(prayerAfterSpiders(1, 4)).toBe(1);
    expect(prayerAfterSpiders(12, 1)).toBeLessThan(WATERFALL_CROSS_PRAYER);
    expect(waterfallEntryNeedsAltar(6)).toBe(true);
    expect(waterfallEntryNeedsAltar(28)).toBe(true);
    expect(waterfallEntryNeedsAltar(29)).toBe(false);
    expect(waterfallEntryNeedsAltar(47)).toBe(false);
});

test('a stage 5 resume needs the ledge kit in the pack or worn', () => {
    const kit = [{ id: 295, count: 1 }, { id: 296, count: 1 }, { id: 954, count: 1 }, { id: 556, count: 6 }, { id: 557, count: 6 }, { id: 555, count: 6 }];
    expect(waterfallLedgeMissing(kit)).toEqual([]);
    expect(waterfallLedgeMissing(kit.filter(i => i.id !== 296))).toEqual(['urn(296)x1']);
    expect(waterfallLedgeMissing(kit.map(i => i.id === 557 ? { ...i, count: 5 } : i))).toEqual(['earth(557)x6']);
    // The runes are on the pillars from stage 8.
    expect(waterfallLedgeMissing(kit.slice(0, 3), 8)).toEqual([]);
    expect(waterfallPreRaftMissing([], 8)).toEqual(['rope(954)x1']);
});

test('the crossing restores prayer at the altar at both door checks, and a stage 5 resume enters by the ledge', () => {
    const src = readFileSync(join(import.meta.dir, 'waterfall.ts'), 'utf8');
    expect(src).not.toContain('insufficient prayer before the giant room');
    const loop = src.slice(src.indexOf("await dash('double door'"), src.indexOf('crossing = !inRoom;', src.indexOf("await dash('double door'")));
    expect(loop.match(/restoreAndReturn\(\)/g)?.length).toBe(2);
    expect(loop.indexOf("'open double door'")).toBeLessThan(loop.lastIndexOf('restoreAndReturn()'));
    const entry = src.slice(src.indexOf('if (fromLedge) {'), src.indexOf('if (!resume) {'));
    expect(entry).toContain('waterfallLedgeMissing');
    expect(entry.indexOf("rechargeAtAltar('resume')")).toBeLessThan(entry.indexOf('await enterFalls()'));
    expect(src).toContain("const fromLedge = !inFalls() && wayOn === 'ledge';");
});

// Hosted run 50663362398 s7: Almera stepped into the (2520,3498) alcove behind Chair (2520,3497) on the tick OpNpc
// landed, stranding naive pathing diagonally at (2521,3497) until talkTo timed out with "Dialog did not open".
test('the way from the crate to the double door turns back where the points fall below the reserve', () => {
    // The last spider stands beside the ledge exit (hosted run 52703534135: 11 points, then 6 at 2576,9875). The door is
    // 12 tiles past it, and the run there and back took 12 ticks in 51 of 60 starts.
    const src = readFileSync(join(import.meta.dir, 'waterfall.ts'), 'utf8');
    const dash = src.slice(src.indexOf('const dash = async'), src.indexOf('const quietRun = async'));
    const quiet = src.slice(src.indexOf('const quietRun = async'), src.indexOf('const walkMazeLeg'));
    for (const run of [dash, quiet]) {
        expect(run.indexOf('if (stop?.()) return;')).toBeGreaterThan(0);
        expect(run.indexOf('if (stop?.()) return;')).toBeLessThan(run.indexOf("type: 'walkTo'"));
    }
    // Without a way round the spiders the plain run takes over, with the same check.
    expect(quiet).toContain('return dash(label, [[x, z]], stop);');
    expect(src).toContain("await quietRun('double door', ...approachDoor, () => reserveLow() || drainedFar());");
    expect(src).toContain("await dash('double door', near(2589,9887,3) ? [[2584,9876], approachDoor] : [approachDoor], reserveLow);");
});

test('without WATERFALL_QUIET=1 the falls are played as before, and with it by the quiet way', () => {
    // The transpiler drops the branch that cannot run, so each text holds the steps of one player.
    const src = readFileSync(join(import.meta.dir, 'waterfall.ts'), 'utf8'), line = "const QUIET = process.env.WATERFALL_QUIET === '1';";
    expect(src.split(line)).toHaveLength(2);
    const played = (quiet: boolean) => {
        const js = new Bun.Transpiler({ loader: 'ts', target: 'bun', deadCodeElimination: true, define: { QUIET: String(quiet) } }).transformSync(src.replace(line, ''));
        // From the raft to the end of the quest, without the helpers that a player may leave unused.
        const calls = [...js.matchAll(/await (dash|quietRun|ratShield|quietShield|openHallDoor|leadRat)\(("[^"]*")?/g)].map(m => m[1] + (m[2] ?? ''));
        return { js, calls: calls.filter(c => !['dash', 'quietRun'].includes(c)) };
    };
    const off = played(false), on = played(true);
    const old = ['ratShield', 'dash"hall edge"', 'dash"falls crate"', 'dash"return to ledge exit"', 'dash"return with key"', 'dash"double door"'];
    const quiet = ['quietShield', 'quietRun"hall door"', 'openHallDoor', 'quietRun"falls crate"', 'quietRun"return to ledge exit"', 'quietRun"return with key"', 'quietRun"double door"'];
    for (const step of old) expect(off.calls).toContain(step);
    for (const step of quiet) expect(off.calls).not.toContain(step);
    for (const step of quiet) expect(on.calls).toContain(step);
    for (const step of old.filter(s => s !== 'dash"hall edge"')) expect(on.calls).not.toContain(step);
    // The old player waits 30 ticks for the rat, the quiet one 150, each in its own shield.
    expect(off.js).toMatch(/RAT_WAIT = 30\b/);
    const shield = src.slice(src.indexOf('const ratShield = async'), src.indexOf('// Bench: extra:waterfall-spiders'));
    expect(shield).toContain('s.tick() - from < RAT_WAIT');
    expect(shield).not.toContain('QUIET');
    expect(src.slice(src.indexOf('const quietShield = async'))).toContain('s.tick() - start < QUIET_RAT_WAIT');
    expect(src).toContain('const QUIET_RAT_WAIT = 110;');
    // The level pages: the old player opens the raised door with one step.
    expect(off.js).not.toContain('LOC.raisedDoor),');
    expect(src).toContain('QUIET && i < 24 && inBox(...WATERFALL_RAISED_ROOM)');
});

test('talkToAlmera retries transient dialog misses and reapproaches when Almera is unreachable', async () => {
    let talkCalls = 0, reapproachCalls = 0, open = false;
    const retryOk = await talkToAlmera({
        guard: async () => {},
        dialogOpen: () => open,
        findAlmera: () => ({ reachable: true }),
        reapproach: async () => { reapproachCalls++; },
        talkTo: async () => {
            talkCalls++;
            if (talkCalls === 1) return { success: false, message: 'Dialog did not open' };
            open = true;
            return { success: true, message: 'Talking to Almera' };
        },
        attempts: 4,
    });
    expect(retryOk).toEqual({ ok: true, attempts: 2 });
    expect(talkCalls).toBe(2);
    expect(reapproachCalls).toBe(0);

    // Closed door / wandered out of reach triggers reapproach before retrying.
    let reachCalls = 0, reachApproaches = 0, reachable = false;
    const doorOk = await talkToAlmera({
        guard: async () => {},
        dialogOpen: () => false,
        findAlmera: () => ({ reachable }),
        reapproach: async () => { reachApproaches++; reachable = true; },
        talkTo: async () => {
            reachCalls++;
            if (reachCalls === 1) return { success: false, message: 'Almera is not reachable from here' };
            return { success: true, message: 'Talking to Almera' };
        },
        attempts: 4,
    });
    expect(doorOk).toEqual({ ok: true, attempts: 2 });
    expect(reachApproaches).toBe(1);

    // Exhausted attempts report the last failure message.
    const exhausted = await talkToAlmera({
        guard: async () => {},
        dialogOpen: () => false,
        findAlmera: () => ({ reachable: true }),
        reapproach: async () => {},
        talkTo: async () => ({ success: false, message: 'Dialog did not open' }),
        attempts: 3,
    });
    expect(exhausted).toEqual({ ok: false, attempts: 3, message: 'Dialog did not open' });
});

test('canUseBolrenMazeExit enables Bolren exit only for non-Mighty runs before Tree Gnome Village starts', () => {
    expect(canUseBolrenMazeExit(undefined, false, 'not started')).toBe(true);
    expect(canUseBolrenMazeExit(undefined, true, 'not started')).toBe(false);
    expect(canUseBolrenMazeExit(undefined, false, 'started')).toBe(false);
    expect(canUseBolrenMazeExit(undefined, false, 'complete')).toBe(false);
    expect(canUseBolrenMazeExit(undefined, false, undefined)).toBe(false);
    expect(canUseBolrenMazeExit(false, false, 'not started')).toBe(false);
    expect(canUseBolrenMazeExit(true, true, 'not started')).toBe(true);
});

test('sendWaterfallDialogBurst writes RS2 continue and choice packets and respects Q_BURST=0', () => {
    const writes: Array<[number, number]> = [];
    let flushes = 0;
    let lastOp = -1;
    const mockSession = {
        client: {
            chatModalId: 972,
            writeOpcode: (op: number) => { lastOp = op; },
            out: { p2: (v: number) => { writes.push([lastOp, v]); } },
            flush: () => { flushes++; },
        },
    } as unknown as Session;
    expect(WATERFALL_ALMERA_BURST).toEqual(['R', 'R', 2462, 'R', 'R', 'R']);
    expect(WATERFALL_HUDON_BURST).toHaveLength(7);
    expect(WATERFALL_BOLREN_START_PLAN).toHaveLength(20);
    expect(sendWaterfallDialogBurst(mockSession, WATERFALL_ALMERA_BURST)).toBe(2);
    expect(flushes).toBe(1);
    expect(writes).toHaveLength(6);
    expect(writes[2]![1]).toBe(2462);
    const prev = process.env.Q_BURST;
    try {
        process.env.Q_BURST = '0';
        expect(sendWaterfallDialogBurst(mockSession, WATERFALL_ALMERA_BURST)).toBe(0);
    } finally {
        if (prev === undefined) delete process.env.Q_BURST; else process.env.Q_BURST = prev;
    }
});

test('the chest gives a second amulet once the first is worn, and the statue gets one from the pack', async () => {
    const { takeSpareAmulet, packAmulet } = await import('./waterfall');
    const world = (gives: boolean) => {
        let tick = 0; const pack = [{ id: 295, slot: 0, count: 1 }], worn: { id: number; slot: number; count: number }[] = [];
        const s = { tick: () => tick, onTick: (cb: () => void) => { const t = setInterval(() => { tick++; cb(); }, 1); return () => clearInterval(t); }, sdk: { getState: () => ({ tick, inventory: pack }), getInventory: () => pack, getEquipment: () => worn }, bot: {
            equipItem: async () => { worn.push(...pack.splice(0, 1)); return { success: true }; },
            unequipItem: async () => { pack.push(...worn.splice(0, 1)); return { success: true }; } } } as never;
        // quest_waterfall.rs2: the chest looks at the pack only.
        const search = async () => { tick++; if (gives && !pack.some(i => i.id === 295)) pack.push({ id: 295, slot: 0, count: 1 }); };
        return { s, search, pack, worn };
    };
    const w = world(true);
    expect(await takeSpareAmulet(w.s, w.search, () => false)).toBe(true);
    expect([w.pack.length, w.worn.length]).toEqual([1, 1]);
    await packAmulet(w.s);
    expect([w.pack.length, w.worn.length]).toEqual([1, 1]);
    const empty = world(false);
    expect(await takeSpareAmulet(empty.s, empty.search, () => false)).toBe(false);
    await packAmulet(empty.s);
    expect([empty.pack.length, empty.worn.length]).toEqual([1, 0]);
});

test('the shield against the spiders is the nearest rat beside the ledge door', () => {
    const at = { x: 2575, z: 9863 };
    const npc = (name: string, tileX: number, tileZ: number) => ({ name, tileX, tileZ });
    // Hosted route 52923943792 seed 7, tick 2443.
    expect(waterfallShieldRat([npc('Rat', 2576, 9872), npc('Rat', 2572, 9865), npc('Skeleton', 2582, 9876), npc('Rat', 2571, 9877)], at)).toMatchObject({ tileX: 2572, tileZ: 9865 });
    expect(waterfallShieldRat([npc('Rat', 2576, 9872), npc('Shadow spider', 2575, 9865)], at)).toBeNull();
    // Two attacks on the 33 points at the ledge door end below the reserve, one does not.
    expect(prayerAfterSpiders(33, 2)).toBeLessThan(WATERFALL_CROSS_PRAYER + 2);
    expect(prayerAfterSpiders(33, 1)).toBeGreaterThan(WATERFALL_CROSS_PRAYER);
});

test('the shield takes no rat with a shadow spider beside it', () => {
    const npc = (name: string, x: number, z: number) => ({ name, x, z }), at = { x: 2575, z: 9863 };
    // Hosted runs 52957634075 seed 11 and 52957642483 seed 17: the points fell from 33 to 16 and from 29 to 15 before the first hit.
    expect(waterfallLoneRat([npc('Rat', 2572, 9867), npc('Shadow spider', 2572, 9866)], at)).toBeNull();
    expect(waterfallLoneRat([npc('Rat', 2574, 9866), npc('Shadow spider', 2572, 9867)], at)).toBeNull();
    expect(waterfallLoneRat([npc('Rat', 2574, 9866), npc('Shadow spider', 2574, 9869)], at)?.x).toBe(2574);
    expect(waterfallLoneRat([npc('Rat', 2574, 9864), npc('Rat', 2572, 9867), npc('Shadow spider', 2574, 9864)], at)).toBeNull();
});

test('the way with the skeleton goes from the crate to the hall by the tiles of the hosted plays', () => {
    let at = { x: 2588, z: 9887 }, steps = 0;
    const seen = new Set<string>();
    while ((at.x !== 2579 || at.z !== 9876) && steps++ < 30) { at = crateWayStep(at.x, at.z); seen.add(`${at.x},${at.z}`); }
    expect(steps).toBe(16);
    for (const tile of ['2589,9885', '2589,9881', '2585,9877', '2584,9876', '2582,9876']) expect(seen.has(tile)).toBe(true);
});

test('the walk with the skeleton ends, also when each hit starts the cover again', () => {
    // Hosted run 52963521649, seed 12: 153 ticks on one tile, a fresh hit every 4 ticks, until the points and the Hitpoints were gone.
    let points = 25, ticks = 0;
    while (skeletonWalkGoesOn({ ticks, points, age: ticks % 4, there: false }) && ticks < 200) if (++ticks % 5 === 0) points--;
    expect([ticks, points]).toEqual([24, 21]);
    expect(skeletonWalkGoesOn({ ticks: 3, points: 7, age: 1, there: false })).toBe(false);
    expect([0, 1, 2, 6, 7].map(age => skeletonWalkGoesOn({ ticks: 3, points: 20, age, there: true }))).toEqual([false, false, true, true, false]);
});

test('the account goes back to a skeleton that is held up, and gets its next hit in time', () => {
    // Tiles west of the crate way. The skeleton walks a tile a tick, stands still in the tick of its hit, and something holds it at tile 5.
    const walk = (move: (gap: number, age: number) => 'on' | 'wait' | 'back') => {
        let me = 2, it = 1, hit = 0, oldest = 0;
        for (let tick = 1; tick <= 24; tick++) {
            if (me - it > 1) it = Math.min(5, it + 1); else if (tick - hit >= 4) hit = tick;
            oldest = Math.max(oldest, tick - hit);
            const next = move(me - it, tick - hit);
            me += next === 'on' ? 1 : next === 'back' ? -1 : 0;
        }
        return oldest;
    };
    expect(walk(skeletonWalkMove)).toBeLessThan(8);
    // The two rules before: a step at each tick, and a stop when the hit is due.
    expect(walk(gap => gap <= 2 ? 'on' : 'wait')).toBeGreaterThanOrEqual(8);
    expect(walk((gap, age) => gap <= 2 && age < 4 ? 'on' : 'wait')).toBeGreaterThanOrEqual(8);
});
