import {expect,test} from 'bun:test';
import {installViewerBridge,viewerAssetRoute,viewerBridgeSource} from './viewer';

function browser(list:unknown=['HiddenActor'],hide='http://localhost:3102/api/our-names') {
    const messages:{data:any;origin:string}[]=[],frames:((now?:number)=>void)[]=[];
    let requests=0,fetchFails=false;
    class GL {
        canvas={tagName:'CANVAS',isConnected:true,tabIndex:0,width:640,height:320};
        DRAW_FRAMEBUFFER_BINDING=1;
        framebuffer:any=null;
        getParameter(){return this.framebuffer;}
        clear(){}
        drawElements(_mode:number,_count:number,_type:number,_offset:number){}
        drawArrays(_mode:number,_start:number,_count:number){}
        drawElementsInstanced(_mode:number,_count:number,_type:number,_offset:number,_instances:number){}
        drawArraysInstanced(_mode:number,_start:number,_count:number,_instances:number){}
        extension:any={multiDrawElementsInstancedWEBGL(){},multiDrawArraysInstancedWEBGL(){}};
        getExtension(_name:string){return this.extension;}
    }
    const host:any={URL,location:{origin:'http://localhost:3102',href:'http://localhost:3102/viewer/?fps=20'},
        parent:{postMessage(data:any,origin:string){messages.push({data,origin});}},WebGL2RenderingContext:GL,
        fetch:async()=>{requests++;if(fetchFails)throw new Error('offline');return new Response(JSON.stringify(list));},
        requestAnimationFrame(callback:(now?:number)=>void){frames.push(callback);},addEventListener(){}};
    // A new canvas gives a WebGL2 context. A test that sets a document replaces only the parts that it names.
    let document:any={querySelector:()=>null,createElement:()=>({getContext:()=>({getExtension:()=>null})})};
    Object.defineProperty(host,'document',{get:()=>document,set:parts=>{document={...document,...parts};}});
    const gl=new GL();
    const frame=(now?:number)=>{for(const callback of frames.splice(0))callback(now);};
    const geometry=()=>{gl.framebuffer={};gl.clear();gl.drawElementsInstanced(4,36,0,0,1);};
    const present=()=>{gl.framebuffer=null;gl.drawArraysInstanced(4,0,3,1);};
    const consume=async()=>{const response=await host.fetch(hide);return response.json();};
    const states=()=>messages.map(m=>m.data.viewerState);
    return {host,gl,frame,geometry,present,consume,states,messages,requests:()=>requests,failFetch:()=>{fetchFails=true;}};
}

test('viewer routes only explicit roots and rejects decoded or double-encoded traversal',()=>{
    expect(viewerAssetRoute('/static/js/main.0123abcd.js')).toEqual({root:'static',relative:'js/main.0123abcd.js'});
    expect(viewerAssetRoute('/caches/rs-sdk-289/main_file_cache.dat')).toEqual({root:'caches',relative:'rs-sdk-289/main_file_cache.dat'});
    expect(viewerAssetRoute('/api/state')).toBeNull();
    for(const path of ['/static/../server.ts','/static/%2e%2e%2fserver.ts','/caches/%252e%252e/file','/static/js%5csecret','/caches/C:/secret','/static/%00bad','/static/%zz','/static//js/x'])
        expect(viewerAssetRoute(path)).toBe('bad');
});

function cacheBridge(response:Response,href?:string){
 const b=browser(),calls:any[]=[];Object.assign(b.host,{Headers,Response,fetch:async(...args:any[])=>{calls.push(args);return response;}});
 if(href)b.host.location={href,origin:new URL(href).origin};
 new Function('window',viewerBridgeSource())(b.host);
 return {...b,calls};
}

test('the serialized bridge completes an exact EOF cache resume with zero new bytes',async()=>{
 const original=new Response('unsatisfied',{status:416,headers:{'Content-Range':'bytes */9708920'}}),b=cacheBridge(original);
 const input='http://localhost:3102/caches/rs-sdk-289/main_file_cache.dat',init={headers:{Range:'bytes=9708920-9007199254740991'}};
 const response=await b.host.fetch(input,init);
 expect(response.ok).toBe(true);expect(response.headers.get('Content-Length')).toBe('0');expect((await response.arrayBuffer()).byteLength).toBe(0);
 expect(b.calls).toEqual([[input,init]]);expect(original.bodyUsed).toBe(false);
 const requestBridge=cacheBridge(new Response(null,{status:416,headers:{'Content-Range':'bytes */9708920'}}));
 expect((await requestBridge.host.fetch(new Request(input,init))).ok).toBe(true);
});

test('the serialized hosted bridge recovers only its resolved viewer cache root',async()=>{
 const base='https://giftedx.github.io/rs-fleet-command/viewer/',href=base+'?fps=20';
 const init={headers:{Range:'bytes=9708920-9007199254740991'}},make=()=>new Response(null,{status:416,headers:{'Content-Range':'bytes */9708920'}});
 const response=await cacheBridge(make(),href).host.fetch(base+'caches/rs-sdk-289/main_file_cache.dat',init);
 expect(response.ok).toBe(true);expect((await response.arrayBuffer()).byteLength).toBe(0);
 for(const path of ['/static/caches/rs-sdk-289/main_file_cache.dat','/rs-fleet-command/static/caches/rs-sdk-289/main_file_cache.dat','/other/viewer/caches/rs-sdk-289/main_file_cache.dat']){
  const original=make();expect(await cacheBridge(original,href).host.fetch(new URL(path,base).href,init)).toBe(original);
 }
});

test('the cache EOF bridge leaves malformed, mismatched and unrelated errors unchanged',async()=>{
 const path='http://localhost:3102/caches/rs-sdk-289/main_file_cache.dat',range='bytes=9708920-9007199254740991';
 const cases:[string,RequestInit,string|null][]=[
  [path,{headers:{Range:range}},null],
  [path,{headers:{Range:range}},'bytes */9708919'],
  [path,{headers:{Range:range}},'bytes */9708921'],
  [path,{headers:{Range:range}},'bytes */9007199254740992'],
  [path,{headers:{Range:range}},'bytes */09708920'],
  [path,{headers:{Range:range}},'bytes 0-9708919/9708920'],
  [path,{headers:{Range:'bytes=9708920-'}},'bytes */9708920'],
  [path,{headers:{Range:'bytes=0-9007199254740991'}},'bytes */0'],
  [path,{headers:{Range:'bytes=9007199254740992-9007199254740991'}},'bytes */9007199254740992'],
  [path,{headers:{Range:'bytes=9708920-9007199254740990'}},'bytes */9708920'],
  [path,{method:'HEAD',headers:{Range:range}},'bytes */9708920'],
  [path,{method:'POST',headers:{Range:range}},'bytes */9708920'],
  [path,{headers:{}},'bytes */9708920'],
  ['https://other.example/caches/rs-sdk-289/main_file_cache.dat',{headers:{Range:range}},'bytes */9708920'],
  [path.replace('main_file_cache.dat','main_file_cache.idx0'),{headers:{Range:range}},'bytes */9708920'],
  [path.replace('/caches/','/static/'),{headers:{Range:range}},'bytes */9708920'],
  [path.replace('rs-sdk-289','rs-sdk%2f289'),{headers:{Range:range}},'bytes */9708920'],
  [path+'?other=1',{headers:{Range:range}},'bytes */9708920'],
 ];
 for(const [url,init,total] of cases){const original=new Response(null,{status:416,headers:total?{'Content-Range':total}:{}}),b=cacheBridge(original);expect(await b.host.fetch(url,init)).toBe(original);}
 const redirected=new Response(null,{status:416,headers:{'Content-Range':'bytes */9708920'}});Object.defineProperty(redirected,'url',{value:'https://other.example/main_file_cache.dat'});
 expect(await cacheBridge(redirected).host.fetch(path,{headers:{Range:range}})).toBe(redirected);
 const request=new Request(path,{method:'HEAD',headers:{Range:range}}),original=new Response(null,{status:416,headers:{'Content-Range':'bytes */9708920'}});
 expect(await cacheBridge(original).host.fetch(request)).toBe(original);
});

test('the cache EOF bridge preserves ordinary full and partial successful responses',async()=>{
 for(const status of [200,206]){const original=new Response('cache bytes',{status}),b=cacheBridge(original);expect(await b.host.fetch('/caches/rs-sdk-289/main_file_cache.dat',{headers:{Range:'bytes=9708920-9007199254740991'}})).toBe(original);expect(await original.text()).toBe('cache bytes');}
});
test('native map follow selection reaches the inspector only after rendering, by its own name',async()=>{
 const b=browser();let relay:any;b.host.setInterval=(fn:any)=>{relay=fn;};installViewerBridge(b.host);
 b.host.location.href+='&follow=HiddenActor';relay();expect(b.messages.some(m=>m.data.atlasFollow)).toBe(false);
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();relay();
 expect(b.messages.filter(m=>m.data.atlasFollow).map(m=>m.data.atlasFollow)).toEqual(['HiddenActor']);
 b.host.location.href=b.host.location.href.replace('follow=HiddenActor','follow=Worker');relay();
 expect(b.messages.at(-1)!.data).toEqual({atlasFollow:'Worker'});
});

