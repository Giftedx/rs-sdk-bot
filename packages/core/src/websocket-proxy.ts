// The live game server's identity. Owner claims, status rows and saved evidence store this exact name, so it never
// changes for a network move: gameDialAddress maps it to the address that is dialled.
export const LIVE_SERVER = 'rs-sdk-demo.fly.dev';
export const LIVE_BASE = `https://${LIVE_SERVER}`;
// The live server's game tick in ms: the engine default (vendor Environment.ts NODE_TICKRATE), and the measured rate
// of live deposit receipts (tick and wall time in one record). Hiscore snapshots store it as `tickMs`.
export const LIVE_TICK_MS = 400;
const GAME_DIAL_HOST = 'rs-sdk.maxbittker.com';
const LIVE_URL = new RegExp(`^(https:|wss:)//${LIVE_SERVER.replace(/\./g, '\\.')}(?=[/?#]|$)`);

// The live world has two names: LIVE_SERVER and the host that gameDialAddress dials for it. Live HaggisIron's bot.env
// names the dial host.
export const isLiveWorld = (server: unknown): server is string =>
    typeof server === 'string' && gameDialAddress(server) === gameDialAddress(LIVE_SERVER);

// Network addresses only: callers retain their configured server/base in ownership and saved evidence.
export function gameDialAddress(address:string):string {
    if(address===LIVE_SERVER)return GAME_DIAL_HOST;
    return address.replace(LIVE_URL,`$1//${GAME_DIAL_HOST}`);
}

// Bun WebSockets require an explicit proxy option; fetch already uses the
// inherited environment proxy. Keep game sockets on that same approved route.
export function gameSocketOptions(url:string|URL,protocols:string|string[]|Bun.WebSocketOptions|undefined,proxy:string):Bun.WebSocketOptions{
    const options:Bun.WebSocketOptions=typeof protocols==='string'?{protocols:[protocols]}:Array.isArray(protocols)?{protocols}:{...protocols};
    const target=new URL(url);
    if(target.protocol==='wss:'&&(target.hostname===LIVE_SERVER||target.hostname===GAME_DIAL_HOST))options.proxy??=proxy;
    return options;
}
// Every cloud side (cloud, claude-cloud, any other non-local FLEET_SIDE) reaches the game host through its environment
// proxy; the local PC has no proxy and keeps native sockets.
export function proxiesGameSockets(side:string|undefined,proxy:string|undefined):boolean{
    return !!proxy&&!!side&&side!=='local';
}
let installed=false;
export function installGameWebSocketProxy():void{
    const proxy=process.env.HTTPS_PROXY??process.env.https_proxy;
    if(installed||!proxiesGameSockets(process.env.FLEET_SIDE,proxy))return;
    const selectedProxy=proxy!;
    const Native=globalThis.WebSocket as typeof WebSocket & {new(url:string|URL,options:Bun.WebSocketOptions):WebSocket};
    globalThis.WebSocket=class extends Native{
        constructor(url:string|URL,protocols?:string|string[]|Bun.WebSocketOptions){super(url,gameSocketOptions(url,protocols,selectedProxy));}
    };
    installed=true;
}
