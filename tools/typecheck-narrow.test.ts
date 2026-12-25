import {expect,test} from 'bun:test';
import {existsSync,mkdtempSync,mkdirSync,rmSync,utimesSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {collisionStub} from './fast-tsc.mjs';
import {compilerModules,expandWithReverseImporters,narrowConfig,narrowTargets,runNarrowCheck,takeTurn,tsFiles} from './typecheck-narrow';

test('a deleted file reaches mixed barrel and direct consumers but not consumers of unrelated imports',()=>{
    const root=mkdtempSync(join(tmpdir(),'narrow-edges-'));
    try{
        writeFileSync(join(root,'bridge.ts'),"import { y } from './other'; export { x } from './gone.js';");
        writeFileSync(join(root,'other.ts'),"export { z } from './initial';");
        writeFileSync(join(root,'view.ts'),"import { x } from './bridge';");
        writeFileSync(join(root,'direct.ts'),"import { x } from './gone';");
        writeFileSync(join(root,'indirect.ts'),"import './direct';");
        const files=['bridge.ts','other.ts','view.ts','direct.ts','indirect.ts'];
        expect(expandWithReverseImporters(['gone.ts'],root,files)).toEqual(['bridge.ts','direct.ts','gone.ts','view.ts']);
        expect(expandWithReverseImporters(['initial.ts'],root,files)).toEqual(['bridge.ts','initial.ts','other.ts']);
    }finally{rmSync(root,{recursive:true,force:true});}
});

const modules=join(import.meta.dir,'..','node_modules');
// Numbers and functions only: no DOM and host libraries, so a run of the compiler is short.
const OPTIONS={target:'ESNext',lib:['ES5'],module:'ESNext',moduleResolution:'bundler',strict:true,noEmit:true,skipLibCheck:true,types:[] as string[]};
const project=(prefix:string,files:Record<string,string>,options:object=OPTIONS)=>{
    const root=mkdtempSync(join(tmpdir(),prefix));
    const put=(rel:string,text:string)=>{mkdirSync(join(root,rel,'..'),{recursive:true});writeFileSync(join(root,rel),text);};
    put('tsconfig.json',JSON.stringify({compilerOptions:options,include:['scripts/**/*.ts']}));
    for(const [rel,text] of Object.entries(files))put(rel,text);
    const check=async(listed:string[],noCache=false)=>{
        let text='';
        const run=await runNarrowCheck({root,listed,modules,noCache,onDiagnosticText:t=>{text+=t;}});
        return {...run,text};
    };
    return {root,put,check,done:()=>rmSync(root,{recursive:true,force:true})};
};

test('a wrong type fails in the changed file and in its importer, and the stand-in for the collision data goes each time',async()=>{
    const p=project('narrow-native-',{
        // The JSON has a wrong shape, so only the stand-in can give the type.
        'vendor/rs-sdk/sdk/collision-data.json':'{"wrong":true}',
        'vendor/rs-sdk/sdk/pathfinding.ts':"import data from './collision-data.json';\nexport const zone:[number,number,number]=data.zones[0]!;\n",
        'scripts/leaf.ts':'export const n:number=1;\n',
        'scripts/user.ts':"import {n} from './leaf';\nimport {zone} from '../vendor/rs-sdk/sdk/pathfinding';\nexport const out:number=n*2+zone[0];\n",
    });
    try{
        const clean=await p.check(['scripts/leaf.ts']);
        expect(clean,clean.text).toMatchObject({exitCode:0,cached:false,files:['scripts/leaf.ts','scripts/user.ts'],text:''});
        expect(existsSync(collisionStub(p.root))).toBe(false);
        p.put('scripts/leaf.ts','export const n:number="bad";\n');
        const own=await p.check(['scripts/leaf.ts']);
        expect(own.exitCode).toBe(2);
        expect(own.text).toMatch(/^scripts\/leaf\.ts\(1,14\): error TS2322:/);
        p.put('scripts/leaf.ts','export const n:string="bad";\n');
        const importer=await p.check(['scripts/leaf.ts']);
        expect(importer.exitCode).toBe(2);
        expect(importer.text).toMatch(/^scripts\/user\.ts\(3,25\): error TS2362:/);
        expect(existsSync(collisionStub(p.root))).toBe(false);
    }finally{p.done();}
},20_000);

test('a project with no install of its own gets the Bun and Node types of the given modules',async()=>{
    const p=project('narrow-types-',{'scripts/spec.ts':"import {expect,test} from 'bun:test';\nimport {join} from 'node:path';\nexport const version:string=Bun.version,path:string=join('a',7);\nexport {expect,test};\n"},
        {...OPTIONS,lib:undefined,types:['bun']});
    try{
        const run=await p.check(['scripts/spec.ts']);
        expect(run.text.trim().split('\n')).toEqual([expect.stringMatching(/^scripts\/spec\.ts\(3,\d+\): error TS2345:/)]);
    }finally{p.done();}
},20_000);

test('beside a live fleet one check runs at a time, and only when it leaves the memory of the live run free',async()=>{
    const root=mkdtempSync(join(tmpdir(),'narrow-turn-'));
    try{
        mkdirSync(join(root,'.git'));
        mkdirSync(join(root,'.practice'));
        // No swarm on the machine: nothing to wait for.
        expect(typeof await takeTurn(root,1.5,{swarm:false,free:()=>0,waitMs:0})).toBe('function');
        expect(await takeTurn(root,1.5,{swarm:true,free:()=>5.9,waitMs:0})).toBe('5.9 GiB is free, and beside the live fleet the check needs 6 GiB');
        const end=await takeTurn(root,1.5,{swarm:true,free:()=>6,waitMs:0});
        if(typeof end==='string')throw Error(end);
        const lock=join(root,'.practice','typecheck-narrow.lock');
        expect(existsSync(lock)).toBe(true);
        // The lock of a different process that runs.
        writeFileSync(lock,String(process.ppid));
        expect(await takeTurn(root,1.5,{swarm:true,free:()=>16,waitMs:0})).toBe('a different check runs');
        writeFileSync(lock,String(process.pid));
        end();
        expect(existsSync(lock)).toBe(false);
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('explicit-file workspace uses its installed compiler without Git metadata', async () => {
    const root=mkdtempSync(join(tmpdir(),'narrow-no-git-'));
    try{
        const modules=join(root,'node_modules');
        mkdirSync(join(modules,'typescript-native'),{recursive:true});
        writeFileSync(join(modules,'typescript-native','package.json'),'{}');
        expect(await compilerModules(root,()=>{throw Error('workspace has no .git');})).toBe(modules);
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('worktree without a compiler uses the main checkout compiler', async () => {
    const root=mkdtempSync(join(tmpdir(),'narrow-main-'));
    try{
        const main=join(root,'main'),modules=join(main,'node_modules');
        mkdirSync(join(modules,'typescript-native'),{recursive:true});
        writeFileSync(join(modules,'typescript-native','package.json'),'{}');
        expect(await compilerModules(join(root,'worktree'),async()=>main)).toBe(modules);
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('tsFiles keeps TypeScript paths one time each and leaves out the SDK submodule', () => {
    expect(tsFiles(['scripts/b.ts','AGENTS.md','','packages\\core\\src\\a.ts','scripts/b.ts','vendor/rs-sdk/sdk/x.ts','swarm.json']))
        .toEqual(['packages/core/src/a.ts','scripts/b.ts']);
});

test('narrowConfig checks only the named files and takes the options of the root project', () => {
    const c=narrowConfig('F:/repo',['scripts/b.ts'],'F:/main/node_modules/@types');
    expect(c.extends).toBe('F:/repo/tsconfig.json');
    expect(c.include).toEqual([]);
    expect(c.files).toHaveLength(1);
    expect(c.files[0]!.endsWith('/repo/scripts/b.ts')).toBe(true);
    expect(c.compilerOptions).toEqual({typeRoots:['F:/main/node_modules/@types']});
});

test('expandWithReverseImporters finds the callers across relative imports, index barrels, and dynamic imports', () => {
    const root=mkdtempSync(join(tmpdir(),'narrow-rev-'));
    try{
        const put=(rel:string,content:string)=>{
            const abs=join(root,rel);
            mkdirSync(join(abs,'..'),{recursive:true});
            writeFileSync(abs,content);
        };
        put('packages/core/src/base.ts','export const x=1;');
        put('packages/core/src/index.ts',"export {x} from './base';\n");
        put('packages/workers/src/caller.ts',"import { x } from '../../core/src/base';\nexport const y=x;\n");
        put('scripts/barrel-caller.ts',"import { x } from '../packages/core/src';\nexport const z=x;\n");
        put('tools/dyn.ts',"export async function load(){ return import('../packages/core/src/base'); }\n");
        put('tools/unrelated.ts',"import { a } from './other';\nexport const u=a;\n");
        put('tools/other.ts','export const a=1;\n');

        const candidates=['packages/core/src/base.ts','packages/core/src/index.ts','packages/workers/src/caller.ts','scripts/barrel-caller.ts','tools/dyn.ts','tools/unrelated.ts','tools/other.ts'];
        expect(expandWithReverseImporters(['packages/core/src/base.ts'],root,candidates)).toEqual([
            'packages/core/src/base.ts',
            'packages/core/src/index.ts',
            'packages/workers/src/caller.ts',
            'scripts/barrel-caller.ts',
            'tools/dyn.ts',
        ]);
        expect(expandWithReverseImporters(['packages/core/src/index.ts'],root,candidates)).toEqual([
            'packages/core/src/index.ts',
            'scripts/barrel-caller.ts',
        ]);
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('a deleted module puts its remaining importers in the check, and the deleted path itself is not checked', () => {
    const root=mkdtempSync(join(tmpdir(),'narrow-deleted-'));
    try{
        mkdirSync(join(root,'scripts'),{recursive:true});
        writeFileSync(join(root,'scripts','a.ts'),"import { b } from './b';\nexport const a=b;\n");
        writeFileSync(join(root,'scripts','c.ts'),'export const c=1;\n');
        const t=narrowTargets(['scripts/b.ts','scripts/c.ts','AGENTS.md'],root,['scripts/a.ts','scripts/c.ts']);
        expect(t).toEqual({changed:['scripts/c.ts'],deleted:['scripts/b.ts'],files:['scripts/a.ts','scripts/c.ts']});
        expect(narrowTargets(['scripts/gone.ts'],root,['scripts/a.ts','scripts/c.ts'])).toEqual({changed:[],deleted:['scripts/gone.ts'],files:[]});
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('a kept pass is used only for the same content: a 2-hop edit with the same time, the config, a new file and a deleted file each start the compiler',async()=>{
    const p=project('narrow-cache-',{
        'scripts/c.ts':'export const val: number = 1;\n',
        'scripts/b/index.ts':"export { val } from '../c';\n",
        'scripts/a.ts':"import { val } from './b';\nexport const doubled: number = val * 2;\n",
    });
    const c=join(p.root,'scripts','c.ts'),stamp=new Date('2026-01-01T00:00:00Z');
    const check=async(file='scripts/a.ts')=>{const {exitCode,cached}=await p.check([file]);return {exitCode,cached};};
    const pass={exitCode:0,cached:false},kept={exitCode:0,cached:true},fail={exitCode:2,cached:false};
    try{
        utimesSync(c,stamp,stamp);
        expect(await check()).toEqual(pass);
        expect(await check()).toEqual(kept);

        // The same length and the same file time.
        const same='export const val:string="a"; \n';
        expect(same.length).toBe('export const val: number = 1;\n'.length);
        writeFileSync(c,same);
        utimesSync(c,stamp,stamp);
        expect(await check()).toEqual(fail);
        writeFileSync(c,'export const val: number = 1;\n');
        expect(await check()).toEqual(kept);

        // A new file takes the place of the folder that the import named.
        p.put('scripts/b.ts','export const val: string = "a";\n');
        expect(await check()).toEqual(fail);
        rmSync(join(p.root,'scripts','b.ts'));
        expect(await check()).toEqual(kept);

        p.put('tsconfig.json',JSON.stringify({compilerOptions:{...OPTIONS,noUnusedParameters:true}}));
        expect(await check()).toEqual(pass);

        // The deleted file is no target, but its importers are.
        rmSync(c);
        expect(await check('scripts/c.ts')).toEqual(fail);
    }finally{p.done();}
},30_000);

test('BUG-C1 & BUG-C2: transitive re-export barrels, require(), ".", tsconfig, .d.mts, and json imports are expanded soundly', () => {
    const root=mkdtempSync(join(tmpdir(),'narrow-sound-'));
    try{
        const put=(rel:string,content:string)=>{
            const abs=join(root,rel);
            mkdirSync(join(abs,'..'),{recursive:true});
            writeFileSync(abs,content);
        };
        put('packages/core/src/leaf.ts','export const n: number = 1;\n');
        put('packages/core/src/mid.ts',"export { n } from './leaf';\n");
        put('packages/core/src/index.ts',"export * from './mid';\n");
        put('packages/core/src/sibling.ts',"import { n } from '.';\nexport const s = n;\n");
        put('packages/core/src/two.ts',"import { n } from './leaf';\nexport { n };\n");
        put('scripts/two-caller.ts',"import { n } from '../packages/core/src/two';\nexport const t = n;\n");
        put('scripts/caller.ts',"import { n } from '../packages/core/src';\nexport const c = n;\n");
        put('scripts/req-caller.ts',"const m = require('../packages/core/src/leaf');\nexport const r = m;\n");
        put('scripts/data.json','{"x":1}\n');
        put('scripts/uses-json.ts',"import data from './data.json';\nexport const d = data.x;\n");
        put('tools/other.ts','export const o = 1;\n');

        const candidates=[
            'packages/core/src/leaf.ts',
            'packages/core/src/mid.ts',
            'packages/core/src/index.ts',
            'packages/core/src/sibling.ts',
            'packages/core/src/two.ts',
            'scripts/caller.ts',
            'scripts/req-caller.ts',
            'scripts/two-caller.ts',
            'scripts/uses-json.ts',
            'tools/other.ts',
        ];

        // Changing leaf.ts expands through 2 barrel hops (mid -> index) to caller.ts, sibling.ts ('.'), and req-caller.ts ('require'),
        // and through the barrel that imports and exports in two statements (two.ts) to two-caller.ts.
        const expanded=expandWithReverseImporters(['packages/core/src/leaf.ts'],root,candidates);
        expect(expanded).toEqual([
            'packages/core/src/index.ts',
            'packages/core/src/leaf.ts',
            'packages/core/src/mid.ts',
            'packages/core/src/sibling.ts',
            'packages/core/src/two.ts',
            'scripts/caller.ts',
            'scripts/req-caller.ts',
            'scripts/two-caller.ts',
        ]);

        // Changing imported .json expands to its TS importer.
        expect(narrowTargets(['scripts/data.json'],root,candidates).files).toEqual(['scripts/uses-json.ts']);

        // Changing tsconfig.json or a .d.mts file triggers full project targets (never exits 0 with empty list).
        const sortedCandidates=[...candidates].sort();
        expect(narrowTargets(['tsconfig.json'],root,candidates)).toMatchObject({fullProject:true,files:sortedCandidates});
        expect(narrowTargets(['tools/fast-tsc.d.mts'],root,candidates)).toMatchObject({fullProject:true,files:sortedCandidates});
    }finally{rmSync(root,{recursive:true,force:true});}
});

