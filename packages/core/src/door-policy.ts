import { loadDoors } from '../../knowledge/src/catalog-doors';
import { itemsById } from '../../knowledge/src/catalog-items';
import type {Account,DoorBlock,Door} from './world-types';
import {completedQuestUnlocks,guildActorFacts,readScrollStages} from './guild-facts';
import {equipmentObserved} from './container-observation';
import {unwrapGuarded} from './worker-execution';
import { countWhere } from './inventory-count';
import { resolveDirectCollisionGrid } from './wasm-grid';
const clients=new WeakMap<object,unknown>();
export function registerRouteActor(sdk:object,client:unknown):void {if(client&&typeof client==='object')clients.set(unwrapGuarded(sdk),client);}
export function accountForSdk(sdk:any):Account {
    const raw=unwrapGuarded(sdk);
    const state=raw.getState(),client=clients.get(raw),actor=accountFromState(state,{skipVisibleLocs:true});
    if(client&&typeof client==='object'){
        if(!equipmentObserved(client))delete actor.worn;
        if((client as {ingame?:boolean}).ingame!==true)delete actor.doorStates;
    }
    const facts=guildActorFacts(client,state),unlocks=[...facts.unlocks,...completedQuestUnlocks(client)];
    const result={...actor,...facts,unlocks,questStages:{...readScrollStages(unlocks,state?.inventory),...facts.questStages}};
    // A retained account object must not retain a vanished dynamic world object.
    Object.defineProperty(result,'visibleLocs',{enumerable:true,get:()=>{if(!client||typeof client!=='object')return undefined;const c=client as {ingame?:boolean;isInGame?:()=>boolean};return (typeof c.isInGame==='function'?c.isInGame()===true:c.ingame===true)?visibleLocs(sdk.getState()):undefined;}});
    return result;
}

let stateRules:Door[]|undefined;
// These are current visible loc witnesses, never a remembered opening receipt.
// Closed at the original anchor wins over an inconsistent/stale open variant.
export function observedDoorStates(state:any,doors?:readonly Door[]):Record<string,boolean>{
    const result:Record<string,boolean>={};if(state?.inGame===false)return result;
    const rules=doors??(stateRules??=loadDoors().filter(d=>d.kind==='team') as unknown as Door[]);
    if(!doors){
        const p=state?.player;
        const locsDesc=state&&typeof state==='object'?Object.getOwnPropertyDescriptor(state,'nearbyLocs'):undefined;
        if(locsDesc?.get&&p&&Number.isInteger(p.worldX)&&Number.isInteger(p.worldZ)&&Number.isInteger(p.level)){
            let anyNear=false;
            for(const d of rules){
                if(d.kind!=='team'||!d.open)continue;
                if((d.level===p.level&&Math.abs(d.x-p.worldX)<=32&&Math.abs(d.z-p.worldZ)<=32)||(d.open.level===p.level&&Math.abs(d.open.x-p.worldX)<=32&&Math.abs(d.open.z-p.worldZ)<=32)){anyNear=true;break;}
            }
            if(!anyNear)return result;
        }
    }
    if(!Array.isArray(state?.nearbyLocs))return result;
    for(const d of rules){if(d.kind!=='team'||!d.open)continue;const at=(l:any,t:{id:number;x:number;z:number;level:number})=>l.id===t.id&&l.x===t.x&&l.z===t.z&&l.level===t.level;
        const key=`${d.level},${d.x},${d.z}`;
        if(state.nearbyLocs.some((l:any)=>at(l,d)))result[key]=false;
        else if(state.nearbyLocs.some((l:any)=>at(l,d.open!)))result[key]=true;
    }
    return result;
}
export function visibleLocs(state:any):ReadonlyArray<{id:number;x:number;z:number;level:number}>|undefined {
    const p=state?.player;if(state?.inGame===false||!p||!Number.isInteger(p.level)||!Array.isArray(state?.nearbyLocs))return undefined;
    return state.nearbyLocs.filter((l:any)=>l&&[l.id,l.x,l.z,l.level].every(Number.isSafeInteger)&&l.id>=0&&l.x>=0&&l.x<16384&&l.z>=0&&l.z<16384&&l.level===p.level).map((l:any)=>({id:l.id,x:l.x,z:l.z,level:l.level}));
}
export function accountFromState(state:any,opts?:{skipVisibleLocs?:boolean}):Account {
    const names=itemsById();
    const identify=(i:any)=>Number.isInteger(i?.id)?names.get(i.id)?.debugname:typeof i?.name==='string'?i.name.toLowerCase().replace(/ /g,'_'):undefined;
    const skills:Record<string,number>={},baseSkills:Record<string,number>={};
    for(const s of state?.skills??[])if(typeof s.name==='string'&&Number.isSafeInteger(s.level)&&s.level>=0){
        const k=s.name.toLowerCase();
        skills[k]=s.level;
        baseSkills[k]=Number.isSafeInteger(s.baseLevel)&&s.baseLevel>=0?s.baseLevel:s.level;
    }
    const combatLevel=Number.isSafeInteger(state?.player?.combatLevel)&&state.player.combatLevel>=3?state.player.combatLevel:undefined;
    const held=(Array.isArray(state?.inventory)?state.inventory:[]).filter((i:any)=>i.count>0);
    const equipment=Array.isArray(state?.equipment)?state.equipment.filter((i:any)=>i.count>0):undefined;
    const worn=equipment?.map(identify);
    const doorStates=observedDoorStates(state);
    const coins=countWhere(held, (i:any)=>identify(i)==='coins');
    const counts:Record<string,number>={};for(const i of held){const n=identify(i);if(typeof n==='string')counts[n]=(counts[n]??0)+i.count;}
    return {...(opts?.skipVisibleLocs?{}:{visibleLocs:visibleLocs(state)}),skills,baseSkills,...(combatLevel!==undefined?{combatLevel}:{}),coins,counts,items:held.map(identify).filter((s:unknown):s is string=>typeof s==='string'),packSlots:held.length,varps:{},...(worn?.every((s:unknown)=>typeof s==='string')?{worn:worn as string[]}:{}),...(Object.keys(doorStates).length?{doorStates}:{})};
}