test('clear, DOM availability and a screen quad without geometry cannot mean ready',async()=>{
    const b=browser();installViewerBridge(b.host);await b.consume();b.frame();b.frame();
    b.gl.framebuffer={};b.gl.clear();b.present();b.frame();
    expect(b.states().at(-1).renderReady).toBe(false);expect(b.states().at(-1).state).toBe('loading');
    b.gl.framebuffer={};b.gl.drawElementsInstanced(4,36,0,0,0);b.present();b.frame();
    expect(b.states().at(-1).renderReady).toBe(false);
});

test('only connected renderer canvas geometry then real screen present and RAF reaches ready',async()=>{
    const b=browser();installViewerBridge(b.host);await b.consume();b.frame();b.frame();
    b.gl.canvas.isConnected=false;b.geometry();b.present();b.frame();expect(b.states().at(-1).renderReady).toBe(false);
    b.gl.canvas.isConnected=true;b.gl.canvas.tabIndex=-1;b.geometry();b.present();b.frame();expect(b.states().at(-1).renderReady).toBe(false);
    b.gl.canvas.tabIndex=0;b.geometry();expect(b.states().at(-1).state).toBe('loading');
    b.present();expect(b.states().at(-1).state).toBe('loading');b.frame();
    expect(b.states().at(-1)).toMatchObject({state:'ready',renderReady:true,feedConnected:null});
    expect('privacyReady' in b.states().at(-1)).toBe(false);
    expect(b.messages.every(m=>m.origin==='http://localhost:3102')).toBe(true);
});

test('pinned PicoGL multidraw geometry and screen-array signatures also reach ready',async()=>{
    const b=browser();installViewerBridge(b.host);await b.consume();b.frame();b.frame();
    const extension=b.gl.getExtension('WEBGL_multi_draw_instanced');
    b.gl.framebuffer={};b.gl.clear();
    extension.multiDrawElementsInstancedWEBGL(4,new Int32Array([36]),0,0,new Int32Array([0]),0,new Int32Array([1]),0,1);
    b.gl.framebuffer=null;
    extension.multiDrawArraysInstancedWEBGL(4,new Int32Array([0]),0,new Int32Array([3]),0,new Int32Array([1]),0,1);
    b.frame();expect(b.states().at(-1).state).toBe('ready');
});

test('a viewer URL with no name filter reaches ready; serialized bridge stays entry-local',async()=>{
    const plain=browser();plain.host.location.href='http://localhost:3102/viewer/';
    installViewerBridge(plain.host);plain.geometry();plain.present();plain.frame();
    expect(plain.states().at(-1).state).toBe('ready');expect(plain.requests()).toBe(0);
    const b=browser();new Function('window',viewerBridgeSource())(b.host);
    b.geometry();b.present();b.frame();
    expect(b.states().at(-1).state).toBe('ready');
});


test('public chat requires ready geometry, known roster identity and bounded deduplication',async()=>{
 const b=browser();class Socket {listeners=new Map<string,Function[]>();constructor(..._args:any[]){}addEventListener(t:string,fn:Function){this.listeners.set(t,[...(this.listeners.get(t)||[]),fn]);}message(m:any){for(const f of this.listeners.get('message')||[])f({data:JSON.stringify(m)});}}
 b.host.WebSocket=Socket;installViewerBridge(b.host);const socket=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 socket.message({t:'roster',p:[[7,'HiddenActor',1,1,0,3],[8,'Worker',1,1,0,3]]});
 socket.message({t:'tick',k:1,p:[{i:7,ch:'hidden until ready'}]});expect(b.messages.some(m=>m.data.atlasChat)).toBe(false);
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 const packet={t:'tick',k:2,p:[{i:7,ch:'Hello HiddenActor'},{i:8,ch:'Hello'},{i:999,ch:'Unknown identity'}]};socket.message(packet);socket.message(packet);
 const messages=b.messages.filter(m=>m.data.atlasChat);expect(messages).toHaveLength(2);
 expect(messages[0]!.data.atlasChat).toEqual({key:'2:7:Hello HiddenActor',name:'HiddenActor',text:'Hello HiddenActor'});
 expect(messages[1]!.data.atlasChat.name).toBe('Worker');
 expect(messages.every(m=>m.origin==='http://localhost:3102')).toBe(true);
});


test('native world-map open and close are relayed only after the viewer is ready',async()=>{
 const b=browser();let relay:any,open=false;b.host.setInterval=(fn:any)=>{relay=fn;};b.host.document={querySelector:()=>open?{}:null};installViewerBridge(b.host);
 open=true;relay();expect(b.messages.some(m=>m.data.atlasWorldMap!==undefined)).toBe(false);
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();relay();relay();
 expect(b.messages.filter(m=>m.data.atlasWorldMap!==undefined).map(m=>m.data.atlasWorldMap)).toEqual([true]);
 open=false;relay();expect(b.messages.at(-1)!.data).toEqual({atlasWorldMap:false});
});

test('the viewer reads each feed message at once, with every player name as the feed sends it',async()=>{
 const b=browser();
 class Socket {listeners:Function[]=[];handler:any=null;constructor(..._args:any[]){}addEventListener(t:string,fn:Function){if(t==='message')this.listeners.push(fn);}
  get onmessage(){return this.handler;}set onmessage(fn:any){this.handler=fn;}
  message(m:any){const e={data:JSON.stringify(m),origin:'wss://x'};for(const f of this.listeners)f(e);this.handler?.(e);}}
 b.host.WebSocket=Socket;b.host.MessageEvent=class {data:string;origin:string;constructor(_t:string,init:any){this.data=init.data;this.origin=init.origin;}};
 installViewerBridge(b.host);
 const socket:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed'),seen:string[]=[];socket.onmessage=(e:any)=>seen.push(e.data);
 socket.message({t:'roster',p:[[7,'Haggis',1,1,0,3],[8,'IronHaggis',1,1,0,3]]});
 expect(seen).toHaveLength(1);expect(JSON.parse(seen[0]!).p.map((p:any)=>p[1])).toEqual(['Haggis','IronHaggis']);
 b.geometry();b.present();b.frame();expect(b.states().at(-1).state).toBe('ready');
 expect(b.messages.filter(m=>m.data.atlasRoster).at(-1)!.data.atlasRoster.players.map((p:any)=>p[0])).toEqual(['Haggis','IronHaggis']);
 socket.message({t:'tick',k:4,p:[{i:8,ch:'I am IronHaggis'}]});
 expect(b.messages.filter(m=>m.data.atlasChat).map(m=>m.data.atlasChat)).toEqual([{key:'4:8:I am IronHaggis',name:'IronHaggis',text:'I am IronHaggis'}]);
 expect(JSON.stringify(b.messages)).not.toContain('⟦');
});

test('the 3D camera reaches the page after readiness, and the page presses the hidden minimap buttons', async () => {
 const b=browser();let relay:any;const listeners:any[]=[];const clicked:string[]=[];
 b.host.setInterval=(fn:any)=>{relay=fn;};b.host.addEventListener=(t:string,fn:any)=>{if(t==='message')listeners.push(fn);};
 b.host.document={querySelector:(q:string)=>q.includes('.minimap-container')||q==='.live-follow button'?{click:()=>clicked.push(q)}:null};
 installViewerBridge(b.host);
 b.host.location.href+='&cx=3200.50&cz=3210.25&y=512';relay();expect(b.messages.some(m=>m.data.atlasCamera3d)).toBe(false);
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();relay();relay();
 expect(b.messages.filter(m=>m.data.atlasCamera3d).map(m=>m.data.atlasCamera3d)).toEqual([{x:3200.5,z:3210.25,yaw:512}]);
 for(const f of listeners)f({origin:'http://localhost:3102',source:b.host.parent,data:{atlasCompass:true}});
 for(const f of listeners)f({origin:'https://evil.example',source:b.host.parent,data:{atlasOpenWorldMap:true}});
 for(const f of listeners)f({origin:'http://localhost:3102',source:b.host.parent,data:{atlasOpenWorldMap:true}});
 for(const f of listeners)f({origin:'https://evil.example',source:b.host.parent,data:{atlasFreeCamera:true}});
 for(const f of listeners)f({origin:'http://localhost:3102',source:b.host.parent,data:{atlasFreeCamera:true}});
 expect(clicked).toEqual(['.minimap-container .compass','.minimap-container .worldmap-icon','.live-follow button']);
});

test('Free camera waits for the native follow control to mount during loading',async()=>{
 const b=browser();let relay:any,available=false,clicks=0;const listeners:any[]=[];
 b.host.setInterval=(fn:any)=>{relay=fn;};b.host.addEventListener=(t:string,fn:any)=>{if(t==='message')listeners.push(fn);};
 b.host.document={querySelector:(q:string)=>q==='.live-follow button'&&available?{click:()=>clicks++}:null};
 installViewerBridge(b.host);
 for(const f of listeners)f({origin:'http://localhost:3102',source:b.host.parent,data:{atlasFreeCamera:true}});
 relay();expect(clicks).toBe(0);
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();available=true;
 relay();expect(clicks).toBe(1);
});

