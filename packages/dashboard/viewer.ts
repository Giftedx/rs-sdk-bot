// Adapter for the reviewed rs-world build. The build runs as it is: the page talks to it by URL and message.
export const VIEWER_MANIFEST_SHA256='80608DC476126B84D8CDA0C5019CDB060B95C58808793FB77ED5CE44EF736733';
// Keep the reviewed local installation usable until its owner replaces it. Exports require the current build.
export function reviewedLocalViewer(hash: string): boolean {
    return hash === VIEWER_MANIFEST_SHA256
        || hash === '2D013BC9477613987C4F91AD6888041033FC7661DEA81F9189926DE25AB0F5E2'
        || hash === '11672C9DE919813E979434CC789FA471154E3B365958E6BDCC240B786D3E9C71'
        || hash === 'BD5183ACCBC2842ACB41DC9B93938060E3DCB40B626AC6CEC32E4C092225634E'
        || hash === '190852C21BF43EDCBA157B46B03F331365A987C06E95341BCC0D387AEA78DFAE'
        || hash === '88A59EDE3C3FEB2C2DCF9EC732FAAC6D7CA9DEF13C9E579C7D8EC2FAC3D03896'
        || hash === '2BE97CBB9CE138AA87F0740BB4B4ECE719AC58223A8611AD006BEF7C185A93B5'
        || hash === 'E1C83C0917A554F3D83D9B9F155B5E5B25AF52AD40286E69E48EC7EDED125533'
        || hash === '15F2691B15B236DB9C71446FDB2B3B3E67C8ADA741C06C9685734CDCD390067D'
        || hash === '6DF5104951E3574D680FC732660C61DCDF6E95269BECC3D3F6062D21FFD7E199'
        || hash === '430AB6532BE11C250D1D3758780F3E24A34A77BE4809CF36D8475A283969F6FC'
        || hash === '2913D275D8BD3F9C03B010CCF17C96784FA15140C2ADE051C2961A75EA1CE4A6'
        || hash === 'D7246D8505A2800ACBFCCF1585770843BA88DE48C81001076F5D5AC0595550AF'
        || hash === '11A2C030BCE161AAF5060B25EB243E7E3054AEDC2FDC4E695E124F0E7856AB02';
}

export function viewerAssetRoute(pathname:string):{root:'static'|'caches';relative:string}|'bad'|null {
    let decoded:string;try{decoded=decodeURIComponent(pathname);}catch{return 'bad';}
    const root=decoded.startsWith('/static/')?'static':decoded.startsWith('/caches/')?'caches':null;
    if(!root)return null;
    const relative=decoded.slice(8);
    if(!relative||relative.split('/').some(p=>!p||p==='..'||p==='.')||/[\\\x00-\x1f%:]/.test(relative))return 'bad';
    return {root,relative};
}

export const once = (text: string, from: string | RegExp, to: string, what: string) => {
    const count = typeof from === 'string' ? text.split(from).length - 1 : (text.match(new RegExp(from.source, from.flags.includes('g') ? from.flags : from.flags + 'g')) ?? []).length;
    if (count !== 1) throw Error(`${what}: expected one match, found ${count}`);
    return text.replace(from, () => to.replace(/\$1/g, () => (typeof from === 'string' ? '$1' : text.match(from)![1]!)));
};

