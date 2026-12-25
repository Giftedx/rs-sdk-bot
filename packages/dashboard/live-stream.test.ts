import {expect,test} from 'bun:test';
import {gunzipSync} from 'node:zlib';
import {fleetSidesView} from './fleet-view';
import {projectItemExamine} from './item-examine';
import {liveFrame, startLiveStream} from './live-stream';

function frame(state:any, previous?:ReturnType<typeof liveFrame>) {
    const packed = liveFrame(state, previous);
    return {packed, data:JSON.parse(gunzipSync(packed.bytes).toString())};
}

test('only the public projection reaches the wire, including changes and removals', () => {
    const state = {now:100, pageVersion:'a', worldPlayers:5, bots:[
        {name:'Test', bank:['private'], inventory:['private'],pos:{x:1,z:2},combat:25},
        {name:'Practice',practice:true},
    ], control:{nonce:'private'}, sys:{host:'private'}, requests:['private']};
    const first = frame(state);
    expect(first.data.base).toBe(0);
    expect(first.data.fields.bots).toEqual([{name:'Test',combat:25}]);
    expect(JSON.stringify(first.data)).not.toContain('private');
    const next = frame({...state,now:102}, first.packed);
    expect(next.data.base).toBe(first.data.seq);
    expect(next.data.fields.bots).toBeUndefined();
    expect(next.data.fields.worldPlayers).toBeUndefined();
    const changed = frame({now:104,pageVersion:'a',bots:[{name:'Test',combat:26,bank:['private']}]},next.packed);
    expect(changed.data.rows).toEqual([[0,{name:'Test',combat:26}]]);
    expect(changed.data.remove).toContain('worldPlayers');
    expect(JSON.stringify(changed.data)).not.toContain('private');
    const empty = frame({now:106,pageVersion:'a',bots:[]},changed.packed);
    expect(empty.data.fields.bots).toEqual([]);
    expect(frame({...state,pageVersion:'b'},empty.packed).data.base).toBe(0);
    expect(()=>frame({...state,stateError:'private'})).toThrow();
});

test('the same prices, texts and fleet sides in another order are not sent again', () => {
    const items=[{id:1,name:'Rune axe'},{id:2,name:'Amulet'}],price=(name:string)=>({name,value:5,ask:null,bid:null});
    const state=(now:number,worn:typeof items)=>({now,pageVersion:'a',bots:worn.map((it,i)=>({name:'Bot'+i,equipment:[it]})),
        fleetSides:fleetSidesView([{side:'local',at:50,accounts:[{name:'Bot0',at:50}]}],[],now),
        economy:{supplies:[],pricesAt:1,...projectItemExamine({byId:{1:'An axe.',2:'Pretty.'},byName:{'rune axe':'An axe.',amulet:'Pretty.'}},worn),
            itemPricesById:{1:price('Rune axe'),2:price('Amulet')},itemPricesByName:{'rune axe':price('Rune axe'),amulet:price('Amulet')}}});
    const first=frame(state(100,items)),next=frame(state(102,[...items].reverse()),first.packed);
    expect(Object.keys(first.data.fields.economy.itemPricesByName)).toEqual(['amulet','rune axe']);
    expect(Object.keys(first.data.fields.economy.itemExamineByName)).toEqual(['amulet','rune axe']);
    expect(next.data.base).toBe(first.data.seq);
    expect(next.data.fields.economy).toBeUndefined();expect(next.data.fields.fleetSides).toBeUndefined();
});

test('a stream that gets no state says the cause once, and keeps trying', async () => {
    const ws:any={readyState:1,bufferedAmount:0,send(){},close(){}},lines:string[]=[];
    let reads=0;
    const stop=startLiveStream('test',()=>{reads++;return Promise.reject(Error('No fresh dashboard'));},()=>ws,undefined,line=>lines.push(line));
    try {
        for(const data of ['sync','idle','sync']){ws.onmessage({data});await Bun.sleep(0);}
        expect(reads).toBe(2);
        expect(lines).toEqual(['PUBLISH live stream: No fresh dashboard']);
    } finally {stop();}
});

test('viewer demand gates reads, coalesces updates and drops results after stop', async () => {
    const sent:unknown[]=[];
    const ws:any={readyState:1,bufferedAmount:0,send:(d:unknown)=>sent.push(d),close(){}};
    let reads=0,finish!:(s:any)=>void;
    const stop=startLiveStream('test',()=>{reads++;return new Promise(r=>finish=r);},()=>ws);
    try {
        ws.onopen();
        expect(reads).toBe(0);
        ws.onmessage({data:'sync'});
        ws.onmessage({data:'sync'});
        expect(reads).toBe(1);
        ws.onmessage({data:'idle'});
        finish({now:1,bots:[]});
        await Bun.sleep(0);
        expect(sent.filter(x=>typeof x!=='string')).toHaveLength(0);
    } finally {stop();}
});