test('native Stop cannot echo a stale follow URL back into the account picker',async()=>{
 for(const hasHistory of [false,true]){
  const b=browser();let relay:any;const listeners:any[]=[];
  b.host.location.href+='&follow=Worker';b.host.setInterval=(fn:any)=>{relay=fn;};
  b.host.addEventListener=(t:string,fn:any)=>{if(t==='message')listeners.push(fn);};
  b.host.document={querySelector:(q:string)=>q==='.live-follow button'?{click:()=>{}}:null};
  if(hasHistory)b.host.history={state:null,replaceState:(_state:any,_title:any,url:string)=>{b.host.location.href=url;}};
  installViewerBridge(b.host);await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
  for(const f of listeners)f({origin:'http://localhost:3102',source:b.host.parent,data:{atlasFreeCamera:true}});
  relay();relay();expect(b.messages.filter(m=>m.data.atlasFollow)).toHaveLength(0);
  if(hasHistory)expect(new URL(b.host.location.href).searchParams.has('follow')).toBe(false);
 }
});

test('a page follow change cannot be undone by the old name still in the viewer URL',async()=>{
 const b=browser();let relay:any;const listeners:any[]=[];
 b.host.location.href+='&follow=Worker';b.host.setInterval=(fn:any)=>{relay=fn;};
 b.host.addEventListener=(t:string,fn:any)=>{if(t==='message')listeners.push(fn);};
 installViewerBridge(b.host);await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();relay();
 const before=b.messages.filter(m=>m.data.atlasFollow).length;
 for(const f of listeners)f({origin:'http://localhost:3102',source:b.host.parent,data:{follow:'Other'}});
 for(let i=0;i<30;i++)relay();expect(b.messages.filter(m=>m.data.atlasFollow)).toHaveLength(before);
 b.host.location.href=b.host.location.href.replace('follow=Worker','follow=Other');relay();relay();
 expect(b.messages.filter(m=>m.data.atlasFollow)).toHaveLength(before);
 b.host.location.href=b.host.location.href.replace('follow=Other','follow=Third');relay();
 expect(b.messages.at(-1)!.data).toEqual({atlasFollow:'Third'});
});

test('the [ and ] keys step through the page accounts, not the viewer roster',()=>{
 const b=browser();let key:any;
 b.host.addEventListener=(t:string,fn:any,capture?:boolean)=>{if(t==='keydown'&&capture)key=fn;};
 installViewerBridge(b.host);let stopped=0;
 const press=(k:string)=>key({key:k,stopImmediatePropagation:()=>stopped++,preventDefault:()=>{}});
 press(']');press('[');press('w');
 expect(b.messages.filter(m=>m.data.atlasStep).map(m=>m.data.atlasStep)).toEqual([1,-1]);expect(stopped).toBe(2);
 // With a modifier, or typed into a field, [ and ] stay with the viewer, as the page's own keys do.
 key({key:']',ctrlKey:true,stopImmediatePropagation:()=>stopped++,preventDefault:()=>{}});
 key({key:'[',target:{tagName:'INPUT'},stopImmediatePropagation:()=>stopped++,preventDefault:()=>{}});
 expect(b.messages.filter(m=>m.data.atlasStep)).toHaveLength(2);expect(stopped).toBe(2);
});

test('a key that the viewer does not use goes to the page as if it was pressed on the frame',()=>{
 const b=browser(),listeners:{fn:any;capture:boolean}[]=[],page:any[]=[];
 b.host.addEventListener=(t:string,fn:any,capture=false)=>{if(t==='keydown')listeners.push({fn,capture});};
 b.host.parent.KeyboardEvent=class{type:string;constructor(type:string,init:any){this.type=type;Object.assign(this,init);}};
 // This page takes Ctrl+K and F2.
 b.host.frameElement={dispatchEvent:(e:any)=>{page.push(e);return !(e.key==='k'&&e.ctrlKey||e.key==='F2');}};
 installViewerBridge(b.host);
 // The listeners in the order of the browser: capture, the viewer (it takes the key when `viewer` is true), bubble.
 const press=(key:string,more:any={},viewer=false)=>{
  let stopped=false;
  const e:any={key,code:'Code'+key,shiftKey:false,ctrlKey:false,altKey:false,metaKey:false,repeat:false,defaultPrevented:false,target:{tagName:'CANVAS'},...more,
   preventDefault(){e.defaultPrevented=true;},stopImmediatePropagation(){stopped=true;}};
  for(const l of listeners)if(l.capture&&!stopped)l.fn(e);
  if(viewer)e.preventDefault();
  for(const l of listeners)if(!l.capture&&!stopped)l.fn(e);
  return {stopped,prevented:e.defaultPrevented};
 };
 expect(press('k',{ctrlKey:true})).toEqual({stopped:false,prevented:true});
 expect(page).toHaveLength(1);
 expect(page[0]).toMatchObject({type:'keydown',key:'k',code:'Codek',ctrlKey:true,shiftKey:false,altKey:false,metaKey:false,bubbles:true,cancelable:true});
 expect(press('F2').prevented).toBe(true);
 // The page does not take these, so the browser goes on with them.
 for(const [key,more] of [['f',{ctrlKey:true}],['p',{ctrlKey:true}],['F3',{}],['Escape',{}],['ArrowLeft',{altKey:true}]] as const)expect(press(key,more).prevented).toBe(false);
 expect(page.slice(2).map(e=>e.key)).toEqual(['f','p','F3','Escape','ArrowLeft']);
 const sent=page.length;
 press('w',{},true);press('ArrowLeft',{},true);               // the camera took them
 expect(press('Tab').prevented).toBe(false);                  // Tab moves the focus out of the frame
 press('Tab',{shiftKey:true});
 press('k',{target:{tagName:'INPUT'}});press('/',{target:{tagName:'INPUT'}});
 // F5 loads the page again. No later listener in this frame gets it, also not one that the page binds here.
 expect(press('F5')).toEqual({stopped:true,prevented:false});
 expect(page).toHaveLength(sent);
 expect(press('k',{ctrlKey:true,target:{tagName:'INPUT'}}).prevented).toBe(true);
 // A page on another host gives no frame element.
 b.host.frameElement=null;expect(press('k',{ctrlKey:true}).prevented).toBe(false);
});

test('a viewer with no world tells the page at once, with the reason',()=>{
 for(const [reason,text] of [['webgl2','WebGL2 is not supported. Please update your browser or OS.'],['load','No caches found']]){
  const b=browser();let tell:any;
  b.host.addEventListener=(t:string,fn:any)=>{if(t==='atlasNoWorld')tell=fn;};
  new Function('window',viewerBridgeSource())(b.host);
  tell({detail:{reason,text}});
  expect(b.states().at(-1)).toEqual({state:'error',renderReady:false,feedConnected:null,detail:text,reason});
 }
 // The bridge looks first: a browser that does not know WebGL2, and one that knows it and gives no context.
 for(const lack of [(host:any)=>{host.WebGL2RenderingContext=undefined;},(host:any)=>{host.document={createElement:()=>({getContext:()=>null})};}]){
  const b=browser();lack(b.host);new Function('window',viewerBridgeSource())(b.host);
  expect(b.states()).toEqual([{state:'error',renderReady:false,feedConnected:null,detail:'WebGL2 is unavailable; use the 2D map.',reason:'webgl2'}]);
 }
});

// The serialized bridge with a clock. pass(ms) runs animation frames, one each 50 ms; draw puts a viewer frame in each.
function faultyViewer(){
 const b=browser(),on:Record<string,any>={};let now=1000;
 b.host.addEventListener=(t:string,fn:any)=>{on[t]=fn;};
 b.host.document={addEventListener:(t:string,fn:any)=>{on[t]=fn;},querySelector:()=>null};
 new Function('window',viewerBridgeSource())(b.host);
 const pass=(ms:number,draw?:()=>void,step=50)=>{for(let t=0;t<ms;t+=step){now+=step;draw?.();b.frame(now);}};
 const drawn=()=>{b.geometry();b.present();};
 const ready=()=>{pass(100,drawn);expect(b.states().at(-1).state).toBe('ready');};
 return {...b,on,pass,drawn,ready,faults:()=>b.states().filter(s=>s?.state==='error').map(s=>s.detail)};
}
const viewerFault=()=>({message:"TypeError: Cannot read properties of undefined (reading 'frameIds')"});

test('after an error the view stays while it still draws',()=>{
 const v=faultyViewer();v.ready();
 const draws=['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced','clear','getExtension'],own=()=>draws.map(k=>(v.gl as any)[k]),before=own();
 v.on.error(viewerFault());expect(own()).not.toEqual(before);
 v.pass(100,v.drawn);expect(own()).toEqual(before);
 // The same error in every frame, after the frame is drawn, for a minute.
 for(let i=0;i<1200;i++){v.drawn();v.on.error(viewerFault());v.pass(50);}
 v.pass(100,v.drawn);v.pass(60_000);
 expect(v.faults()).toEqual([]);
});

test('an error that stops the frames fails the view after 3 seconds, once',()=>{
 const v=faultyViewer();v.ready();
 v.on.error(viewerFault());v.pass(2900,()=>v.on.error(viewerFault()));expect(v.faults()).toEqual([]);
 v.pass(200);expect(v.faults()).toEqual(['The 3D view stopped after an error.']);
 v.on.error(viewerFault());v.pass(5000);expect(v.faults()).toHaveLength(1);
});

test('a cleared screen, an off-screen draw and an empty draw are no new frame',()=>{
 const v=faultyViewer();v.ready();v.on.error(viewerFault());
 v.pass(3200,()=>{v.geometry();v.gl.framebuffer=null;v.gl.clear();v.gl.drawArraysInstanced(4,0,3,0);});
 expect(v.faults()).toHaveLength(1);
});