// What the dashboard needs from the rs-world build, each as a text that the viewer source leaves in the main bundle
// (branch fleet-v2). The page drives these; a build without one stops the export.
export const VIEWER_FEATURES: [what: string, text: string][] = [
    ['transformed NPCs', '.visibleType'],
    ['game cache revalidation', 'caches.json",{cache:"no-cache"}'],
    ['floor limit in the shader', 'float(modelInfo.plane) > u_maxPlane'],   // a floor change reloads no square
    ['first floor limit', '.get("ml")'],                                    // ?ml=<floor>
    ['floor limit message', 'setFloorLimit('],                              // {maxLevel}
    ['prewarm message', 'setWarmTiles('],                                   // {warm:[[x,z],...]}
    ['prewarm step', 'warmStep('],
    ['flight from free camera', 'visibleMapCount'],
    ['steps without a tile', 'moveCode('],
    ['follow change timing', 'viewerTiming'],
    ['multi-view status', 'viewerMulti'],                                   // {multi:[names]}, the Fleet wall
    ['multi-view frame', 'multi-pane'],                                     // the bridge finds a clicked view by it
    ['multi-view number', 'dataset.pane'],                                  // the view's place in the asked order
    ['tiling message', 'setMultiLayout('],                                  // {multiLayout:{mode,main,gap,ratio,rows,cols,strip,animate,color}}
    ['sizes of rows and columns', 'rowShares'],                             // rows, cols: the shares; strip: the Focus strip
    ['view order message', 'setMultiOrder('],                               // {multiOrder:[names]}
    ['view focus message', 'setMultiFocus('],                               // {multiFocus:name}
    ['page-drawn frames', 'setMultiChrome('],                               // {multiChrome:false}
    ['tiling report', 'layoutInfo('],                                       // {viewerMultiLayout}: the rectangles for the page's frames
    ['moves at the display rate', 'needsEveryFrame('],                      // no frame limit while views move
    ['way back to the single view', 'onClosed'],                            // the kept view grows to the full frame
    ['markers message', 'setOverlay('],                                     // {overlay:{tiles,pies,lines,players,npcs,ground}}: RuneLite-style highlights
    ['markers layer', 'drawMarkers('],                                      // drawn under the names at the ground height of each tile
    ['capture message', 'requestCapture('],                                 // {capture:{id}}: the next frame as a JPEG
    ['capture reply', 'viewerCapture'],                                     // {viewerCapture:{id,url}} to the page that asked
    ['client camera preset', '.get("client")'],                             // ?client=1 close-up camera mode
    ['camera release event', 'atlasCameraReleased'],                        // notified when user releases camera follow
    ['address while following', 'searchParamsWrittenAt'],                   // the URL (camera, follow) is written every 500 ms while the camera moves
    ['own labels for each wall view', 'farLabelCopies'],                    // a wall view draws its own far-player names
    ['silent feed check', 'isSilent('],                                     // a feed socket with no data for 15 s is opened again
    ['still names drawn once', 'drawnKey'],                                 // a view whose names did not change keeps its canvas
    ['far players by square', 'addFarSquare('],                             // a wall view walks only the far players near it
    ['stale square loads dropped', 'finishLoad('],                          // a square load from before clearMaps() adds nothing
    ['content that the cache lacks', 'which this game cache does not hold'], // an unknown id draws nothing and logs one line
    ['connections to the hosts of its address only', '"connect-src "'],     // the second content policy; index.html holds the first
    ['report of a view with no world', 'atlasNoWorld'],                     // no WebGL2, or data that did not load
    ['own keys only', 'Arrow keys turn the camera'],                        // the view names its keys and leaves all others to the page
];
export function checkViewerBundle(text: string) {
    for (const [what, feature] of VIEWER_FEATURES) if (!text.includes(feature)) throw Error(`${what}: the rs-world build lacks ${feature}`);
    if ((text.match(/\.renderPainted\(/g) ?? []).length < 2) throw Error('Missing painted bodies in single or multi-view');
    return text;
}
// The build's own names for its entry files: asset-manifest.json is the one place that holds them.
export function viewerEntry(manifestText: string) {
    const files = JSON.parse(manifestText).files ?? {}, main = files['main.js'], css = files['main.css'];
    for (const p of [main, css]) if (typeof p !== 'string' || !/^\/static\/(?:js|css)\/[\w.-]+$/.test(p)) throw Error('asset-manifest.json names no main.js or main.css under /static/');
    return { main: main as string, css: css as string };
}

// Kept self-contained: only this function is serialized into the /viewer/ entry.
// A geometry draw followed by a screen present is not a promise that every tile loaded.
export function installViewerBridge(host:any) {
    let renderReady=false,feedConnected:boolean|null=null,failed=false,announced=false;
    let watch:object|null=null;   // the wait for a new frame after an error, see watchFrames
    // The feed sends the roster every 10 ticks: one that arrives while the scene loads waits here for the ready state.
    // The page takes a roster as new, so one older than the page's 30 s limit is dropped.
    let heldRoster:(()=>void)|null=null,heldRosterAt=0;
    let publishedFollow:string|null=null,publishedWorldMap=false,publishedCamera='',freeCameraPolls=0;
    const undo:(()=>void)[]=[];
    // The loading text names the step still open: the first drawn frame.
    const emit=(detail=!renderReady?'Loading the 3D world… drawing the first frame.':'3D world ready.',reason?:string)=>{
        if(host.parent===host)return;
        const state=failed?'error':renderReady?'ready':'loading';
        if(state==='ready'&&heldRoster){const send=heldRoster;heldRoster=null;if(Date.now()-heldRosterAt<30_000)send();}
        host.parent.postMessage({viewerState:{state,renderReady,feedConnected,detail,...(reason&&{reason})}},host.location.origin);
        if(state==='ready'&&!announced){announced=true;if(!watch)unpatchDraws();}
    };
    const fail=(detail:string,reason?:string)=>{failed=true;emit(detail,reason);};
    const url=new host.URL(host.location.href),cacheRoot=new host.URL('caches/',host.location.href).pathname;
    // Without WebGL2 no later try can help, so the page gets the reason. A browser can know WebGL2 and give no context.
    const glType=host.WebGL2RenderingContext,probe=glType&&host.document.createElement('canvas').getContext('webgl2');
    if(!probe){fail('WebGL2 is unavailable; use the 2D map.','webgl2');return;}
    probe.getExtension('WEBGL_lose_context')?.loseContext();
    emit('Loading a rendered geometry frame.');
    // The viewer shows a text in place of the world, so no frame will come. Its reason is 'webgl2' or 'load'.
    host.addEventListener('atlasNoWorld',(event:any)=>fail(String(event.detail?.text??'The 3D view has no world.'),event.detail?.reason));
    const fetch=host.fetch.bind(host);
    host.fetch=async(input:any,init:any)=>{
        let target:any;try{target=new host.URL(typeof input==='string'?input:input?.url??String(input),host.location.href);}catch{return fetch(input,init);}
        const response=await fetch(input,init);
        // The pinned loader resumes cached parts at EOF but accepts only 200/206. A confirmed complete prefix needs no new bytes.
        const cachePath=target.pathname.startsWith('/caches/')?target.pathname.slice(8):target.pathname.startsWith(cacheRoot)?target.pathname.slice(cacheRoot.length):'';
        if(response.status===416&&target.origin===host.location.origin&&!target.search&&!target.hash&&/^[A-Za-z0-9][A-Za-z0-9._-]*\/main_file_cache\.dat$/.test(cachePath)
            &&(!response.url||new host.URL(response.url,target.href).href===target.href)){
            const method=String(init?.method??input?.method??'GET').toUpperCase(),headers=new host.Headers(init?.headers??input?.headers);
            const range=/^bytes=([1-9]\d*)-9007199254740991$/.exec(headers.get('Range')||''),total=/^bytes \*\/([1-9]\d*)$/.exec(response.headers.get('Content-Range')||'');
            if(method==='GET'&&range&&total&&Number.isSafeInteger(Number(range[1]))&&Number.isSafeInteger(Number(total[1]))&&Number(range[1])===Number(total[1]))
                return new host.Response(null,{status:206,headers:{'Content-Length':'0','Content-Type':'application/octet-stream'}});
        }
        return response;
    };
    const context=new WeakMap<object,{geometry:boolean}>(),extensions=new Map<any,any>();
    const mainCanvas=(gl:any)=>gl.canvas?.tagName==='CANVAS'&&gl.canvas.isConnected===true&&gl.canvas.tabIndex===0&&gl.canvas.width>=32&&gl.canvas.height>=32;
    const record=(gl:any,count:number,instances:number)=>{
        if(failed||announced&&!watch||!mainCanvas(gl)||!(count>0&&instances>0))return;
        const screen=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)===null;
        if(screen&&watch)endWatch();
        if(announced)return;
        let state=context.get(gl);if(!state){state={geometry:false};context.set(gl,state);}
        if(!screen){if(count>6)state.geometry=true;}
        else if(state.geometry){state.geometry=false;host.requestAnimationFrame(()=>{if(!failed){renderReady=true;emit();}});}
    };
    const patch=(object:any,key:string,wrap:(original:any)=>any)=>{
        const original=object[key];if(typeof original!=='function')return;
        object[key]=wrap(original);undo.push(()=>{object[key]=original;});
    };
    const patchMultiDraw=(ext:any,gl:any)=>{
        for(const key of ['multiDrawElementsInstancedWEBGL','multiDrawArraysInstancedWEBGL'])patch(ext,key,draw=>function(this:any,...args:any[]){
            const result=draw.apply(this,args),arrays=key.includes('Arrays');
            const counts=args[arrays?3:1],instances=args[arrays?5:6],countOffset=args[arrays?4:2],instanceOffset=args[arrays?6:7],draws=args[arrays?7:8];
            // The viewer's PicoGL adapter supplies offset 0 for both arrays.
            if(countOffset===0&&instanceOffset===0&&counts&&instances)for(let i=0;i<Math.min(Number(draws),counts.length);i++)record(gl,Number(counts[i]),Number(instances[i]));
            return result;
        });
    };
    // The draw calls are patched only while the bridge waits for a frame: until the view is ready, and in a watch.
    const patchDraws=()=>{
        const proto=glType.prototype;
        for(const [key,countIndex,instanceIndex] of [['drawElements',1,-1],['drawArrays',2,-1],['drawElementsInstanced',1,4],['drawArraysInstanced',2,3]] as const)
            patch(proto,key,original=>function(this:any,...args:any[]){const result=original.apply(this,args);record(this,Number(args[countIndex]),instanceIndex<0?1:Number(args[instanceIndex]));return result;});
        patch(proto,'clear',original=>function(this:any,...args:any[]){const result=original.apply(this,args);if(this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)!==null){const state=context.get(this);if(state)state.geometry=false;}return result;});
        patch(proto,'getExtension',original=>function(this:any,name:string){
            const ext=original.call(this,name);
            if(ext&&/multi_draw/i.test(name)&&!extensions.has(ext)){extensions.set(ext,this);patchMultiDraw(ext,this);}
            return ext;
        });
        for(const [ext,gl] of extensions)patchMultiDraw(ext,gl);
    };
    const unpatchDraws=()=>{for(const restore of undo.splice(0))restore();};
    patchDraws();
    // One entity, one request or one frame of the viewer can fail while the rest goes on. So an error starts a watch, and
    // the view fails only if it draws nothing to the screen in FRAME_WAIT_MS. The first new frame ends the watch. An error
    // in a watch does not make it longer. The watch adds up the time between animation frames, at most 250 ms for each: a
    // hidden page has none, and a page that a long load blocks still gets its next frames.
    const FRAME_WAIT_MS=3000;
    const endWatch=()=>{watch=null;if(announced)unpatchDraws();};
    const watchFrames=()=>{
        if(failed||watch)return;
        const own=watch={};if(announced)patchDraws();
        let last=0,waited=0;
        const step=(now:number)=>{
            if(failed||watch!==own)return;
            if(last)waited+=Math.min(250,now-last);
            last=now;
            if(waited<FRAME_WAIT_MS){host.requestAnimationFrame(step);return;}
            endWatch();fail(renderReady?'The 3D view stopped after an error.':'The 3D view could not load.');
        };
        host.requestAnimationFrame(step);
    };
    // Ground items (RuneLite ground items). The live feed sends no obj, and no feed sends a private drop such as the loot
    // of an npc that one of our accounts killed. The page sends what our accounts see on the floor:
    // {botGround:[[x,z,level,id,count],...]}, at most 1000 rows. Each feed socket adds the change since its last tick to
    // the tick's zone records (w) as oa and od records, after the feed's own. An obj that the feed itself sends counts
    // first, so one pile shows once.
    let botGround:number[][]=[],groundVersion=0;
    // Respawn timers (RuneLite's Mining and Woodcutting plugins). The page sends the loc ids of depleted rocks and
    // stumps ({respawnWatch:[id,...]}, client-assets/resources.json). On the main view's feed, a loc change (la) to one of
    // them marks its tile depleted at that tick; a change to another loc, or a del (ld: back to the map's own loc), ends
    // it. A depleted loc in the snapshot of a newly held zone has no start tick (null). The page gets the list on each
    // change: {atlasDepleted:{tick, list:[[x, z, level, id, since]]}}. Only tiles inside the held area stay.
    let respawnWatch=new Set<number>(),mainFeed:any=null,depletedArea:{x:number;z:number;w:number;h:number}|null=null;
    const depleted=new Map<string,[number,number,number,number,number|null]>();
    // depletedSent: the page holds a list that is not empty. A cleared list reaches the page as an empty one.
    let depletedSent=false;
    const publishDepleted=(tick:number)=>{if(renderReady&&!failed&&host.parent!==host){host.parent.postMessage({atlasDepleted:{tick,list:[...depleted.values()]}},host.location.origin);depletedSent=depleted.size>0;}};
    const clearDepleted=()=>{const had=depleted.size>0||depletedSent;depleted.clear();depletedArea=null;if(had)publishDepleted(0);};
    const trackDepleted=(m:any)=>{
        if(!respawnWatch.size||!Array.isArray(m.w)&&!m.reset)return;
        let changed=false;
        if(m.reset&&depleted.size){depleted.clear();changed=true;}
        for(const r of Array.isArray(m.w)?m.w:[]){
            if(r?.e==='za'&&[r.x,r.z,r.w,r.h].every(Number.isFinite)){
                const fresh=!!r.r,old=depletedArea;depletedArea={x:r.x,z:r.z,w:r.w,h:r.h};
                for(const [k,v] of [...depleted])if(fresh||!(v[0]>=r.x&&v[0]<r.x+r.w&&v[1]>=r.z&&v[1]<r.z+r.h)||!old){depleted.delete(k);changed=true;}
                continue;
            }
            if((r?.e!=='la'&&r?.e!=='ld')||![r.x,r.z,r.l].every(Number.isSafeInteger))continue;
            const key=r.x+','+r.z+','+r.l;
            if(r.e==='la'&&respawnWatch.has(r.id)){if(!depleted.has(key)){depleted.set(key,[r.x,r.z,r.l,r.id,m.reset||Array.isArray(m.w)&&m.w[0]?.e==='za'?null:m.k]);changed=true;}}
            else if(depleted.delete(key))changed=true;
        }
        if(changed)publishDepleted(m.k);
    };
    const groundRow=(r:any)=>Array.isArray(r)&&r.length===5&&r.every(Number.isSafeInteger)&&r[0]>=0&&r[0]<16384&&r[1]>=0&&r[1]<16384&&r[2]>=0&&r[2]<4&&r[3]>=0&&r[3]<65536&&r[4]>=1&&r[4]<2**31;
    const Socket=host.WebSocket,openFeeds=new Set<any>();
    if(Socket)host.WebSocket=class extends Socket {
        constructor(address:any,protocols?:any){
            super(address,protocols);
            try{if(new host.URL(String(address),host.location.href).pathname==='/worldfeed'){
                // The first feed socket is the main view's: its area is the one the respawn timers follow.
                if(!mainFeed){mainFeed=this;clearDepleted();}
                this.addEventListener('open',()=>{openFeeds.add(this);feedConnected=true;emit();});
                this.addEventListener('close',()=>{openFeeds.delete(this);feedConnected=openFeeds.size>0;emit();if(mainFeed===this){mainFeed=openFeeds.values().next().value??null;clearDepleted();}});
                this.addEventListener('error',()=>{openFeeds.delete(this);feedConnected=openFeeds.size>0;emit();});
                // The viewer reads the feed through onmessage: it gets each message with our accounts' floor items added.
                let accessor:any=null;for(let p=Socket.prototype;p&&!accessor;p=Object.getPrototypeOf(p))accessor=Object.getOwnPropertyDescriptor(p,'onmessage');
                // The feed sends one full roster (p), then changes (d:1): lv slots that left, j rows that joined or changed,
                // m [slot,x,z,level,combat?] moves. The viewer applies changes itself. The bridge's own listener needs every
                // player, so there each change becomes a full roster once an initial full frame has arrived.
                const rosterRows=new Map<number,any[]>();let hasFullRoster=false;
                const fullRoster=(event:any)=>{
                    if(typeof event?.data!=='string'||event.data.length>2_000_000||!event.data.includes('"roster"'))return event;
                    try{
                        const m=JSON.parse(event.data);if(m.t!=='roster')return event;
                        if(Array.isArray(m.p)){hasFullRoster=true;rosterRows.clear();for(const r of m.p)if(Array.isArray(r))rosterRows.set(r[0],r);return event;}
                        if(!hasFullRoster)return event;
                        for(const slot of Array.isArray(m.lv)?m.lv:[])rosterRows.delete(slot);
                        for(const r of Array.isArray(m.j)?m.j:[])if(Array.isArray(r))rosterRows.set(r[0],r);
                        for(const r of Array.isArray(m.m)?m.m:[]){const row=Array.isArray(r)?rosterRows.get(r[0]):undefined;if(row){row[2]=r[1];row[3]=r[2];row[4]=r[3];if(r.length>4)row[5]=r[4];}}
                        return new host.MessageEvent('message',{data:JSON.stringify({t:'roster',k:m.k,p:[...rosterRows.values()],npcs:m.npcs}),origin:event.origin});
                    }catch{/* not JSON: left as it is */}
                    return event;
                };
                // The viewer keeps the objs of the zones in the held area (za): a reset (r) starts every zone again, and an
                // area change keeps only the zones in both areas. For each tile and type ("x,z,level,id") the bridge keeps
                // two lists of counts. `feed` is the feed's own piles in the feed's order: oa adds one at the end, od
                // deletes the first, oc changes the first of the old count, else the first. `view` is what the viewer draws,
                // in its order, by the viewer's own rules (rs-world WorldState): the same rules over the feed's records and
                // the bridge's. The viewer should draw the feed's piles, then the bridge's. When `view` differs from that,
                // the bridge deletes every pile of that type on the tile and adds them again in that order.
                let area:{x:number;z:number;w:number;h:number}|null=null,seenVersion=-1;
                const feedPiles=new Map<string,number[]>(),viewPiles=new Map<string,number[]>();
                const inArea=(a:typeof area,x:number,z:number)=>!!a&&x>=a.x&&x<a.x+a.w&&z>=a.z&&z<a.z+a.h;
                const apply=(map:Map<string,number[]>,g:string,r:any)=>{
                    const list=map.get(g)??[];
                    if(r.e==='oa'){if(r.id>=0&&r.n>=1)list.push(r.n);}
                    else if(r.e==='od')list.shift();
                    else if(r.n>=1&&list.length){const i=list.indexOf(r.n0);list[i>=0?i:0]=r.n;}
                    list.length?map.set(g,list):map.delete(g);
                };
                const addGround=(event:any)=>{
                    if(typeof event?.data!=='string'||event.data.length>2_000_000||!event.data.includes('"tick"'))return event;
                    // With the same rows and no area or obj change, the result is the same as last tick: nothing to add.
                    if(seenVersion===groundVersion&&!/"(?:za|oa|od|oc|reset)"/.test(event.data))return event;
                    let m:any;try{m=JSON.parse(event.data);}catch{return event;}
                    if(m?.t!=='tick')return event;
                    const w=Array.isArray(m.w)?m.w:[];
                    if(m.reset){feedPiles.clear();viewPiles.clear();}
                    for(const r of w){
                        if(r?.e==='za'&&[r.x,r.z,r.w,r.h].every(Number.isFinite)){
                            const next={x:r.x,z:r.z,w:r.w,h:r.h};
                            if(r.r){feedPiles.clear();viewPiles.clear();}
                            else for(const map of [feedPiles,viewPiles])for(const g of [...map.keys()]){const [x,z]=g.split(',').map(Number) as [number,number];if(!inArea(area,x,z)||!inArea(next,x,z))map.delete(g);}
                            area=next;
                        }else if((r?.e==='oa'||r?.e==='od'||r?.e==='oc')&&[r.x,r.z,r.l,r.id].every(Number.isSafeInteger)){
                            const g=`${r.x},${r.z},${r.l},${r.id}`;apply(feedPiles,g,r);apply(viewPiles,g,r);
                        }
                    }
                    seenVersion=groundVersion;
                    const want=new Map<string,number[]>();
                    if(area)for(const row of botGround){
                        if(!inArea(area,row[0]!,row[1]!))continue;
                        const g=row.slice(0,4).join(','),list=want.get(g)??[];list.push(row[4]!);want.set(g,list);
                    }
                    const add:any[]=[];
                    for(const g of new Set([...viewPiles.keys(),...want.keys()])){
                        const feed=feedPiles.get(g)??[],view=viewPiles.get(g)??[];
                        // A pile that the feed itself sends is not added again: each feed pile takes away one row of its count.
                        const ours=[...want.get(g)??[]];
                        for(const n of feed){const i=ours.indexOf(n);if(i>=0)ours.splice(i,1);}
                        const next=[...feed,...ours];
                        if(view.length===next.length&&view.every((n,i)=>n===next[i]))continue;
                        const [x,z,l,id]=g.split(',').map(Number);
                        for(let i=0;i<view.length;i++)add.push({e:'od',x,z,l,id});
                        for(const n of next)add.push({e:'oa',x,z,l,id,n});
                        next.length?viewPiles.set(g,next):viewPiles.delete(g);
                    }
                    if(!add.length)return event;
                    m.w=[...w,...add];
                    return new host.MessageEvent('message',{data:JSON.stringify(m),origin:event.origin});
                };
                if(accessor?.set){let handler:any=null;Object.defineProperty(this,'onmessage',{configurable:true,get:()=>handler,set:(fn:any)=>{handler=fn;accessor.set.call(this,typeof fn==='function'?(event:any)=>fn.call(this,addGround(event)):fn);}});}
                const names=new Map<number,string>(),seenChat=new Set<string>();
                // Opponent information (RuneLite opponentinfo): what the followed player faces (fe: an npc nid, or
                // 32768 + a player slot) and that entity's hitpoints, which the feed sends with each hitmark.
                const faces=new Map<number,number>(),npcs=new Map<number,{t?:number;hp?:[number,number]}>(),playerHp=new Map<number,[number,number]>();let publishedOpponent='null';
                const hp=(v:any):[number,number]|undefined=>Array.isArray(v)&&v.length===2&&v.every((n:any)=>Number.isFinite(n))?[v[0],v[1]]:undefined;
                this.addEventListener('message',(raw:any)=>{
                    const event=fullRoster(raw);
                    if(typeof event.data!=='string'||event.data.length>2_000_000)return;
                    let message:any;try{message=JSON.parse(event.data);}catch{return;}
                    if(message.t==='roster'&&Array.isArray(message.p)){
                        for(const p of message.p)if(Array.isArray(p)&&typeof p[0]==='number'&&typeof p[1]==='string')names.set(p[0],p[1]);
                        // The page's own data can be minutes old; each roster is the full list of players online now.
                        const sendRoster=()=>host.parent.postMessage({atlasRoster:{players:message.p.filter((p:any)=>Array.isArray(p)&&typeof p[1]==='string'&&[p[2],p[3],p[4],p[5]].every(Number.isFinite)).map((p:any)=>[p[1],p[2],p[3],p[4],p[5]])}},host.location.origin);
                        if(host.parent!==host&&!failed){if(renderReady)sendRoster();else{heldRoster=sendRoster;heldRosterAt=Date.now();}}
                    }
                    if(message.t==='tick'&&mainFeed===this)trackDepleted(message);
                    if(message.t==='tick'){
                        if(message.reset){faces.clear();npcs.clear();playerHp.clear();}
                        for(const r of Array.isArray(message.p)?message.p:[]){if(typeof r?.i!=='number')continue;if(r.f){faces.delete(r.i);playerHp.delete(r.i);}if(typeof r.fe==='number')r.fe<0?faces.delete(r.i):faces.set(r.i,r.fe);const h=hp(r.hp);if(h)playerHp.set(r.i,h);}
                        for(const r of Array.isArray(message.n)?message.n:[]){if(typeof r?.i!=='number')continue;const e=r.f?{}:npcs.get(r.i)??{};if(typeof r.t==='number')e.t=r.t;const h=hp(r.hp);if(h)e.hp=h;npcs.set(r.i,e);}
                        for(const i of Array.isArray(message.rp)?message.rp:[]){faces.delete(i);playerHp.delete(i);}
                        for(const i of Array.isArray(message.rn)?message.rn:[])npcs.delete(i);
                        if(renderReady&&!failed&&host.parent!==host){
                            // The viewer writes its URL up to a second late: until it names the page's new follow, the
                            // name there is the old player's, and so would be the opponent.
                            const follow=(pageFollowPolls>0&&pageFollow)||new host.URL(host.location.href).searchParams.get('follow')?.toLowerCase();let slot:number|undefined;
                            if(follow)for(const [i,n] of names)if(n.toLowerCase()===follow){slot=i;break;}
                            const fe=slot==null?undefined:faces.get(slot);let opponent:any=null;
                            // Shown once the target has taken a hit, as RuneLite shows it in combat, not for talk or pickpocketing.
                            if(fe!=null&&fe>=32768){const h=playerHp.get(fe-32768),n=names.get(fe-32768);if(h&&n)opponent={kind:'player',name:n,hp:h};}
                            else if(fe!=null){const e=npcs.get(fe);if(e?.hp&&e.t!=null)opponent={kind:'npc',type:e.t,hp:e.hp};}
                            const key=JSON.stringify(opponent);if(key!==publishedOpponent){publishedOpponent=key;host.parent.postMessage({atlasOpponent:opponent},host.location.origin);}
                        }
                    }
                    if(message.t!=='tick'||!Array.isArray(message.p)||!renderReady||failed||host.parent===host)return;
                    for(const p of message.p){
                        if(typeof p.ch!=='string'||typeof p.i!=='number'||!names.has(p.i))continue;
                        const key=String(message.k)+':'+p.i+':'+p.ch;
                        if(seenChat.has(key))continue;seenChat.add(key);if(seenChat.size>500)seenChat.delete(seenChat.values().next().value!);
                        host.parent.postMessage({atlasChat:{key,name:names.get(p.i)!,text:p.ch.slice(0,500)}},host.location.origin);
                    }
                });
            }}catch{/* Non-feed sockets do not affect readiness. */}
        }
    };
    // The page's minimap stands in for the viewer's own (hidden by client-viewer.css): its compass and world-map buttons
    // press the viewer's, which stay in the page for this.
    let pageFollow='',pageFollowPolls=0;
    const releaseFollow=()=>{
        const button=host.document?.querySelector('.live-follow button');if(!button)return false;
        button.click();freeCameraPolls=0;
        const url=new host.URL(host.location.href);publishedFollow=url.searchParams.get('follow');
        // Native Stop can leave the URL unchanged until the camera next moves.
        // Remove the released target before the URL relay can select it again.
        if(host.history?.replaceState){url.searchParams.delete('follow');host.history.replaceState(host.history.state,'',url.href);publishedFollow=null;}
        return true;
    };
    // Multi-view (the page's Fleet wall). {multi} and {multiOrder} are lists of at most 16 different player names;
    // {multiDistance} is 16 to 128 tiles; {multiFocus} and the main view are a name or a
    // view number; {multiLayout} holds only the keys below, each in its range; {multiChrome} is true or false. This
    // listener runs before the viewer's own: a message from another sender, or with another value, stops here.
    let multiAsked:string[]=[],multiDown:{x:number;y:number;pane:number}|null=null,multiHover=-1;
    const multiName=(n:any)=>typeof n==='string'&&/^[A-Za-z0-9_-](?:[A-Za-z0-9_ -]{0,10}[A-Za-z0-9_-])?$/.test(n);
    const validMulti=(list:any)=>Array.isArray(list)&&list.length<=16&&list.every(multiName)&&new Set(list.map((n:string)=>n.toLowerCase())).size===list.length;
    const multiView=(v:any)=>multiName(v)||Number.isInteger(v)&&v>=0&&v<16;
    const multiShares=(v:any)=>Array.isArray(v)&&v.length<=16&&v.every((n:any)=>typeof n==='number'&&n>0&&n<=1);
    const layoutRules:Record<string,(v:any)=>boolean>={rows:multiShares,cols:multiShares,strip:v=>v===0||typeof v==='number'&&v>=0.1&&v<=0.45,mode:v=>['grid','main','focus','columns'].includes(v),main:multiView,gap:v=>Number.isInteger(v)&&v>=0&&v<=24,ratio:v=>typeof v==='number'&&v>=0.5&&v<=0.8,animate:v=>typeof v==='boolean',color:v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)};
    const multiRules:Record<string,(v:any)=>boolean>={multi:validMulti,multiOrder:validMulti,multiDistance:v=>Number.isInteger(v)&&v>=16&&v<=128,multiFocus:multiView,multiChrome:v=>typeof v==='boolean',
        multiLayout:v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>Object.hasOwn(layoutRules,k)&&layoutRules[k]!(v[k]))};
    const validPanTo=(v:any)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&typeof v.x==='number'&&Number.isFinite(v.x)&&v.x>=0&&v.x<16384&&typeof v.z==='number'&&Number.isFinite(v.z)&&v.z>=0&&v.z<16384&&(v.level===undefined||(Number.isInteger(v.level)&&v.level>=0&&v.level<=3));
    const closeWorldMap=()=>{
        const modal=host.document?.querySelector?.('.worldmap-modal-overlay');
        if(!modal)return;
        const closeBtn=modal.querySelector?.('.worldmap-close-button,.worldmap-close,.close,button');
        if(closeBtn?.click)closeBtn.click();
        else if(typeof host.KeyboardEvent==='function')(modal.querySelector?.('.worldmap-modal')??modal).dispatchEvent?.(new host.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        if(!host.document?.querySelector?.('.worldmap-modal-overlay')&&publishedWorldMap){publishedWorldMap=false;if(renderReady&&!failed&&host.parent!==host)host.parent.postMessage({atlasWorldMap:false},host.location.origin);}
    };
    host.addEventListener('message',(event:any)=>{
        const data=event.data,keys=data&&typeof data==='object'?Object.keys(multiRules).filter(k=>k in data):[];
        if(keys.length){
            const ours=event.origin===host.location.origin&&event.source===host.parent;
            if(!ours||keys.some(k=>!multiRules[k]!(data[k]))){event.stopImmediatePropagation();return;}
            if('multi' in data){multiAsked=data.multi.slice();multiHover=-1;if(multiAsked.length)closeWorldMap();}
            // The viewer puts the listed views first and keeps the others in their order: the view numbers follow.
            if('multiOrder' in data){const left=multiAsked.slice(),first:string[]=[];for(const n of data.multiOrder){const i=left.findIndex(a=>a.toLowerCase()===n.toLowerCase());if(i>=0)first.push(left.splice(i,1)[0]!);}multiAsked=[...first,...left];}
        }
        if(data&&typeof data==='object'&&'panTo' in data){
            const ours=event.origin===host.location.origin&&event.source===host.parent;
            if(!ours||!validPanTo(data.panTo)){event.stopImmediatePropagation();return;}
            freeCameraPolls=0;pageFollow='';pageFollowPolls=0;publishedFollow=null;
            const cur=new host.URL(host.location.href);
            if(cur.searchParams.has('follow')&&host.history?.replaceState){cur.searchParams.delete('follow');host.history.replaceState(host.history.state,'',cur.href);}
        }
        if(event.origin!==host.location.origin||event.source!==host.parent||!event.data||typeof event.data!=='object')return;
        if('botGround' in event.data){const rows=event.data.botGround;if(Array.isArray(rows)&&rows.length<=1000&&rows.every(groundRow)){botGround=rows.map((r:number[])=>r.slice());groundVersion++;}}
        if('respawnWatch' in event.data){const ids=event.data.respawnWatch;if(Array.isArray(ids)&&ids.length<=64&&ids.every((n:any)=>Number.isSafeInteger(n)&&n>=0&&n<65536)){const next=new Set<number>(ids);if(next.size!==respawnWatch.size||[...next].some(n=>!respawnWatch.has(n))){respawnWatch=next;clearDepleted();}}}
        if(event.data.atlasCompass===true)host.document?.querySelector('.minimap-container .compass')?.click();
        if(event.data.atlasOpenWorldMap===true)host.document?.querySelector('.minimap-container .worldmap-icon')?.click();
        if(event.data.atlasCloseWorldMap===true)closeWorldMap();
        // The viewer writes its URL only when its camera rests. The name in the URL at a page follow is the old one.
        if(typeof event.data.follow==='string'){freeCameraPolls=0;publishedFollow=new host.URL(host.location.href).searchParams.get('follow');pageFollow=event.data.follow.toLowerCase();pageFollowPolls=20;}
        if(event.data.atlasFreeCamera===true){freeCameraPolls=10;pageFollow='';releaseFollow();}
    });
    // The viewer reports a click on a view only to a page that loads it with embed=1. This page loads it with embed=0,
    // so the bridge reports it: the main button pressed and released in one view, within 8 px. A view carries its number
    // in the asked order (data-pane); a view that closes carries none. Views that move can cross: the one drawn last
    // (the highest z-index) is on top. The page gets the name it asked for.
    const paneAt=(event:any)=>{
        const panes=[...(host.document?.querySelectorAll?.('.multi-view .multi-pane[data-pane]')??[])];
        if(event.target?.tagName!=='CANVAS'||panes.length!==multiAsked.length)return -1;
        let hit=-1,top=-1;
        for(const p of panes as any[]){
            const r=p.getBoundingClientRect(),i=Number(p.dataset?.pane),z=Number(p.style?.zIndex)||0;
            if(event.clientX>=r.left&&event.clientX<r.right&&event.clientY>=r.top&&event.clientY<r.bottom&&Number.isInteger(i)&&i>=0&&i<multiAsked.length&&z>=top){hit=i;top=z;}
        }
        return hit;
    };
    // The page highlights the view under the pointer: it gets the view number when that changes, and -1 for none.
    const hover=(pane:number)=>{
        if(pane===multiHover)return;multiHover=pane;
        if(renderReady&&!failed&&host.parent!==host)host.parent.postMessage({viewerMultiHover:pane},host.location.origin);
    };
    host.addEventListener('pointermove',(event:any)=>{if(multiAsked.length)hover(paneAt(event));},true);
    host.addEventListener('pointerout',(event:any)=>{if(multiAsked.length&&!event.relatedTarget)hover(-1);},true);
    if(url.searchParams.get('embed')!=='1'){
        host.addEventListener('pointerdown',(event:any)=>{multiDown=multiAsked.length&&event.button===0?{x:event.clientX,y:event.clientY,pane:paneAt(event)}:null;},true);
        host.addEventListener('pointerup',(event:any)=>{
            const down=multiDown;multiDown=null;
            if(!down||down.pane<0||down.pane!==paneAt(event)||Math.hypot(event.clientX-down.x,event.clientY-down.y)>8)return;
            if(!renderReady||failed||host.parent===host)return;
            const name=multiAsked[down.pane];
            if(!name)return;
            host.parent.postMessage({viewerMultiPick:name,index:down.pane},host.location.origin);
        },true);
    }
    // The page owns the account order: [ and ] step through its accounts, not through every online player.
    // While the wall is open its keys go to the page and not to the viewer's camera: arrows and h j k l, Enter, Space,
    // 1 to 9, f, ? and Escape. The \ key opens and closes the wall. F5 loads the page again: no later listener in this
    // frame gets it, also not the page's own key handler, which the hosted copy binds here.
    host.addEventListener('keydown',(event:any)=>{
        if(event.key==='F5'){event.stopImmediatePropagation();return;}
        const plain=!event.ctrlKey&&!event.altKey&&!event.metaKey&&!/^(?:INPUT|SELECT|TEXTAREA)$/.test(event.target?.tagName??'');
        const wallKey=plain&&typeof event.key==='string'&&(event.key==='\\'||multiAsked.length>0&&/^(?:Arrow(?:Left|Right|Up|Down)|[hjklfHJKLF1-9? ]|Enter|Escape)$/.test(event.key));
        // [ and ] with a modifier, or typed into a field, stay with the viewer, as on the page.
        const stepKey=plain&&(event.key==='['||event.key===']');
        if(!stepKey&&!wallKey)return;
        event.stopImmediatePropagation();event.preventDefault();
        if(host.parent===host)return;
        if(wallKey)host.parent.postMessage({atlasWallKey:{key:event.key,shift:!!event.shiftKey}},host.location.origin);
        else host.parent.postMessage({atlasStep:event.key===']'?1:-1},host.location.origin);
    },true);
    // Each other key that the viewer did not take goes to the page's own listeners, as if it was pressed on the frame:
    // Ctrl+K, Escape, /, the function keys, Alt with an arrow. A key that the page takes does nothing more here, and the
    // browser goes on with all others. Tab is the browser's. A key typed into a field goes only with Ctrl or Meta.
    host.addEventListener('keydown',(event:any)=>{
        const frame=host.frameElement,{key,code,shiftKey,ctrlKey,altKey,metaKey,repeat}=event;
        const typed=/^(?:INPUT|SELECT|TEXTAREA)$/.test(event.target?.tagName??'')&&!ctrlKey&&!metaKey;
        if(!frame||event.defaultPrevented||typed||key==='Tab')return;
        const copy=new host.parent.KeyboardEvent('keydown',{key,code,shiftKey,ctrlKey,altKey,metaKey,repeat,bubbles:true,cancelable:true});
        if(!frame.dispatchEvent(copy))event.preventDefault();
    });
    // A ResizeObserver that skips a frame reports "ResizeObserver loop ..." as a window error: the view still works.
    host.addEventListener('error',(event:any)=>{if(!/^ResizeObserver loop/.test(String(event?.message??'')))watchFrames();});
    host.addEventListener('unhandledrejection',(event:any)=>{if(event.reason?.name!=='AbortError')watchFrames();});
    // A graphics reset leaves a black canvas. The page reloads the viewer after this failure. The event does not bubble.
    host.document?.addEventListener?.('webglcontextlost',()=>fail('The 3D view lost its graphics context.'),true);
    // The viewer publishes its current follow target in its URL. Relay
    // that documented state; do not depend on unbuilt debug globals.
    host.setInterval?.(()=>{
        if(!renderReady||failed||host.parent===host)return;
        if(freeCameraPolls){
            if(releaseFollow())return;
            if(!new host.URL(host.location.href).searchParams.get('follow'))freeCameraPolls=0;
            else if(--freeCameraPolls===0)fail('The 3D follow could not stop. Use the 2D map.');
            return;
        }
        const worldMap=!!host.document?.querySelector('.worldmap-modal-overlay');
        if(worldMap!==publishedWorldMap){publishedWorldMap=worldMap;host.parent.postMessage({atlasWorldMap:worldMap},host.location.origin);}
        // The viewer keeps its camera in its own URL (cx, cz in tiles, y = yaw 0-2047): the page's minimap turns with it.
        const params=new host.URL(host.location.href).searchParams,cx=Number(params.get('cx')),cz=Number(params.get('cz')),yaw=Number(params.get('y'));
        if(params.has('cx')&&Number.isFinite(cx)&&Number.isFinite(cz)&&Number.isFinite(yaw)){const key=cx+','+cz+','+yaw;if(key!==publishedCamera){publishedCamera=key;host.parent.postMessage({atlasCamera3d:{x:cx,z:cz,yaw:yaw&2047}},host.location.origin);}}
        const follow=params.get('follow');
        // The views of a wall are the page's choice: a name that the viewer URL holds then is not a new follow.
        if(multiAsked.length){publishedFollow=follow;return;}
        // The viewer writes its URL late. Until the URL names the page's choice, the old name there is not a new follow.
        if(pageFollowPolls){
            if(follow?.toLowerCase()===pageFollow){pageFollowPolls=0;publishedFollow=follow;return;}
            if(--pageFollowPolls)return;
        }
        if(!follow||follow===publishedFollow||!/^[A-Za-z0-9_ -]{1,12}$/.test(follow))return;
        publishedFollow=follow;
        // The page's own choice, written late, is not news to the page.
        if(follow.toLowerCase()===pageFollow)return;
        host.parent.postMessage({atlasFollow:follow},host.location.origin);
    },500);
}

let cachedBridgeSource:string|null=null;
export const viewerBridgeSource=()=>cachedBridgeSource??=(`(${installViewerBridge.toString()})(window);`);