export interface FlagGrid {isFlagged(x:number,z:number,level:number,mask:number):boolean;__set(x:number,z:number,level:number,mask:number):void;changeWall?(x:number,z:number,level:number,angle:number,shape:number,blockrange:boolean,route:boolean,add:boolean):void;isZoneAllocated?(x:number,z:number,level:number):boolean}
// These are the exact native CollisionFlag wall aliases, not movement masks.
const WALL=[128,2,8,32] as const;
const DELTA=[[-1,0],[0,1],[1,0],[0,-1]] as const;
const DIAG=[[-1,1],[1,1],[1,-1],[-1,-1]] as const;
export function directionalMasks(blocks:readonly DoorBlock[]):{x:number;z:number;level:number;mask:number}[]{
    return blocks.flatMap(b=>{
        if(b.whenAxis===undefined||!Number.isInteger(b.angle)||b.angle!<0||b.angle!>3)return [];
        const angle=b.angle!,d=DELTA[angle]!;
        // check_axis=true is the owner tile. For a true-side refusal block the
        // opposite tile's destination-facing bit; the reverse move stays open.
        return [{x:b.x+(b.whenAxis?d[0]:0),z:b.z+(b.whenAxis?d[1]:0),level:b.level,mask:WALL[b.whenAxis?(angle+2)%4:angle]!}];
    });
}
let doorPolicyDepth = 0;
let doorSavedWords = new Uint32Array(4096);
let doorSavedMasks = new Uint32Array(4096);