test('each error gets the full wait, also when one comes just after a frame',()=>{
 const v=faultyViewer();v.ready();
 v.on.error(viewerFault());v.pass(2900);v.drawn();v.on.error(viewerFault());
 v.pass(2900);expect(v.faults()).toEqual([]);
 v.pass(200);expect(v.faults()).toHaveLength(1);
});

test('a blocked or hidden page uses up none of the wait',()=>{
 const v=faultyViewer();v.ready();v.on.error(viewerFault());
 // Ten animation frames in 100 seconds: the page was hidden or busy between them.
 v.pass(100_000,undefined,10_000);expect(v.faults()).toEqual([]);
 v.drawn();v.pass(60_000);expect(v.faults()).toEqual([]);
});

test('a view that draws with the multi-draw extension passes the wait',()=>{
 const v=faultyViewer(),ext=v.gl.getExtension('WEBGL_multi_draw_instanced'),plain=v.gl.extension.multiDrawArraysInstancedWEBGL;v.ready();
 const own=ext.multiDrawArraysInstancedWEBGL;expect(own).not.toBe(plain);
 const present=()=>{v.gl.framebuffer=null;ext.multiDrawArraysInstancedWEBGL(4,new Int32Array([0]),0,new Int32Array([3]),0,new Int32Array([1]),0,1);};
 v.on.error(viewerFault());expect(ext.multiDrawArraysInstancedWEBGL).not.toBe(own);
 v.pass(100,present);expect(ext.multiDrawArraysInstancedWEBGL).toBe(own);
 v.pass(5000);expect(v.faults()).toEqual([]);
});

test('an error while the scene loads fails the view only if no frame follows',()=>{
 const v=faultyViewer();
 v.on.unhandledrejection({reason:new Error('Failed to fetch')});v.pass(2900);expect(v.faults()).toEqual([]);
 v.pass(200);expect(v.faults()).toEqual(['The 3D view could not load.']);
 const late=faultyViewer();late.on.unhandledrejection({reason:new Error('one map square')});
 late.pass(1000);late.ready();late.pass(5000);expect(late.faults()).toEqual([]);
 // The error comes after the first frame is drawn and before the bridge reports the view as ready.
 const first=faultyViewer();first.drawn();first.on.error(viewerFault());first.pass(50);
 expect(first.states().at(-1).state).toBe('ready');first.pass(100,first.drawn);first.pass(5000);expect(first.faults()).toEqual([]);
});

test('a ResizeObserver loop report and an aborted request start no wait; a lost graphics context fails at once',()=>{
 const v=faultyViewer();v.ready();
 v.on.error({message:'ResizeObserver loop completed with undelivered notifications.'});
 v.on.error({message:'ResizeObserver loop limit exceeded'});
 v.on.unhandledrejection({reason:Object.assign(new Error('aborted'),{name:'AbortError'})});
 v.pass(10_000);expect(v.faults()).toEqual([]);
 v.on.webglcontextlost();expect(v.faults()).toEqual(['The 3D view lost its graphics context.']);
});

test('after a page follow the opponent is the new player\'s, though the viewer URL still names the old one',async()=>{
 const b=browser();let onMessage:any;b.host.addEventListener=(t:string,fn:any)=>{if(t==='message')onMessage=fn;};
 class Socket {listeners=new Map<string,Function[]>();constructor(..._args:any[]){}addEventListener(t:string,fn:Function){this.listeners.set(t,[...(this.listeners.get(t)||[]),fn]);}message(m:any){for(const f of this.listeners.get('message')||[])f({data:JSON.stringify(m)});}}
 b.host.WebSocket=Socket;installViewerBridge(b.host);b.host.location.href+='&follow=Worker';const socket=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 socket.message({t:'roster',p:[[8,'Worker',1,1,0,3],[9,'Other',1,1,0,3]]});
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 const opp=()=>b.messages.filter(m=>'atlasOpponent' in m.data).map(m=>m.data.atlasOpponent);
 socket.message({t:'tick',k:1,p:[{i:8,fe:23},{i:9,fe:24}],n:[{i:23,t:26,hp:[9,12]},{i:24,t:27,hp:[3,5]}]});
 expect(opp().at(-1)).toEqual({kind:'npc',type:26,hp:[9,12]});
 onMessage({origin:'http://localhost:3102',source:b.host.parent,data:{follow:'Other'}});
 socket.message({t:'tick',k:2});
 expect(opp().at(-1)).toEqual({kind:'npc',type:27,hp:[3,5]});
});

test('opponent information: the followed player\'s target after a hit, by name, cleared when it stops facing',async()=>{
 const b=browser();class Socket {listeners=new Map<string,Function[]>();constructor(..._args:any[]){}addEventListener(t:string,fn:Function){this.listeners.set(t,[...(this.listeners.get(t)||[]),fn]);}message(m:any){for(const f of this.listeners.get('message')||[])f({data:JSON.stringify(m)});}}
 b.host.WebSocket=Socket;installViewerBridge(b.host);b.host.location.href+='&follow=Worker';const socket=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 socket.message({t:'roster',p:[[7,'HiddenActor',1,1,0,3],[8,'Worker',1,1,0,3]]});
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 const opp=()=>b.messages.filter(m=>'atlasOpponent' in m.data).map(m=>m.data.atlasOpponent);
 // Facing a knight with no hit yet (pickpocketing): nothing to show.
 socket.message({t:'tick',k:1,p:[{i:8,f:1,fe:23}],n:[{i:23,f:1,t:26}]});expect(opp()).toEqual([]);
 socket.message({t:'tick',k:2,n:[{i:23,hm:[[3,1]],hp:[9,12]}]});expect(opp()).toEqual([{kind:'npc',type:26,hp:[9,12]}]);
 socket.message({t:'tick',k:3,n:[{i:23,hm:[[3,1]],hp:[9,12]}]});expect(opp()).toHaveLength(1);
 socket.message({t:'tick',k:4,p:[{i:8,fe:32768+7},{i:7,hm:[[2,1]],hp:[5,10]}]});
 expect(opp()[1]).toEqual({kind:'player',name:'HiddenActor',hp:[5,10]});
 socket.message({t:'tick',k:5,p:[{i:8,fe:-1}]});expect(opp()[2]).toBeNull();
});

