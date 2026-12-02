import {expect,test} from 'bun:test';
import {compilerModules,expandWithReverseImporters,narrowConfig,narrowTargets,reverseImporters,tsFiles} from './typecheck-narrow';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

test('explicit-file workspace uses its installed compiler without Git metadata', () => {
    const root=mkdtempSync(join(tmpdir(),'narrow-no-git-'));
    try{
        const modules=join(root,'node_modules');
        mkdirSync(join(modules,'typescript','lib'),{recursive:true});
        writeFileSync(join(modules,'typescript','lib','tsc.js'),'');
        expect(compilerModules(root,()=>{throw Error('workspace has no .git');})).toBe(modules);
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('worktree without a compiler uses the main checkout compiler', () => {
    const root=mkdtempSync(join(tmpdir(),'narrow-main-'));
    try{
        const main=join(root,'main'),modules=join(main,'node_modules');
        mkdirSync(join(modules,'typescript','lib'),{recursive:true});
        writeFileSync(join(modules,'typescript','lib','tsc.js'),'');
        expect(compilerModules(join(root,'worktree'),()=>main)).toBe(modules);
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

    const inc=narrowConfig('F:/repo',['scripts/b.ts'],'F:/main/node_modules/@types','F:/repo/.practice/typecheck-narrow/tsconfig.tsbuildinfo');
    expect(inc.compilerOptions).toEqual({
        typeRoots:['F:/main/node_modules/@types'],
        incremental:true,
        tsBuildInfoFile:'F:/repo/.practice/typecheck-narrow/tsconfig.tsbuildinfo',
    });
});

test('reverseImporters discovers 1-hop callers across relative imports, index barrels, and dynamic imports', () => {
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
        expect(reverseImporters(['packages/core/src/base.ts'],root,candidates)).toEqual([
            'packages/core/src/index.ts',
            'packages/workers/src/caller.ts',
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
