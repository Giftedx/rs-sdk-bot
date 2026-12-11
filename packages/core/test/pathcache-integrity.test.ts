import {test,expect,spyOn} from 'bun:test';
import {mkdtempSync,readFileSync,writeFileSync,utimesSync,rmSync,statSync} from 'node:fs';
import * as fs from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {pathfindingSourceKey,decodePathfindingSnapshot,verifyPathfindingSnapshotFile,writePathfindingSnapshot,restorePathfindingSnapshotFile,copyNonZeroPages} from '../src/pathcache';

const api={pathfindingSourceKey,decodePathfindingSnapshot,verifyPathfindingSnapshotFile,writePathfindingSnapshot};
const digest=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
function fixture(payload=Buffer.alloc(65536,7),key='fixture'){
 const header=Buffer.from(JSON.stringify({format:2,key,bytes:payload.length,sha256:digest(payload)}));
 const length=Buffer.alloc(4);length.writeUInt32LE(header.length);
 return Buffer.concat([length,header,payload]);
}

test('source identity changes when bytes change despite identical size and timestamp',()=>{
 const root=mkdtempSync(join(tmpdir(),'pathcache-source-')),wasm=join(root,'module'),collision=join(root,'collision'),doors=join(root,'doors.json'),initializer=join(root,'pathfinding.ts');
 try{
  writeFileSync(wasm,'AAAA');writeFileSync(collision,'BBBB');writeFileSync(doors,'[]');writeFileSync(initializer,'policy A');
  const source=()=>api.pathfindingSourceKey(wasm,collision,doors,initializer);
  const stamp=new Date('2026-01-01T00:00:00Z');utimesSync(wasm,stamp,stamp);utimesSync(collision,stamp,stamp);utimesSync(initializer,stamp,stamp);
  const before=source();
  writeFileSync(collision,'CCCC');utimesSync(collision,stamp,stamp);
  expect(source()).not.toBe(before);
  const changed=source();
  utimesSync(collision,new Date(),new Date());
  expect(source()).toBe(changed);
  writeFileSync(initializer,'policy B');utimesSync(initializer,stamp,stamp);
  expect(source()).not.toBe(changed);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('valid snapshot restores only for the matching source identity',()=>{
 const bytes=fixture();
 expect(api.decodePathfindingSnapshot(bytes,'fixture')).toEqual(new Uint8Array(65536).fill(7));
 expect(api.decodePathfindingSnapshot(bytes,'other')).toBeNull();
});

test('a same-length payload bitflip, truncation or oversized header is rejected',()=>{
 const bytes=fixture(),changed=Buffer.from(bytes);changed[changed.length-1]^=1;
 expect(api.decodePathfindingSnapshot(changed,'fixture')).toBeNull();
 expect(api.decodePathfindingSnapshot(bytes.subarray(0,bytes.length-1),'fixture')).toBeNull();
 const oversized=Buffer.from(bytes);oversized.writeUInt32LE(0xffffffff);
 expect(api.decodePathfindingSnapshot(oversized,'fixture')).toBeNull();
 expect(api.decodePathfindingSnapshot(Buffer.from([1,2,3]),'fixture')).toBeNull();
});

test('old or malformed snapshot metadata does not restore',()=>{
 const payload=Buffer.alloc(65536),headers=[
  JSON.stringify({format:1,key:'fixture',bytes:payload.length,sha256:digest(payload)}),
  JSON.stringify({format:2,key:'fixture',bytes:payload.length,sha256:'invalid'}),
  JSON.stringify({v:1,wasm:[4,0],data:[4,0]})+':'+payload.length,
  '{not json',
 ];
 for(const text of headers){const head=Buffer.from(text),length=Buffer.alloc(4);length.writeUInt32LE(head.length);expect(api.decodePathfindingSnapshot(Buffer.concat([length,head,payload]),'fixture')).toBeNull();}
});

test('written snapshot is checked from disk before replacing an existing snapshot',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pathcache-write-')),file=join(dir,'world.snap');
 writeFileSync(file,'old completed bytes');
 expect(()=>api.writePathfindingSnapshot(file,'fixture',new Uint8Array(1))).toThrow();
 expect(readFileSync(file,'utf8')).toBe('old completed bytes');
 api.writePathfindingSnapshot(file,'fixture',new Uint8Array(65536).fill(3));
 expect(api.verifyPathfindingSnapshotFile(file,'fixture')).toBe(true);
 const bytes=readFileSync(file);bytes[bytes.length-123]^=1;writeFileSync(file,bytes);
 expect(api.verifyPathfindingSnapshotFile(file,'fixture')).toBe(false);
});

test('snapshot read failures and invalid payloads leave native memory untouched',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pathcache-read-')),file=join(dir,'world.snap'),memory=new WebAssembly.Memory({initial:1});
 new Uint8Array(memory.buffer).fill(19);
 try{
  expect(restorePathfindingSnapshotFile(dir,'fixture',memory)).toBe(false);
  const bytes=fixture(Buffer.alloc(2*65536,7));writeFileSync(file,bytes);
  const read=fs.readSync;
  const fault=spyOn(fs,'readSync').mockImplementation(((fd:number,buffer:Buffer,offset:number,length:number,position:number)=>{
   if(buffer.length===2*65536){
    if(offset>0)throw Object.assign(Error('fixture read failure'),{code:'EIO'});
    return read(fd,buffer,offset,65536,position);
   }
   return read(fd,buffer,offset,length,position);
  }) as typeof fs.readSync);
  try{expect(restorePathfindingSnapshotFile(file,'fixture',memory)).toBe(false);}finally{fault.mockRestore();}
  expect(memory.buffer.byteLength).toBe(65536);
  expect(new Uint8Array(memory.buffer).every(value=>value===19)).toBe(true);
  bytes[bytes.length-1]^=1;writeFileSync(file,bytes);
  expect(restorePathfindingSnapshotFile(file,'fixture',memory)).toBe(false);
  expect(new Uint8Array(memory.buffer).every(value=>value===19)).toBe(true);
  writeFileSync(file,fixture(Buffer.alloc(2*65536,7)));
  const capped=new WebAssembly.Memory({initial:1,maximum:1});new Uint8Array(capped.buffer).fill(23);
  expect(restorePathfindingSnapshotFile(file,'fixture',capped)).toBe(false);
  expect(capped.buffer.byteLength).toBe(65536);
  expect(new Uint8Array(capped.buffer).every(value=>value===23)).toBe(true);
  expect(restorePathfindingSnapshotFile(file,'fixture',memory)).toBe(true);
  expect(memory.buffer.byteLength).toBe(2*65536);
  expect(new Uint8Array(memory.buffer).every(value=>value===7)).toBe(true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('native initialization errors remain visible, can retry, and cache writes are optional',async()=>{
 const root=resolve(import.meta.dir,'../../..');
 const probe=`
  import assert from 'node:assert/strict';
  import {mock} from 'bun:test';
  import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
  import {tmpdir} from 'node:os';
  import {join,resolve} from 'node:path';
  const dir=mkdtempSync(join(tmpdir(),'pathcache-load-')),blocker=join(dir,'not-a-directory');
  writeFileSync(blocker,'cache unavailable');
  const memory=new WebAssembly.Memory({initial:1});
  let calls=0;
  mock.module(resolve('vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js'),()=>({__wasm:{memory},changeLoc(){}}));
  mock.module(resolve('vendor/rs-sdk/sdk/pathfinding.ts'),()=>({initPathfinding(){calls++;if(calls===1)throw Error('native initialization failed');new Uint8Array(memory.buffer)[0]=42;}}));
  const {loadPathfinding}=await import('./packages/core/src/pathcache');
  const opts={cacheFile:join(blocker,'world.snap')};
  try{
   const first=loadPathfinding(opts);
   assert.equal(loadPathfinding(opts),first);
   await assert.rejects(first,/native initialization failed/);
   const retry=loadPathfinding(opts);
   assert.equal(loadPathfinding(opts),retry);
   assert.equal((await retry).restored,false);
   assert.equal(calls,2);
   assert.equal(new Uint8Array(memory.buffer)[0],42);
  }finally{rmSync(dir,{recursive:true,force:true});}
 `;
 const child=Bun.spawn([process.execPath,'-e',probe],{cwd:root,stdout:'pipe',stderr:'pipe',windowsHide:true});
 const deadline=setTimeout(()=>child.kill(),10000);
 try{
  const [code,stdout,stderr]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
  expect({code,stdout,stderr}).toEqual({code:0,stdout:'',stderr:''});
 }finally{clearTimeout(deadline);}
});

test('a restore writes the zero pages of the payload only below the old memory size',()=>{
 const P=65536,payload=Buffer.alloc(4*P);
 payload.fill(5,1*P,2*P);payload.fill(6,3*P,4*P); // pages 0 and 2 are zero, 1 and 3 are not
 const memory=new WebAssembly.Memory({initial:1});
 new Uint8Array(memory.buffer).fill(9);
 const had=memory.buffer.byteLength;memory.grow(3);
 const target=new Uint8Array(memory.buffer);target.fill(9,P); // a sentinel that real grown memory (zero) never holds
 copyNonZeroPages(payload,new Uint8Array(memory.buffer,0,payload.length),had);
 const page=(n:number)=>new Set(new Uint8Array(memory.buffer,n*P,P));
 expect([...page(0)]).toEqual([0]);   // below `had`: the zero page overwrites the old byte 9
 expect([...page(1)]).toEqual([5]);
 expect([...page(2)]).toEqual([9]);   // beyond `had`: the zero page is skipped, the sentinel stays
 expect([...page(3)]).toEqual([6]);
});

test('a call with the default files hashes them once, and a call that names its files hashes them every time',()=>{
 const first=api.pathfindingSourceKey(),second=api.pathfindingSourceKey();
 expect(second).toBe(first);
 const root=mkdtempSync(join(tmpdir(),'pathcache-default-')),a=join(root,'a'),b=join(root,'b'),c=join(root,'c.json'),d=join(root,'d');
 try{
  writeFileSync(a,'1');writeFileSync(b,'2');writeFileSync(c,'[]');writeFileSync(d,'4');
  const named=()=>api.pathfindingSourceKey(a,b,c,d);
  const one=named();writeFileSync(b,'9');
  expect(named()).not.toBe(one);
  // The key of the default files is not the key of other files.
  expect(first).not.toBe(one);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('streamed snapshot restore (>2 MiB) restores non-zero pages, rejects corruption, and rolls back mid-stream read faults',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pathcache-stream-')),file=join(dir,'big.snap');
 const P=65536,pages=40,payload=Buffer.alloc(pages*P); // 2.5 MiB total; 37 non-zero pages (>2 MiB stored) with sparse gap at 36..38
 for(let p=0;p<36;p++)payload.fill((p+1)&0xff,p*P,(p+1)*P);
 payload.fill(33,39*P,40*P);
 try{
  api.writePathfindingSnapshot(file,'stream-k',payload);
  expect(statSync(file).size).toBeLessThan(payload.length);
  const mem=new WebAssembly.Memory({initial:2});
  new Uint8Array(mem.buffer).fill(9);
  expect(restorePathfindingSnapshotFile(file,'stream-k',mem)).toBe(true);
  expect(mem.buffer.byteLength).toBe(pages*P);
  expect(new Uint8Array(mem.buffer,0,P).every(b=>b===1)).toBe(true);
  expect(new Uint8Array(mem.buffer,19*P,P).every(b=>b===20)).toBe(true);
  expect(new Uint8Array(mem.buffer,37*P,P).every(b=>b===0)).toBe(true);
  expect(new Uint8Array(mem.buffer,39*P,P).every(b=>b===33)).toBe(true);

  const corrupt=Buffer.from(readFileSync(file));corrupt[corrupt.length-10]^=1;writeFileSync(file,corrupt);
  const memBad=new WebAssembly.Memory({initial:2});
  new Uint8Array(memBad.buffer).fill(7);
  expect(restorePathfindingSnapshotFile(file,'stream-k',memBad)).toBe(false);
  expect(memBad.buffer.byteLength).toBe(2*P);
  expect(new Uint8Array(memBad.buffer).every(b=>b===7)).toBe(true);

  api.writePathfindingSnapshot(file,'stream-k',payload);
  const memFault=new WebAssembly.Memory({initial:2});
  new Uint8Array(memFault.buffer).fill(5);
  const realRead=fs.readSync;
  let chunkReads=0;
  const fault=spyOn(fs,'readSync').mockImplementation(((fd:number,buffer:Buffer,offset:number,length:number,position:number)=>{
   if(buffer.buffer.byteLength===16*P&&++chunkReads>4){
    throw Object.assign(Error('stream EIO'),{code:'EIO'});
   }
   return realRead(fd,buffer,offset,length,position);
  }) as typeof fs.readSync);
  try{expect(restorePathfindingSnapshotFile(file,'stream-k',memFault)).toBe(false);}finally{fault.mockRestore();}
  expect(new Uint8Array(memFault.buffer,0,2*P).every(b=>b===5)).toBe(true);
  expect(new Uint8Array(memFault.buffer,2*P).every(b=>b===0)).toBe(true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('Format 4 sparse snapshots shrink file size, clear stale prior zero pages, stay compatible with legacy Format 2, and reject malformed headers',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pathcache-fmt3-'));
 const P=65536;
 try{
  const payload=Buffer.alloc(10*P);
  payload.fill(42,2*P,3*P);
  payload.fill(77,7*P,8*P);
  const sparseFile=join(dir,'sparse.snap');
  api.writePathfindingSnapshot(sparseFile,'fmt3-k',payload);
  expect(statSync(sparseFile).size).toBeLessThan(3*P);
  expect(api.verifyPathfindingSnapshotFile(sparseFile,'fmt3-k')).toBe(true);
  const decoded=api.decodePathfindingSnapshot(readFileSync(sparseFile),'fmt3-k');
  expect(decoded).not.toBeNull();
  expect(Buffer.compare(Buffer.from(decoded!),payload)).toBe(0);

  // Restore into dirty pre-existing memory (had = 5 pages): zero pages [0,1,3,4] must be cleared, page 2 restored, page 7 written, pages 8..9 left zero.
  const memDirty=new WebAssembly.Memory({initial:5});
  new Uint8Array(memDirty.buffer).fill(99);
  expect(restorePathfindingSnapshotFile(sparseFile,'fmt3-k',memDirty)).toBe(true);
  expect(memDirty.buffer.byteLength).toBe(10*P);
  const view=new Uint8Array(memDirty.buffer);
  for(const z of [0,1,3,4,5,6,8,9])expect(view.subarray(z*P,(z+1)*P).every(b=>b===0)).toBe(true);
  expect(view.subarray(2*P,3*P).every(b=>b===42)).toBe(true);
  expect(view.subarray(7*P,8*P).every(b=>b===77)).toBe(true);

  // All-zero snapshot (0 stored payload pages) clears dirty memory cleanly.
  const zeroFile=join(dir,'zeros.snap');
  api.writePathfindingSnapshot(zeroFile,'zero-k',Buffer.alloc(4*P));
  expect(statSync(zeroFile).size).toBeLessThan(P);
  const memZero=new WebAssembly.Memory({initial:4});
  new Uint8Array(memZero.buffer).fill(55);
  expect(restorePathfindingSnapshotFile(zeroFile,'zero-k',memZero)).toBe(true);
  expect(new Uint8Array(memZero.buffer).every(b=>b===0)).toBe(true);

  // Legacy Format 2 file remains accepted by restorePathfindingSnapshotFile, verifyPathfindingSnapshotFile, and decodePathfindingSnapshot.
  const f2Head=Buffer.from(JSON.stringify({format:2,key:'f2-k',bytes:payload.length,sha256:createHash('sha256').update(payload).digest('hex')}));
  const f2Len=Buffer.alloc(4);f2Len.writeUInt32LE(f2Head.length);
  const f2Buf=Buffer.concat([f2Len,f2Head,payload]);
  const f2File=join(dir,'legacy-f2.snap');
  writeFileSync(f2File,f2Buf);
  expect(api.verifyPathfindingSnapshotFile(f2File,'f2-k')).toBe(true);
  expect(Buffer.compare(Buffer.from(api.decodePathfindingSnapshot(f2Buf,'f2-k')!),payload)).toBe(0);
  const memF2=new WebAssembly.Memory({initial:1});
  expect(restorePathfindingSnapshotFile(f2File,'f2-k',memF2)).toBe(true);
  expect(Buffer.compare(Buffer.from(new Uint8Array(memF2.buffer)),payload)).toBe(0);

  // Adversarial malformed Format 4 headers: unsorted/duplicate pages, out-of-range page, and stored payload length mismatch.
  const badSha=createHash('sha256').update(payload.subarray(2*P,4*P)).digest('hex');
  for(const bad of [
   {format:4,key:'bad-k',bytes:10*P,pages:[3,2],sha256:badSha},
   {format:4,key:'bad-k',bytes:10*P,pages:[2,2],sha256:badSha},
   {format:4,key:'bad-k',bytes:10*P,pages:[2,10],sha256:badSha},
   {format:4,key:'bad-k',bytes:10*P,pages:[2],sha256:badSha},
  ]){
   const bh=Buffer.from(JSON.stringify(bad)),bl=Buffer.alloc(4);bl.writeUInt32LE(bh.length);
   const raw=Buffer.concat([bl,bh,payload.subarray(2*P,4*P)]);
   expect(api.decodePathfindingSnapshot(raw,'bad-k')).toBeNull();
   const bf=join(dir,'bad3.snap');writeFileSync(bf,raw);
   expect(api.verifyPathfindingSnapshotFile(bf,'bad-k')).toBe(false);
   expect(restorePathfindingSnapshotFile(bf,'bad-k',new WebAssembly.Memory({initial:1}))).toBe(false);
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('a sparse snapshot whose page map or memory size changed fails every reader, and a Format 3 snapshot is a cache miss',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pathcache-map-'));
 const P=65536;
 const edit=(file:string,from:string,to:string)=>{
  const raw=readFileSync(file),text=raw.toString('latin1');
  expect(text.includes(from)).toBe(true);
  const out=Buffer.from(text.replace(from,to),'latin1');
  writeFileSync(file,out);
  return out;
 };
 const rejected=(file:string,raw:Buffer,key:string)=>{
  expect(api.verifyPathfindingSnapshotFile(file,key)).toBe(false);
  expect(api.decodePathfindingSnapshot(raw,key)).toBeNull();
  expect(restorePathfindingSnapshotFile(file,key,new WebAssembly.Memory({initial:1}))).toBe(false);
 };
 try{
  // In-memory restore: one data page, its index changed from 1 to 0.
  const small=Buffer.alloc(4*P);small.fill(9,P,2*P);
  const smallFile=join(dir,'small.snap');
  api.writePathfindingSnapshot(smallFile,'map-k',small);
  expect(api.verifyPathfindingSnapshotFile(smallFile,'map-k')).toBe(true);
  rejected(smallFile,edit(smallFile,'"pages":[1]','"pages":[0]'),'map-k');
  // Memory size changed with the same pages.
  api.writePathfindingSnapshot(smallFile,'map-k',small);
  rejected(smallFile,edit(smallFile,`"bytes":${4*P},`,`"bytes":${5*P},`),'map-k');
  // Streamed restore (stored payload above 2 MiB): the first page index changed from 1 to 0.
  const big=Buffer.alloc(40*P);big.fill(5,P,36*P);
  const bigFile=join(dir,'big.snap');
  api.writePathfindingSnapshot(bigFile,'map-k',big);
  expect(statSync(bigFile).size).toBeGreaterThan(2*1024*1024);
  expect(api.verifyPathfindingSnapshotFile(bigFile,'map-k')).toBe(true);
  rejected(bigFile,edit(bigFile,'"pages":[1,','"pages":[0,'),'map-k');
  // A Format 3 file with a correct digest of its stored pages does not restore: the loader builds and saves again.
  const stored=small.subarray(P,2*P);
  const f3Head=Buffer.from(JSON.stringify({format:3,key:'map-k',bytes:small.length,pages:[1],sha256:digest(stored)}));
  const f3Len=Buffer.alloc(4);f3Len.writeUInt32LE(f3Head.length);
  const f3Raw=Buffer.concat([f3Len,f3Head,stored]);
  const f3File=join(dir,'legacy-f3.snap');writeFileSync(f3File,f3Raw);
  rejected(f3File,f3Raw,'map-k');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