function feedStatusBrowser(){
 const b=browser();
 class Socket {
  listeners=new Map<string,Function[]>();constructor(..._args:any[]){}
  addEventListener(type:string,listener:Function){this.listeners.set(type,[...(this.listeners.get(type)||[]),listener]);}
  event(type:string,data?:any){for(const listener of this.listeners.get(type)||[])listener({data:JSON.stringify(data)});}
 }
 b.host.WebSocket=Socket;
 new Function('window',viewerBridgeSource())(b.host);
 return {...b,socket:()=>new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed'),feed:()=>b.states().filter(Boolean).at(-1)?.feedConnected};
}

test('closing a second feed keeps the streaming feed connected until its own close',async()=>{
 const b=feedStatusBrowser();expect(b.feed()).toBeNull();
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 const a=b.socket(),second=b.socket();expect(b.feed()).toBeNull();
 a.event('open');second.event('open');expect(b.feed()).toBe(true);
 second.event('close');
 a.event('message',{t:'roster',p:[[8,'Worker',3201,3201,0,50]]});
 expect(b.messages.filter(m=>m.data.atlasRoster).at(-1)?.data.atlasRoster.players).toEqual([['Worker',3201,3201,0,50]]);
 expect(b.feed()).toBe(true);
 a.event('close');expect(b.feed()).toBe(false);
});

test('failed feeds do not hide an open feed and a reconnect restores connection status',()=>{
 const b=feedStatusBrowser(),a=b.socket(),second=b.socket();
 expect(b.feed()).toBeNull();
 a.event('open');second.event('error');expect(b.feed()).toBe(true);
 second.event('close');expect(b.feed()).toBe(true);
 a.event('error');expect(b.feed()).toBe(false);
 const c=b.socket();expect(b.feed()).toBe(false);
 c.event('open');expect(b.feed()).toBe(true);
 a.event('close');second.event('error');expect(b.feed()).toBe(true);
 c.event('error');expect(b.feed()).toBe(false);
 c.event('close');expect(b.feed()).toBe(false);
});

test('a roster held past the 30 s limit is dropped at the ready state',async()=>{
 const b=browser();class Socket {listeners=new Map<string,Function[]>();constructor(..._args:any[]){}addEventListener(t:string,fn:Function){this.listeners.set(t,[...(this.listeners.get(t)||[]),fn]);}message(m:any){for(const f of this.listeners.get('message')||[])f({data:JSON.stringify(m),origin:'wss://x'});}}
 b.host.WebSocket=Socket;installViewerBridge(b.host);const socket=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 socket.message({t:'roster',p:[[8,'Worker',3201,3201,0,50]]});
 const now=Date.now;Date.now=()=>now()+30_001;
 try{await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();}finally{Date.now=now;}
 expect(b.states().at(-1).state).toBe('ready');expect(b.messages.some(m=>m.data.atlasRoster)).toBe(false);
});
test('the roster reaches the page live, every player by name',async()=>{
 const b=browser();class Socket {listeners=new Map<string,Function[]>();constructor(..._args:any[]){}addEventListener(t:string,fn:Function){this.listeners.set(t,[...(this.listeners.get(t)||[]),fn]);}message(m:any){for(const f of this.listeners.get('message')||[])f({data:JSON.stringify(m)});}}
 b.host.WebSocket=Socket;installViewerBridge(b.host);const socket=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 socket.message({t:'roster',p:[[7,'HiddenActor',3200,3200,0,126],[8,'Worker',3201,3201,0,50]]});expect(b.messages.some(m=>m.data.atlasRoster)).toBe(false);
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 // The roster that arrived during the load reaches the page at the ready state.
 expect(b.messages.filter(m=>m.data.atlasRoster)).toHaveLength(1);
 socket.message({t:'roster',p:[[7,'HiddenActor',3200,3200,0,126],[8,'Worker',3201,3201,0,50],[9,'Bad',null,3,0,1]]});
 const rosters=b.messages.filter(m=>m.data.atlasRoster);expect(rosters).toHaveLength(2);
 for(const r of rosters)expect(r.data.atlasRoster.players).toEqual([['HiddenActor',3200,3200,0,126],['Worker',3201,3201,0,50]]);
});
test('a roster change frame reaches the viewer as it is and the page as a full roster',async()=>{
 const b=browser();class Socket {
  listeners:Function[]=[];handler:any=null;constructor(..._args:any[]){}
  addEventListener(t:string,fn:Function){if(t==='message')this.listeners.push(fn);}
  get onmessage(){return this.handler;}set onmessage(fn:any){this.handler=fn;}
  message(m:any){const e={data:JSON.stringify(m),origin:'wss://x'};for(const f of this.listeners)f(e);this.handler?.(e);}}
 b.host.WebSocket=Socket;b.host.MessageEvent??=class{data:any;origin:any;constructor(_t:string,i:any){this.data=i.data;this.origin=i.origin;}};
 installViewerBridge(b.host);const socket:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed'),seen:any[]=[];socket.onmessage=(e:any)=>seen.push(JSON.parse(e.data));
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 socket.message({t:'roster',k:10,p:[[7,'Leaver',3200,3200,0,126],[8,'Worker',3201,3201,0,50]],npcs:4});
 const change={t:'roster',k:20,d:1,lv:[7],j:[[9,'Joiner',3100,3100,0,3]],m:[[8,3205,3206,1]],npcs:5};
 socket.message(change);
 expect(seen.at(-1)).toEqual(change);
 expect(b.messages.filter(m=>m.data.atlasRoster).at(-1)!.data.atlasRoster.players).toEqual([['Worker',3205,3206,1,50],['Joiner',3100,3100,0,3]]);
 // A second change builds on the rows the bridge holds.
 socket.message({t:'roster',k:30,d:1,lv:[],j:[],m:[[9,3101,3102,0,4]],npcs:5});
 expect(b.messages.filter(m=>m.data.atlasRoster).at(-1)!.data.atlasRoster.players).toEqual([['Worker',3205,3206,1,50],['Joiner',3101,3102,0,4]]);
});
test('a hidden tab gets no roster from the feed: the bridge sends none and keeps its rows for the next change',async()=>{
 const b=browser();class Socket {listeners=new Map<string,Function[]>();constructor(..._args:any[]){}addEventListener(t:string,fn:Function){this.listeners.set(t,[...(this.listeners.get(t)||[]),fn]);}message(m:any){for(const f of this.listeners.get('message')||[])f({data:JSON.stringify(m),origin:'wss://x'});}}
 b.host.WebSocket=Socket;b.host.MessageEvent??=class{data:any;origin:any;constructor(_t:string,i:any){this.data=i.data;this.origin=i.origin;}};
 installViewerBridge(b.host);const socket=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 socket.message({t:'roster',k:10,p:[[8,'Worker',3201,3201,0,50]],npcs:0});
 const sent=()=>b.messages.filter(m=>m.data.atlasRoster).length,before=sent();
 // Hidden: the viewer unsubscribes, so the feed sends ticks with no players and no roster.
 socket.message({t:'tick',k:11,ms:1});socket.message({t:'tick',k:12,ms:1});
 expect(sent()).toBe(before);expect(b.states().filter(Boolean).at(-1).state).toBe('ready');
 socket.message({t:'roster',k:40,d:1,lv:[],j:[],m:[[8,3300,3300,0]],npcs:0});
 expect(b.messages.filter(m=>m.data.atlasRoster).at(-1)!.data.atlasRoster.players).toEqual([['Worker',3300,3300,0,50]]);
});

function multiBridge(href=''){
 const b=browser(),on:Record<string,any[]>={};
 b.host.location.href+=href;
 b.host.addEventListener=(t:string,fn:any)=>{(on[t]??=[]).push(fn);};
 // View i stands at x = i * 100. numbers[i] is the view's number in the asked order (data-pane), as the viewer sets it.
 let shown=0,numbers:number[]|null=null,extra:any[]=[];
 const panes=(n:number)=>[...Array.from({length:n},(_,i)=>({dataset:{pane:String(numbers?numbers[i]:i)},style:{zIndex:String(i)},getBoundingClientRect:()=>({left:i*100,right:i*100+100,top:0,bottom:100})})),...extra];
 b.host.document={querySelector:()=>null,querySelectorAll:(q:string)=>q==='.multi-view .multi-pane[data-pane]'?panes(shown):[]};
 installViewerBridge(b.host);
 // True when the message goes on to the viewer's own listener.
 const send=(data:any,from:any=b.host.parent,origin='http://localhost:3102')=>{let stopped=false;for(const f of on.message)f({origin,source:from,data,stopImmediatePropagation:()=>{stopped=true;}});return !stopped;};
 const click=(x:number,up=x,target='CANVAS',button=0)=>{for(const f of on.pointerdown??[])f({clientX:x,clientY:50,button,target:{tagName:target}});for(const f of on.pointerup??[])f({clientX:up,clientY:50,button,target:{tagName:target}});};
 const ready=async()=>{await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();};
 const move=(x:number,target='CANVAS')=>{for(const f of on.pointermove??[])f({clientX:x,clientY:50,target:{tagName:target}});};
 const leave=()=>{for(const f of on.pointerout??[])f({relatedTarget:null});};
 // True when the key stops at the bridge.
 const key=(k:string,more:any={})=>{let stopped=false;for(const f of on.keydown??[])f({key:k,shiftKey:false,ctrlKey:false,altKey:false,metaKey:false,target:{tagName:'CANVAS'},...more,stopImmediatePropagation:()=>{stopped=true;},preventDefault:()=>{}});return stopped;};
 const of=(k:string)=>b.messages.filter(m=>k in m.data).map(m=>m.data[k]);
 return {...b,send,click,move,leave,key,of,ready,panes:(n:number,order:number[]|null=null,over:any[]=[])=>{shown=n;numbers=order;extra=over;},picks:()=>b.messages.filter(m=>'viewerMultiPick' in m.data).map(m=>m.data)};
}

test('the multi-view messages reach the viewer only from the page and only as a list of at most 16 names',()=>{
 const b=multiBridge();
 expect(b.send({multi:['Ann','Bob 2','IronHaggis']})).toBe(true);
 expect(b.send({multi:['⟦MAIN⟧']})).toBe(false);
 expect(b.send({multi:[]})).toBe(true);
 expect(b.send({multi:Array.from({length:16},(_,i)=>'Bot'+i),multiDistance:48})).toBe(true);
 expect(b.send({multi:Array.from({length:17},(_,i)=>'Bot'+i)})).toBe(false);
 for(const bad of ['Ann',[1],[''],['Ann','ann'],[' Ann'],['ThirteenChars'],['<b>'],[['Ann']],null,{0:'Ann',length:1}])expect(b.send({multi:bad})).toBe(false);
 for(const bad of [15,129,48.5,'48',null])expect(b.send({multiDistance:bad})).toBe(false);
 for(const good of [16,48,128])expect(b.send({multiDistance:good})).toBe(true);
 expect(b.send({multi:['Ann']},{})).toBe(false);
 expect(b.send({multi:['Ann']},b.host.parent,'https://example.com')).toBe(false);
 // Other messages are not this rule's business.
 expect(b.send({follow:'Ann'})).toBe(true);
});

test('a click in a view of the wall tells the page the asked name and the view number, after the viewer is ready',async()=>{
 const b=multiBridge();
 b.send({multi:['Ann','HiddenActor','Cat']});b.panes(3);
 b.click(150);expect(b.picks()).toEqual([]);
 await b.ready();
 b.click(50);b.click(250);
 expect(b.picks()).toEqual([{viewerMultiPick:'Ann',index:0},{viewerMultiPick:'Cat',index:2}]);
 expect(b.messages.at(-1)!.origin).toBe('http://localhost:3102');
 // A drag, a press on a control, another button, and a press that ends in another view are not clicks.
 b.click(50,70);b.click(50,50,'INPUT');b.click(50,50,'CANVAS',2);b.click(50,150);
 expect(b.picks()).toHaveLength(2);
 // Every name leaves the viewer as it was asked.
 b.click(150);expect(b.picks().at(-1)).toEqual({viewerMultiPick:'HiddenActor',index:1});
 // The views must be the asked ones: no report while the count differs, and none after the wall closes.
 b.panes(2);b.click(50);b.panes(3);b.send({multi:[]});b.click(50);
 expect(b.picks()).toHaveLength(3);
});

test('the tiling messages reach the viewer only from the page and only with values in range',()=>{
 const b=multiBridge();
 for(const good of [{mode:'grid'},{mode:'main',main:'Ann',gap:4,ratio:0.62,animate:true,color:'#1e1e1e'},{main:'IronHaggis'},{main:3},{gap:0},{gap:24},{ratio:0.5},{ratio:0.8},{animate:false},{}])expect(b.send({multiLayout:good})).toBe(true);
 for(const bad of [{mode:'spiral'},{mode:1},{main:'<b>'},{main:16},{main:-1},{main:1.5},{gap:25},{gap:-1},{gap:2.5},{gap:'4'},{ratio:0.49},{ratio:0.81},{ratio:'0.6'},{animate:1},{color:'red'},{color:'#12345'},{color:'#1e1e1e;x'},{mode:'grid',extra:1},{__proto__:null,toString:1},['grid'],'grid',null,5])expect(b.send({multiLayout:bad})).toBe(false);
 expect(b.send({multiOrder:['Bob','Ann','Haggis']})).toBe(true);
 for(const bad of [['Ann','ann'],['<b>'],'Ann',null,Array.from({length:17},(_,i)=>'Bot'+i)])expect(b.send({multiOrder:bad})).toBe(false);
 for(const good of ['Ann','Haggis',0,15])expect(b.send({multiFocus:good})).toBe(true);
 for(const bad of ['<b>','ThirteenChars',16,-1,1.5,null,['Ann']])expect(b.send({multiFocus:bad})).toBe(false);
 expect(b.send({multiChrome:false})).toBe(true);expect(b.send({multiChrome:true})).toBe(true);
 for(const bad of [0,'false',null])expect(b.send({multiChrome:bad})).toBe(false);
 // One bad part stops the whole message, and so does another sender.
 expect(b.send({multiLayout:{mode:'main'},multiFocus:'<b>'})).toBe(false);
 expect(b.send({multiLayout:{mode:'main'}},{})).toBe(false);expect(b.send({multiOrder:['Ann']},b.host.parent,'https://example.com')).toBe(false);
 expect(b.send({multiFocus:'Ann'},{})).toBe(false);expect(b.send({multiChrome:false},b.host.parent,'https://example.com')).toBe(false);
});

test('a click names the view by its number in the asked order, after a new order and while views cross',async()=>{
 const b=multiBridge();await b.ready();
 b.send({multi:['Ann','Bob','Cat']});b.panes(3);
 // The viewer puts the listed views first and keeps the others: Cat, Ann, Bob. The view at x = 0 is still Ann's.
 b.send({multiOrder:['Cat']});b.panes(3,[1,2,0]);
 b.click(50);b.click(250);
 expect(b.picks()).toEqual([{viewerMultiPick:'Ann',index:1},{viewerMultiPick:'Cat',index:0}]);
 // A refused order changes nothing.
 b.send({multiOrder:['Bob','bob']});b.send({multiOrder:['Bob']},{});b.click(150);
 expect(b.picks().at(-1)).toEqual({viewerMultiPick:'Bob',index:2});
 // Two views over one point while they move: the one drawn last (the higher z-index) is the one clicked.
 const over={dataset:{pane:'2'},style:{zIndex:'9'},getBoundingClientRect:()=>({left:0,right:100,top:0,bottom:100})};
 b.panes(2,[1,0],[over]);b.click(50);
 expect(b.picks().at(-1)).toEqual({viewerMultiPick:'Bob',index:2});
 // A view that closes has no number and is not counted; a number outside the asked list is no view.
 b.panes(3,[1,7,0]);b.click(150);expect(b.picks()).toHaveLength(4);
});

test('the view under the pointer is reported to the page when it changes',async()=>{
 const b=multiBridge();
 b.send({multi:['Ann','Bob']});b.panes(2);b.move(50);
 expect(b.of('viewerMultiHover')).toEqual([]);
 await b.ready();
 b.move(60);b.move(70);b.move(150);b.move(150,'INPUT');b.move(50);b.leave();b.leave();
 expect(b.of('viewerMultiHover')).toEqual([1,-1,0,-1]);
 expect(b.messages.at(-1)!.origin).toBe('http://localhost:3102');
 // No wall: no report.
 b.send({multi:[]});b.move(50);b.leave();
 expect(b.of('viewerMultiHover')).toHaveLength(4);
});

test('the wall keys pressed in the viewer go to the page and not to the camera, only while the wall is open',()=>{
 const b=multiBridge();
 // No wall: the arrows are the camera's. The wall key and the step keys go to the page.
 for(const k of ['ArrowLeft','h','Enter',' ','1','f','Escape','?'])expect(b.key(k)).toBe(false);
 expect(b.key('\\')).toBe(true);expect(b.key(']')).toBe(true);
 expect(b.of('atlasWallKey')).toEqual([{key:'\\',shift:false}]);expect(b.of('atlasStep')).toEqual([1]);
 b.send({multi:['Ann','Bob']});
 const keys=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','h','j','k','l','Enter',' ','1','9','f','?','Escape'];
 for(const k of keys)expect(b.key(k)).toBe(true);
 expect(b.key('ArrowLeft',{shiftKey:true})).toBe(true);expect(b.key('H',{shiftKey:true})).toBe(true);
 expect(b.of('atlasWallKey').slice(1)).toEqual([...keys.map(key=>({key,shift:false})),{key:'ArrowLeft',shift:true},{key:'H',shift:true}]);
 expect(b.messages.at(-1)!.origin).toBe('http://localhost:3102');
 // Other keys, keys with Ctrl, Alt or Meta, and keys typed in a field stay in the viewer.
 const before=b.of('atlasWallKey').length;
 for(const k of ['w','a','0','x','Tab'])expect(b.key(k)).toBe(false);
 expect(b.key('ArrowLeft',{ctrlKey:true})).toBe(false);expect(b.key('f',{metaKey:true})).toBe(false);expect(b.key('Enter',{altKey:true})).toBe(false);
 expect(b.key('Enter',{target:{tagName:'INPUT'}})).toBe(false);expect(b.key('\\',{target:{tagName:'TEXTAREA'}})).toBe(false);
 expect(b.of('atlasWallKey')).toHaveLength(before);
 b.send({multi:[]});expect(b.key('ArrowLeft')).toBe(false);
});

test('a refused multi-view message does not change the names the bridge reports, and embed=1 leaves the report to the viewer',async()=>{
 const b=multiBridge();await b.ready();
 b.send({multi:['Ann','Bob']});b.send({multi:['Eve','Mal','Mal']});b.send({multi:['Eve','Bob']},{});b.panes(2);
 b.click(50);expect(b.picks()).toEqual([{viewerMultiPick:'Ann',index:0}]);
 const e=multiBridge('&embed=1');await e.ready();e.send({multi:['Ann','Bob']});e.panes(2);e.click(50);
 expect(e.picks()).toEqual([]);
});

test('a name in the viewer URL is not relayed as a follow while the wall is open',async()=>{
 const d=browser(),on:any[]=[];let relay:any;d.host.location.href+='&follow=Worker';d.host.setInterval=(fn:any)=>{relay=fn;};
 d.host.addEventListener=(t:string,fn:any)=>{if(t==='message')on.push(fn);};
 installViewerBridge(d.host);await d.consume();d.geometry();d.present();d.frame();d.frame();d.frame();
 const send=(data:any)=>{for(const f of on)f({origin:'http://localhost:3102',source:d.host.parent,data,stopImmediatePropagation:()=>{}});};
 const follows=()=>d.messages.filter(m=>'atlasFollow' in m.data).map(m=>m.data.atlasFollow);
 send({multi:['Ann','Bob']});for(let i=0;i<30;i++)relay();
 expect(follows()).toEqual([]);
 send({multi:[]});relay();expect(follows()).toEqual([]);
 d.host.location.href=d.host.location.href.replace('follow=Worker','follow=Third');relay();
 expect(follows()).toEqual(['Third']);
});

function groundBrowser(){
 const b=browser(),hostListeners:Function[]=[];
 b.host.addEventListener=(t:string,fn:Function)=>{if(t==='message')hostListeners.push(fn);};
 class Socket {
  listeners:Function[]=[];handler:any=null;constructor(..._args:any[]){}
  addEventListener(t:string,fn:Function){if(t==='message')this.listeners.push(fn);}
  get onmessage(){return this.handler;}set onmessage(fn:any){this.handler=fn;}
  message(m:any){const e={data:JSON.stringify(m),origin:'wss://x'};for(const f of this.listeners)f(e);this.handler?.(e);}}
 b.host.WebSocket=Socket;b.host.MessageEvent??=class{data:any;origin:any;constructor(_t:string,i:any){this.data=i.data;this.origin=i.origin;}};
 installViewerBridge(b.host);
 const socket:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed'),seen:any[]=[];socket.onmessage=(e:any)=>seen.push(JSON.parse(e.data));
 const page=(data:any,origin=b.host.location.origin,source=b.host.parent)=>{for(const f of hostListeners)f({data,origin,source,stopImmediatePropagation(){}});};
 const zone=()=>seen.at(-1).w??[];
 // What the viewer draws: rs-world WorldState applies the zone records of each tick in order. oa adds a pile, od deletes
 // the first pile of that type on the tile, oc changes the pile with the old count, else the first of that type.
 const drawn=()=>{
  const tiles=new Map<string,[number,number][]>();let area:any=null;
  for(const m of seen)for(const r of m.w??[]){
   const key=`${r.x},${r.z},${r.l}`,list=tiles.get(key)??[];
   if(r.e==='za'){const inside=(a:any,x:number,z:number)=>a&&x>=a.x&&x<a.x+a.w&&z>=a.z&&z<a.z+a.h;for(const k of [...tiles.keys()]){const [x,z]=k.split(',').map(Number) as [number,number];if(r.r||!inside(area,x,z)||!inside(r,x,z))tiles.delete(k);}area=r;continue;}
   if(r.e==='oa'&&r.id>=0&&r.n>=1)list.push([r.id,r.n]);
   if(r.e==='od'){const i=list.findIndex(p=>p[0]===r.id);if(i>=0)list.splice(i,1);}
   if(r.e==='oc'&&r.n>=1){const p=list.find(p=>p[0]===r.id&&p[1]===r.n0)??list.find(p=>p[0]===r.id);if(p)p[1]=r.n;}
   list.length?tiles.set(key,list):tiles.delete(key);
  }
  return Object.fromEntries(tiles);
 };
 return {b,socket,seen,page,zone,drawn};
}
test('ground items from the page reach the viewer as oa records inside the held area, and leave as od records',async()=>{
 const {b,socket,page,zone,drawn}=groundBrowser();await b.consume();
 page({botGround:[[3218,3242,0,526,1],[3218,3242,0,526,1],[3219,3242,0,995,40],[3500,3500,0,995,1]]});
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 // The pile outside the held area is not sent: the viewer would drop it.
 expect(zone()).toEqual([{e:'za',x:3200,z:3200,w:96,h:96,r:1},{e:'oa',x:3218,z:3242,l:0,id:526,n:1},{e:'oa',x:3218,z:3242,l:0,id:526,n:1},{e:'oa',x:3219,z:3242,l:0,id:995,n:40}]);
 // With nothing new, a tick reaches the viewer as the feed sent it.
 socket.message({t:'tick',k:2,ms:600});expect(zone()).toEqual([]);
 // One bone picked up, and the coins stack grows: every pile of a changed type on the tile is deleted and added again.
 page({botGround:[[3218,3242,0,526,1],[3219,3242,0,995,45]]});
 socket.message({t:'tick',k:3,ms:600});
 expect(zone()).toEqual([{e:'od',x:3218,z:3242,l:0,id:526},{e:'od',x:3218,z:3242,l:0,id:526},{e:'oa',x:3218,z:3242,l:0,id:526,n:1},{e:'od',x:3219,z:3242,l:0,id:995},{e:'oa',x:3219,z:3242,l:0,id:995,n:45}]);
 expect(drawn()).toEqual({'3218,3242,0':[[526,1]],'3219,3242,0':[[995,45]]});
});
test('a later pile of one type leaves the viewer, not the first one (the viewer deletes the first pile of a type)',async()=>{
 const {b,socket,page,drawn}=groundBrowser();await b.consume();
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,20]]});
 socket.message({t:'tick',k:2,ms:600});
 expect(drawn()).toEqual({'3219,3242,0':[[995,10],[995,20]]});
 page({botGround:[[3219,3242,0,995,10]]});
 socket.message({t:'tick',k:3,ms:600});
 expect(drawn()).toEqual({'3219,3242,0':[[995,10]]});
 page({botGround:[[3219,3242,0,995,20]]});
 socket.message({t:'tick',k:4,ms:600});
 expect(drawn()).toEqual({'3219,3242,0':[[995,20]]});
});
test('an obj that the feed itself sends is not added again, and a reset adds the page rows again',async()=>{
 const {b,socket,page,drawn}=groundBrowser();await b.consume();
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1},{e:'oa',x:3218,z:3242,l:0,id:526,n:1}]});
 page({botGround:[[3218,3242,0,526,1],[3218,3242,0,526,1]]});
 socket.message({t:'tick',k:2,ms:600});
 expect(drawn()).toEqual({'3218,3242,0':[[526,1],[526,1]]});
 socket.message({t:'tick',k:3,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 expect(drawn()).toEqual({'3218,3242,0':[[526,1],[526,1]]});
});
test('feed del and count records that hit a pile of the bridge are repaired on the same tick',async()=>{
 const {b,socket,page,drawn}=groundBrowser();await b.consume();
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 page({botGround:[[3219,3242,0,995,10]]});
 socket.message({t:'tick',k:2,ms:600});
 // A public pile of 10 appears beside the bridge's private 10: the account sees both, the feed sends one.
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,10]]});
 socket.message({t:'tick',k:3,ms:600,w:[{e:'oa',x:3219,z:3242,l:0,id:995,n:10}]});
 expect(drawn()).toEqual({'3219,3242,0':[[995,10],[995,10]]});
 // The feed changes its pile to 30, and the viewer changes the first pile of 10, which is the bridge's.
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,30]]});
 socket.message({t:'tick',k:4,ms:600,w:[{e:'oc',x:3219,z:3242,l:0,id:995,n0:10,n:30}]});
 expect(drawn()['3219,3242,0']!.map(p=>p[1]).sort((a,c)=>a-c)).toEqual([10,30]);
 // The feed's pile leaves, and the viewer deletes the first pile of coins: the private 10 stays.
 page({botGround:[[3219,3242,0,995,10]]});
 socket.message({t:'tick',k:5,ms:600,w:[{e:'od',x:3219,z:3242,l:0,id:995}]});
 expect(drawn()).toEqual({'3219,3242,0':[[995,10]]});
});
test('a feed del that hits a pile of the bridge leaves no ghost pile after the private pile goes',async()=>{
 const {b,socket,page,drawn}=groundBrowser();await b.consume();
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 page({botGround:[[3219,3242,0,995,10]]});
 socket.message({t:'tick',k:2,ms:600});
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,10]]});
 socket.message({t:'tick',k:3,ms:600,w:[{e:'oa',x:3219,z:3242,l:0,id:995,n:10}]});
 page({botGround:[[3219,3242,0,995,10]]});
 socket.message({t:'tick',k:4,ms:600,w:[{e:'od',x:3219,z:3242,l:0,id:995}]});
 expect(drawn()).toEqual({'3219,3242,0':[[995,10]]});
 page({botGround:[]});
 socket.message({t:'tick',k:5,ms:600});
 expect(drawn()).toEqual({});
});
test('a public pile and a private pile of one type on a tile each show once',async()=>{
 const {b,socket,page,drawn}=groundBrowser();await b.consume();
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1},{e:'oa',x:3219,z:3242,l:0,id:995,n:20}]});
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,20]]});
 socket.message({t:'tick',k:2,ms:600});
 expect(drawn()['3219,3242,0']!.map(p=>p[1]).sort((a,c)=>a-c)).toEqual([10,20]);
});
test('ground rows from another sender or with a bad row change nothing',async()=>{
 const {b,socket,page,zone}=groundBrowser();await b.consume();
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 page({botGround:[[3218,3242,0,526,1]]},'https://evil.example');
 page({botGround:[[3218,3242,0,526,1],[3218,3242,9,526,1]]});
 page({botGround:Array.from({length:1001},()=>[3218,3242,0,526,1])});
 socket.message({t:'tick',k:2,ms:600});
 expect(zone()).toEqual([]);
});
test('a feed count change and del after a private pile keep the feed order: the surviving public pile stays',async()=>{
 const {b,socket,page,drawn}=groundBrowser();await b.consume();
 const at={x:3219,z:3242,l:0,id:995};
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 page({botGround:[[3219,3242,0,995,10]]});socket.message({t:'tick',k:2,ms:600});
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,20]]});socket.message({t:'tick',k:3,ms:600,w:[{e:'oa',...at,n:20}]});
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,20],[3219,3242,0,995,10]]});socket.message({t:'tick',k:4,ms:600,w:[{e:'oa',...at,n:10}]});
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,20],[3219,3242,0,995,30]]});socket.message({t:'tick',k:5,ms:600,w:[{e:'oc',...at,n0:10,n:30}]});
 expect(drawn()['3219,3242,0']!.map(p=>p[1]).sort((a,c)=>a-c)).toEqual([10,20,30]);
 // The feed deletes its first pile, the 20.
 page({botGround:[[3219,3242,0,995,10],[3219,3242,0,995,30]]});socket.message({t:'tick',k:6,ms:600,w:[{e:'od',...at}]});
 expect(drawn()['3219,3242,0']!.map(p=>p[1]).sort((a,c)=>a-c)).toEqual([10,30]);
 page({botGround:[]});socket.message({t:'tick',k:7,ms:600});
 expect(drawn()).toEqual({'3219,3242,0':[[995,30]]});
});
test('respawn timers: a loc change to a watched depleted form marks the tile, a del ends it, and the page gets the list',async()=>{
 const {b,socket,page}=groundBrowser();await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 const lists=()=>b.messages.filter(m=>m.data.atlasDepleted).map(m=>m.data.atlasDepleted);
 page({respawnWatch:[450]});
 socket.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 socket.message({t:'tick',k:5,ms:600,w:[{e:'la',x:3210,z:3220,l:0,id:450,s:10,r:0},{e:'la',x:3211,z:3220,l:0,id:1276,s:10,r:0}]});
 expect(lists().at(-1)).toEqual({tick:5,list:[[3210,3220,0,450,5]]});
 socket.message({t:'tick',k:9,ms:600,w:[{e:'ld',x:3210,z:3220,l:0,s:10,r:0}]});
 expect(lists().at(-1)).toEqual({tick:9,list:[]});
 // A depleted loc in the snapshot of a newly held zone has no start tick.
 socket.message({t:'tick',k:12,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1},{e:'la',x:3230,z:3230,l:0,id:450,s:10,r:0}]});
 expect(lists().at(-1)).toEqual({tick:12,list:[[3230,3230,0,450,null]]});
 page({respawnWatch:[-1]});
 expect(lists().length).toBe(3);
});
test('respawn timers: a closed main feed and a new watch list send the page an empty list',async()=>{
 const b=browser(),hostListeners:Function[]=[];
 b.host.addEventListener=(t:string,fn:Function)=>{if(t==='message')hostListeners.push(fn);};
 class Socket {
  on:Record<string,Function[]>={};handler:any=null;constructor(..._args:any[]){}
  addEventListener(t:string,fn:Function){(this.on[t]??=[]).push(fn);}
  get onmessage(){return this.handler;}set onmessage(fn:any){this.handler=fn;}
  message(m:any){const e={data:JSON.stringify(m),origin:'wss://x'};for(const f of this.on.message??[])f(e);this.handler?.(e);}
  close(){for(const f of this.on.close??[])f({});}}
 b.host.WebSocket=Socket;b.host.MessageEvent??=class{data:any;origin:any;constructor(_t:string,i:any){this.data=i.data;this.origin=i.origin;}};
 installViewerBridge(b.host);await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 const page=(data:any)=>{for(const f of hostListeners)f({data,origin:b.host.location.origin,source:b.host.parent,stopImmediatePropagation(){}});};
 const last=()=>b.messages.filter(m=>m.data.atlasDepleted).at(-1)?.data.atlasDepleted;
 const s1:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');s1.onmessage=()=>{};
 page({respawnWatch:[450]});
 s1.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 s1.message({t:'tick',k:5,ms:600,w:[{e:'la',x:3210,z:3220,l:0,id:450,s:10,r:0}]});
 expect(last().list.length).toBe(1);
 s1.close();
 expect(last().list).toEqual([]);
 const s2:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');s2.onmessage=()=>{};
 s2.message({t:'tick',k:9,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1},{e:'la',x:3210,z:3220,l:0,id:450,s:10,r:0}]});
 expect(last().list.length).toBe(1);
 page({respawnWatch:[451]});
 expect(last().list).toEqual([]);
});

