import { gzipSync } from 'node:zlib';
import { publicView } from './publish-relay';
import type { PriceIdentity } from './item-prices';

type Frame = {seq:number; version:unknown; fields:Map<string,string>; rows:string[]; bytes:Buffer<ArrayBuffer>};

// Compare only the public JSON. Replacing a row also removes any fields that disappeared.
export function liveFrame(state:any, previous?:Frame, drops:readonly (PriceIdentity|string)[]=[]):Frame {
    if (state?.stateError || !Array.isArray(state?.bots) || !Number.isFinite(state.now)) throw Error('Missing current state');
    const pub=publicView(state,drops);
    const seq=(previous?.seq??0)+1;
    const prior=previous?.version===pub.pageVersion && seq%30!==0 ? previous : undefined;
    const fields=new Map<string,string>(), rows=pub.bots.map((b:unknown)=>JSON.stringify(b));
    const changed:Record<string,unknown>={}, updates:[number,unknown][]=[];
    for(const [key,value] of Object.entries(pub)){
        if(key==='bots')continue;
        const json=JSON.stringify(value);
        if(json===undefined)continue;
        fields.set(key,json);
        if(prior?.fields.get(key)!==json)changed[key]=value;
    }
    if(!prior||prior.rows.length!==rows.length)changed.bots=pub.bots;
    else for(let i=0;i<rows.length;i++)if(rows[i]!==prior.rows[i])updates.push([i,pub.bots[i]]);
    const remove=prior?[...prior.fields.keys()].filter(k=>!fields.has(k)):[];
    const bytes=gzipSync(JSON.stringify({seq,base:prior?.seq??0,fields:changed,rows:updates,remove}),{level:3});
    return {seq,version:pub.pageVersion,fields,rows,bytes};
}

const url='wss://ha.ggis.xyz/runelite/live/publish';
function connect(secret:string) {
    const Native=globalThis.WebSocket as typeof WebSocket & {new(url:string,options:Bun.WebSocketOptions):WebSocket};
    return new Native(url,{headers:{Authorization:'Bearer '+secret}});
}

// A single outbound connection serves all viewers. No GitHub calls or command handling here.
export function startLiveStream(secret:string, read:()=>Promise<any>, dial=connect, drops:()=>readonly (PriceIdentity|string)[]=()=>[], report:(line:string)=>void=()=>{}){
    let socket:WebSocket|undefined, retry:ReturnType<typeof setTimeout>|undefined;
    let stopped=false,watching=false,busy=false,reset=false,failures=0,lastReply=0,lastCheck=0,reported=0;
    let previous:Frame|undefined;
    const tick=async()=>{
        const ws=socket;
        if(!ws)return;
        const now=Date.now();
        if(now-lastReply>75_000){disconnect(ws);return;}
        if(ws.readyState!==1||ws.bufferedAmount>256_000)return;
        if(now-lastCheck>=30_000){
            lastCheck=now;
            try{ws.send('ping');}catch{disconnect(ws);return;}
        }
        if(!watching||busy)return;
        busy=true;
        try{
            const state=await read();
            if(socket!==ws||!watching||ws.readyState!==1)return;
            const frame=liveFrame(state,reset?undefined:previous,drops());
            if(frame.bytes.length>1024*1024)throw Error('Large frame');
            ws.send(frame.bytes);
            previous=frame;reset=false;
        }catch(e){
            reset=true;
            // The stream tries again each 2 s, so one line stands for ten minutes of trouble.
            if(now-reported>=600_000){reported=now;report(`PUBLISH live stream: ${(e instanceof Error?e.message:String(e)).slice(0,200)}`);}
        }finally{busy=false;}
    };
    function reconnect(){
        if(!stopped)retry=setTimeout(open,Math.min(60_000,2000*2**Math.min(5,failures++))+Math.random()*1000);
    }
    function disconnect(ws:WebSocket){
        if(socket!==ws)return;
        socket=undefined;watching=false;previous=undefined;
        try{ws.close();}catch{}
        reconnect();
    }
    function open(){
        if(stopped)return;
        let ws:WebSocket;
        try{ws=dial(secret);}catch{reconnect();return;}
        socket=ws;lastCheck=lastReply=Date.now();
        ws.onopen=()=>{lastReply=Date.now();};
        ws.onclose=ws.onerror=()=>disconnect(ws);
        ws.onmessage=e=>{
            if(ws!==socket)return;
            lastReply=Date.now();failures=0;
            if(e.data==='idle'){watching=false;previous=undefined;}
            if(e.data==='sync'||e.data==='watch'&&!watching){
                const start=!watching;
                reset=true;watching=true;
                if(start)void tick();
            }
        };
    }
    open();
    const timer=setInterval(()=>void tick(),2000);
    return ()=>{stopped=true;clearInterval(timer);clearTimeout(retry);if(socket)disconnect(socket);};
}
