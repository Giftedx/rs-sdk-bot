import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8'),shell=readFileSync(new URL('./client-shell.js',import.meta.url),'utf8');
const worldCode=html.slice(html.indexOf('function mapWorld(){'),html.indexOf('function drawMap(){'));
const bots=[{name:'Live',practice:false,pos:{x:50,z:50}},{name:'Practice',practice:true,pos:{x:52,z:50}}];
function canvas(){const dots:number[][]=[];const g:any=new Proxy({fillRect:(...args:number[])=>{if(args[2]===2&&args[3]===4)dots.push(args);}}, {get:(o:any,k)=>k in o?o[k]:()=>{}});return {dots,clientWidth:800,clientHeight:800,width:146,height:146,getContext:()=>g};}
test('the live world map excludes practice markers and their click targets',()=>{
 const code=html.slice(html.indexOf('function drawMap(){'),html.indexOf("$('#map').onclick")),c=canvas();
 const run=new Function('S','sel','$',`const mode='2d',MAPI=null,window={},PLACES=[],st=()=>['off'],MARK='main';${worldCode}${code};drawMap();`);
 run({bots,map:{x0:0,z0:0,w:100,h:100,scale:1}},null,()=>c);
 expect((c as any)._p.map((p:any)=>p[2])).toEqual(['Live']);
 run({bots,map:{x0:0,z0:0,w:100,h:100,scale:1}},'Practice',()=>c);
 expect((c as any)._p.map((p:any)=>p[2])).toEqual(['Practice']);
});
// A minimap dot has the shape of the game's map dot; the fake canvas counts its body, 2 by 4 pixels.
test('the live minimap draws a live fleet bot and excludes practice markers',()=>{
 const withMate=[...bots,{name:'Mate',practice:false,pos:{x:51,z:50}}];
 const start=shell.indexOf('  function minimap(){'),code=shell.slice(start,shell.indexOf('  // A click on the minimap',start)),c=canvas();
 const run=new Function('S','hud','selected',`const account=()=>S.bots[selected],sel=account().name,window={},mode='2d',st=()=>['off'];let miniView;${worldCode}${code};minimap();`);
 run({bots:withMate,map:{x0:0,z0:0,w:100,h:100,scale:1}},{querySelector:(s:string)=>s.endsWith('canvas')?c:null},0);
 expect(c.dots).toHaveLength(1);
 c.dots.length=0;
 run({bots:withMate,map:{x0:0,z0:0,w:100,h:100,scale:1}},{querySelector:(s:string)=>s.endsWith('canvas')?c:null},1);
 expect(c.dots).toHaveLength(0);
});

test('practice selection cannot open or retain the live-only 3D viewer',async()=>{
 const request=html.slice(html.indexOf('async function request3D(){'),html.indexOf("$('#b3').onclick"));
 let calls=0;const reasons:string[]=[];
 const run=new Function('S','sel','fetch','viewerUnavailable',`let VIEWER_REQUEST=0,VIEWER_TIMER,VIEWER;const showViewerStatus=()=>{},armViewerTimer=()=>{};${request};return request3D;`)({bots},'Practice',async()=>{calls++;return Response.json({available:false,reason:'upstream'});},(s:string)=>reasons.push(s));
 await run();expect(calls).toBe(0);expect(reasons[0]).toContain('Practice');
 const sync=html.slice(html.indexOf('function syncWorld(){'),html.indexOf('function chainHud('));
 const update=new Function('S','sel','viewerUnavailable',`const mode='3d',window={},VIEWER={url:null},$=()=>({}),showViewerStatus=()=>{};${sync};return syncWorld;`)({bots},'Practice',(s:string)=>reasons.push(s));
 update();expect(reasons).toHaveLength(2);
});

function squareHarness(fetch?:()=>Promise<Response>){
 const code=shell.slice(shell.indexOf('  const squares=new Map()'),shell.indexOf('  // The 2D camera'));
 const images:any[]=[];let time=100;
 class Tile {complete=false;naturalWidth=0;src='';onload=()=>{};onerror=()=>{};constructor(){images.push(this);}}
 const api=new Function('window','Image','Date','minimap','drawMap','fetch',code+';return window.atlasSquare;')({},Tile,{now:()=>time},()=>{},()=>{},fetch);
 return {api,images,advance:()=>time+=30001};
}
test('only request exported map squares and fall back if the index fails',async()=>{
 const h=squareHarness(async()=>Response.json(['51_154']));
 h.api(51,153);
 await Bun.sleep(0);
 h.api(51,153);h.api(51,154);
 expect(h.images.map(img=>img.src)).toEqual(['/map-squares/51_154.png']);
 const offline=squareHarness(async()=>new Response(null,{status:503}));
 offline.api(51,154);
 await Bun.sleep(0);
 offline.api(51,154);
 expect(offline.images.map(img=>img.src)).toEqual(['/map-squares/51_154.png']);
});
test('a missing first map square does not disable other squares',()=>{
 const h=squareHarness();h.api(1,1);h.images[0].onerror();h.api(2,2);
 expect(h.images).toHaveLength(2);h.images[1].complete=true;h.images[1].naturalWidth=256;h.images[1].onload();
 expect(h.api(2,2)).toBe(h.images[1]);
});
test('failed map squares retry after a cooldown without a request on every redraw',()=>{
 const h=squareHarness();h.api(1,1);h.images[0].onerror();h.api(1,1);expect(h.images).toHaveLength(1);
 h.advance();h.api(1,1);expect(h.images).toHaveLength(2);
});

test('a minimap dot is blue for a ranked rival, grey for a bot farm account and white for any other player',()=>{
 const start=shell.indexOf('  function minimap(){'),code=shell.slice(start,shell.indexOf('  // A click on the minimap',start));
 const fills:string[]=[];let style='';
 const g:any={clearRect(){},save(){},restore(){},beginPath(){},arc(){},clip(){},translate(){},rotate(){},drawImage(){},fillRect(_x:number,_y:number,w:number){if(w===2)fills.push(style);},set fillStyle(v:string){style=v;},get fillStyle(){return style;}};
 const c={width:100,height:100,getContext:()=>g};
 const S={bots:[],snapshotAt:1,rivals:[{rows:[{name:'Kingston',fleet:false},{name:'Ours',fleet:true}]}],farms:[{names:['Steve01']}],map:{x0:0,z0:0,w:100,h:100,scale:1}};
 new Function('S','hud','mapWorld',`const account=()=>null,window={},mode='2d',st=()=>['off'];let miniView;${code};minimap();`)(S,{querySelector:(q:string)=>q.endsWith('canvas')?c:null},()=>({bots:[],roster:[['kingston',50,50],['steve01',51,51],['someone',52,52],['ours',53,53]]}));
 expect(fills).toEqual(['#19b3ff','#9a9a9a','#fff','#fff']);
});
