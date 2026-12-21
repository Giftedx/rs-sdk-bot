import {test,expect} from 'bun:test';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {existsSync,lstatSync,unlinkSync} from 'node:fs';
import {dangerContent,materializeSwarmRuntime,privateAuthorityPath} from '../src/swarm-recovery-chain';
import {prepareCoinProofRoot,removeCoinProofRoot} from '../src/coin-courier-proof';
import {capabilityRevision,releaseFiles,workerLaunchers,type ReleaseMemo} from '../../core/src/worker-release';
import {loadDanger} from '../../core/src/randomevents';
// The copy of this test holds the danger content alone (dangerContent: the npc pack and the npc configs), not the
// whole content tree of over 10,000 files, which made the copy and its removal most of the test's time. The copy is
// made by the code of the recovery proof, and the test proves that the list is enough: the copied runtime must load
// as many danger entries as this checkout does. The whole tree is copied by the recovery proof itself
// (proveSwarmRecoveryContinuation), which is its own practice check.
test('the actual copied worker runtime loads its immutable danger content before any connection',async()=>{
 const source=resolve(import.meta.dir,'../../..'),entry='scripts/session-check.ts';
 const srcMemo:ReleaseMemo=new Map();
 // Copy the real worker release and proof sources. Full rehearsals still copy every worker.
 const root=prepareCoinProofRoot(source,tmpdir(),releaseFiles([entry,...workerLaunchers],source,srcMemo)),links:string[]=[];
 let child:ReturnType<typeof Bun.spawn>|undefined;
 try{
  links.push(...materializeSwarmRuntime(source,root,dangerContent));
  expect(existsSync(join(root,entry))).toBe(true);
  expect(existsSync(join(root,'packages/practice/test/swarm-recovery-chain.test.ts'))).toBe(false);
  // Launch the isolated child probe in parallel while verifying capabilityRevision parity and loading parent danger.
  const spawned=Bun.spawn([process.execPath,'-e','import {loadDanger} from "./packages/core/src/randomevents";const lite=await import("./vendor/rs-sdk/server/webclient/src/lite/session.ts");console.log(JSON.stringify({danger:loadDanger().size,lite:typeof lite.startSession}));'],{cwd:root,stdout:'pipe',stderr:'pipe',windowsHide:true});
  child=spawned;
  const childOut=Promise.all([new Response(spawned.stdout).text(),new Response(spawned.stderr).text(),spawned.exited]);
  const expectedRev=capabilityRevision([entry],source,srcMemo);
  expect(capabilityRevision([entry],root)).toBe(expectedRev);
  const expectedDanger=loadDanger().size;
  const [stdout,stderr,exitCode]=await childOut;
  expect(exitCode,stderr).toBe(0);const result=JSON.parse(stdout.trim());expect(result.danger).toBe(expectedDanger);expect(result.lite).toBe('function');expect(expectedDanger).toBeGreaterThan(0);
 }finally{
  if(child&&child.exitCode===null){try{child.kill();await child.exited;}catch{}}
  for(const p of links)if(existsSync(p)&&lstatSync(p).isSymbolicLink())unlinkSync(p);
  expect(removeCoinProofRoot(root)).toBe(true);
 }
},90_000);
// A push writes objects/tmp_objdir-incoming-XXXXXX/NN/<38 hex> under the remote: 77 characters past a 185 character
// case folder passes the Windows limit of 260. The authority must sit under the short private root.
test('the private Git authority is under the private root, not under the delivery case folder',()=>{
 const root=join(tmpdir(),'coin-proof-x'),directory=join('F:\\dev\\.practice\\deliveries\\d-1\\cases','bounded-swarm-new-mission');
 const remote=privateAuthorityPath(root),under=(parent:string)=>{const rel=relative(parent,remote);return rel.length>0&&!rel.startsWith('..')&&!isAbsolute(rel);};
 expect(under(root)).toBe(true);expect(under(directory)).toBe(false);
 expect(remote.length+'/objects/tmp_objdir-incoming-XXXXXX/NN/'.length+38).toBeLessThan(root.length+120);
});