test('fullRoster ignores delta frames received before the first full frame',async()=>{
 const b=browser();class Socket {listeners=new Map<string,Function[]>();constructor(..._args:any[]){}addEventListener(t:string,fn:Function){this.listeners.set(t,[...(this.listeners.get(t)||[]),fn]);}message(m:any){for(const f of this.listeners.get('message')||[])f({data:JSON.stringify(m),origin:'wss://x'});}}
 b.host.WebSocket=Socket;b.host.MessageEvent??=class{data:any;origin:any;constructor(_t:string,i:any){this.data=i.data;this.origin=i.origin;}};
 installViewerBridge(b.host);const s:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 s.message({t:'roster',k:10,d:1,lv:[],j:[[9,'Early',3100,3100,0,3]],m:[]});
 expect(b.messages.filter(m=>m.data.atlasRoster)).toHaveLength(0);
 s.message({t:'roster',k:20,p:[[8,'Worker',3201,3201,0,50]],npcs:0});
 expect(b.messages.filter(m=>m.data.atlasRoster).at(-1)!.data.atlasRoster.players).toEqual([['Worker',3201,3201,0,50]]);
});

test('respawnWatch promotes an open secondary feed when the main feed closes',async()=>{
 const b=browser(),hostListeners:Function[]=[];
 b.host.addEventListener=(t:string,fn:Function)=>{if(t==='message')hostListeners.push(fn);};
 class Socket {on:Record<string,Function[]>={};constructor(..._args:any[]){}addEventListener(t:string,fn:Function){(this.on[t]??=[]).push(fn);}open(){for(const f of this.on.open??[])f({});}message(m:any){const e={data:JSON.stringify(m),origin:'wss://x'};for(const f of this.on.message??[])f(e);}close(){for(const f of this.on.close??[])f({});}}
 b.host.WebSocket=Socket;installViewerBridge(b.host);await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 const page=(data:any)=>{for(const f of hostListeners)f({data,origin:b.host.location.origin,source:b.host.parent,stopImmediatePropagation(){}});};
 const lists=()=>b.messages.filter(m=>m.data.atlasDepleted).map(m=>m.data.atlasDepleted);
 const s1:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed'),s2:any=new b.host.WebSocket('wss://rs-sdk-demo.fly.dev/worldfeed');
 s1.open();s2.open();page({respawnWatch:[450]});
 s1.message({t:'tick',k:1,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 s1.message({t:'tick',k:2,ms:600,w:[{e:'la',x:3210,z:3220,l:0,id:450,s:10,r:0}]});
 expect(lists().at(-1)).toEqual({tick:2,list:[[3210,3220,0,450,2]]});
 s1.close();
 expect(lists().at(-1)).toEqual({tick:0,list:[]});
 s2.message({t:'tick',k:4,ms:600,w:[{e:'za',x:3200,z:3200,w:96,h:96,r:1}]});
 s2.message({t:'tick',k:7,ms:600,w:[{e:'la',x:3210,z:3220,l:0,id:450,s:10,r:0}]});
 expect(lists().at(-1)).toEqual({tick:7,list:[[3210,3220,0,450,7]]});
});

test('multi-view pointerup ignores cleared pane arrays without throwing',async()=>{
 const b=browser(),on:Record<string,any[]>={};
 b.host.addEventListener=(t:string,fn:any)=>{(on[t]??=[]).push(fn);};
 let paned=false;
 b.host.document={querySelector:()=>null,querySelectorAll:(q:string)=>q==='.multi-view .multi-pane[data-pane]'&&paned?[{dataset:{pane:'1'},style:{zIndex:'0'},getBoundingClientRect:()=>({left:0,right:100,top:0,bottom:100})}]:[]};
 installViewerBridge(b.host);await b.consume();b.geometry();b.present();b.frame();b.frame();b.frame();
 for(const f of on.message??[])f({origin:'http://localhost:3102',source:b.host.parent,data:{multi:['Ann','Bob']},stopImmediatePropagation(){}});
 paned=true;
 for(const f of on.pointerdown??[])f({clientX:50,clientY:50,button:0,target:{tagName:'CANVAS'}});
 for(const f of on.message??[])f({origin:'http://localhost:3102',source:b.host.parent,data:{multi:['Only']},stopImmediatePropagation(){}});
 paned=false;
 for(const f of on.pointerup??[])f({clientX:50,clientY:50,button:0,target:{tagName:'CANVAS'}});
 expect(b.states().at(-1).state).toBe('ready');
 expect(b.messages.some(m=>'viewerMultiPick'in m.data)).toBe(false);
});

test('panTo messages require parent origin and valid coordinates and clear stale follow URL params',()=>{
 const b=multiBridge('&follow=OldBot');
 const replaced:string[]=[];
 b.host.history={state:null,replaceState:(_s:any,_t:any,next:string)=>{replaced.push(next);b.host.location.href=next;}};
 expect(b.send({panTo:{x:3222,z:3218}})).toBe(true);
 expect(replaced.at(-1)).not.toContain('follow=');
 expect(b.send({panTo:{x:3100,z:3525,level:2}})).toBe(true);
 // Rejects untrusted origins, non-parent senders, and invalid coordinates/levels.
 expect(b.send({panTo:{x:3222,z:3218}},b.host.parent,'https://evil.example')).toBe(false);
 expect(b.send({panTo:{x:3222,z:3218}},{},'http://localhost:3102')).toBe(false);
 for(const bad of [null,{x:-1,z:100},{x:16384,z:100},{x:NaN,z:100},{x:3200,z:3200,level:4},{x:3200,z:3200,level:1.5}])
  expect(b.send({panTo:bad})).toBe(false);
});

test('opening the Fleet wall or sending atlasCloseWorldMap closes an open 2D world map overlay',async()=>{
 const b=multiBridge();
 let open=true,clicks=0,escapes=0,hasCloseBtn=true;
 const modalBox={dispatchEvent:(ev:any)=>{if(ev?.key==='Escape'&&ev?.bubbles===true){escapes++;open=false;}}};
 b.host.KeyboardEvent=class{key:string;bubbles:boolean;constructor(_t:string,init:any){this.key=init.key;this.bubbles=!!init.bubbles;}};
 b.host.document={
  querySelector:(sel:string)=>sel==='.worldmap-modal-overlay'&&open?{
   querySelector:(q:string)=>{
    const parts=q.split(',').map(s=>s.trim());
    if(hasCloseBtn&&parts.includes('.worldmap-close-button'))return {click:()=>{clicks++;open=false;}};
    if(parts.includes('.worldmap-modal'))return modalBox;
    return null;
   },
  }:null,
  querySelectorAll:()=>[],
 };
 await b.ready();
 expect(b.send({multi:['Ann','Bob']})).toBe(true);
 expect(open).toBe(false);
 expect(clicks).toBe(1);
 open=true;
 expect(b.send({atlasCloseWorldMap:true})).toBe(true);
 expect(open).toBe(false);
 expect(clicks).toBe(2);
 // Fallback dispatches Escape on .worldmap-modal when no close button element exists.
 open=true;hasCloseBtn=false;
 expect(b.send({atlasCloseWorldMap:true})).toBe(true);
 expect(open).toBe(false);
 expect(escapes).toBe(1);
});