export function withDoorPolicy<T>(grid:FlagGrid,blocks:readonly DoorBlock[],query:()=>T):T {
    const direct=resolveDirectCollisionGrid(grid);
    if(direct){
        const topLevel=doorPolicyDepth===0;
        doorPolicyDepth++;
        let words=topLevel?doorSavedWords:new Uint32Array(Math.max(64,blocks.length*4));
        let masks=topLevel?doorSavedMasks:new Uint32Array(Math.max(64,blocks.length*4));
        let count=0;
        const baseWord=direct.baseWord;
        let mem=direct.mem();
        const wordOf=(x:number,z:number,level:number):number=>{
            if(level<0||level>3||x<0||x>=16384||z<0||z>=16384)return -1;
            const zp=mem[baseWord+((level<<22)|((z>>>3)<<11)|(x>>>3))]!;
            return zp?((zp>>>2)+((x&7)|((z&7)<<3))):-1;
        };
        const record=(w:number)=>{
            if(w<0)return;
            if(count>=words.length){
                const nextW=new Uint32Array(words.length*2),nextM=new Uint32Array(masks.length*2);
                nextW.set(words);nextM.set(masks);
                words=nextW;masks=nextM;
                if(topLevel){doorSavedWords=words;doorSavedMasks=masks;}
            }
            words[count]=w;
            masks[count++]=mem[w]!;
        };
        try {
            const hasWall=typeof grid.changeWall==='function';
            for(let i=0;i<blocks.length;i++){
                const b=blocks[i]!;
                if(hasWall&&b.whenAxis===undefined&&Number.isInteger(b.angle)&&Number.isInteger(b.shape)){
                    const bx=b.x,bz=b.z,bl=b.level,w0=wordOf(bx,bz,bl);
                    if(w0<0)continue;
                    const a=b.angle!&3,sh=b.shape!;
                    if(sh===0){
                        const d=DELTA[a]!,w1=wordOf(bx+d[0],bz+d[1],bl);
                        if(w1<0)continue;
                        record(w0);record(w1);
                    }else if(sh===1||sh===3){
                        const d=DIAG[a]!,w1=wordOf(bx+d[0],bz+d[1],bl);
                        if(w1<0)continue;
                        record(w0);record(w1);
                    }else if(sh===2){
                        const d1=DELTA[a]!,d2=DELTA[(a+1)&3]!;
                        const w1=wordOf(bx+d1[0],bz+d1[1],bl),w2=wordOf(bx+d2[0],bz+d2[1],bl);
                        if(w1<0||w2<0)continue;
                        record(w0);record(w1);record(w2);
                    }else{
                        for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)record(wordOf(bx+dx,bz+dz,bl));
                    }
                    grid.changeWall!(bx,bz,bl,b.angle!,sh,!!b.blockrange,false,true);
                    mem=direct.mem();
                }else if(b.whenAxis!==undefined&&Number.isInteger(b.angle)&&b.angle!>=0&&b.angle!<=3){
                    const angle=b.angle!,d=DELTA[angle]!;
                    const tx=b.x+(b.whenAxis?d[0]:0),tz=b.z+(b.whenAxis?d[1]:0);
                    const w=wordOf(tx,tz,b.level);
                    if(w<0)continue;
                    const bit=WALL[b.whenAxis?(angle+2)%4:angle]!;
                    const cur=mem[w]!;
                    if((cur&bit)===0){
                        record(w);
                        mem[w]=cur|bit;
                    }
                }
            }
            const result=query();
            if(result&&typeof(result as any).then==='function')throw Error('Door policy queries must be synchronous');
            return result;
        } finally {
            const restoreMem=direct.mem();
            for(let i=count-1;i>=0;i--)restoreMem[words[i]!]=masks[i]!;
            doorPolicyDepth--;
        }
    }
    const saved=new Map<string,{x:number;z:number;level:number;mask:number}>();
    const hasAlloc=typeof grid.isZoneAllocated==='function';
    // rsmod.__set and changeWall allocate unallocated zones, turning impassable void into walkable ground on restore.
    const allocated=(x:number,z:number,level:number)=>!hasAlloc||grid.isZoneAllocated!(x,z,level);
    const wallAllocated=(b:DoorBlock)=>{
        if(!allocated(b.x,b.z,b.level))return false;
        const a=b.angle!&3;
        if(b.shape===0){const d=DELTA[a]!;return allocated(b.x+d[0],b.z+d[1],b.level);}
        if(b.shape===1||b.shape===3){const d=DIAG[a]!;return allocated(b.x+d[0],b.z+d[1],b.level);}
        if(b.shape===2){const d1=DELTA[a]!,d2=DELTA[(a+1)&3]!;return allocated(b.x+d1[0],b.z+d1[1],b.level)&&allocated(b.x+d2[0],b.z+d2[1],b.level);}
        return true;
    };
    const read=(x:number,z:number,level:number)=>{let mask=0;for(let bit=0;bit<32;bit++)if(grid.isFlagged(x,z,level,1<<bit))mask|=1<<bit;return mask;};
    const save=(x:number,z:number,level:number)=>{if(!allocated(x,z,level))return;const key=`${level},${x},${z}`;if(!saved.has(key))saved.set(key,{x,z,level,mask:read(x,z,level)});};
    try {
        for(const b of blocks)if(b.whenAxis===undefined&&Number.isInteger(b.angle)&&Number.isInteger(b.shape)&&grid.changeWall){
            if(!wallAllocated(b))continue;
            for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)save(b.x+dx,b.z+dz,b.level);
            grid.changeWall(b.x,b.z,b.level,b.angle!,b.shape!,!!b.blockrange,false,true);
        }
        for(const b of directionalMasks(blocks)){
            if(!allocated(b.x,b.z,b.level))continue;
            save(b.x,b.z,b.level);
            grid.__set(b.x,b.z,b.level,read(b.x,b.z,b.level)|b.mask);
        }
        const result=query();
        if(result&&typeof(result as any).then==='function')throw Error('Door policy queries must be synchronous');
        return result;
    } finally {
        for(const b of saved.values())grid.__set(b.x,b.z,b.level,b.mask);
    }
}
