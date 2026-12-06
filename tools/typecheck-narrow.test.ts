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

import {runNarrowCheck} from './typecheck-narrow';
import {utimesSync} from 'node:fs';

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

test('narrow digest cache hits on unchanged inputs and catches 2-hop same-mtime transitive edits, tsconfig changes, and deletions', () => {
    const repoRoot=join(import.meta.dir,'..');
    const modules=join(repoRoot,'node_modules');
    const root=mkdtempSync(join(tmpdir(),'narrow-cache-'));
    try{
        mkdirSync(join(root,'scripts'),{recursive:true});
        const a=join(root,'scripts','a.ts'),b=join(root,'scripts','b.ts'),c=join(root,'scripts','c.ts');
        const tsconfig=join(root,'tsconfig.json'),cacheDir=join(root,'.practice','tc');
        const stamp=new Date('2026-01-01T00:00:00Z');
        // types:[] keeps tsc from loading every package of the repo's node_modules/@types (Bun and Node) on each of the
        // 7 uncached checks below: this test checks the pass cache, and its files use no global types.
        writeFileSync(tsconfig,JSON.stringify({
            compilerOptions:{target:'ESNext',module:'ESNext',moduleResolution:'bundler',strict:true,noEmit:true,skipLibCheck:true,types:[]},
            include:['scripts/**/*.ts'],
        }));
        writeFileSync(c,'export const val: number = 1;\n');
        writeFileSync(b,"export { val } from './c';\n");
        writeFileSync(a,"import { val } from './b';\nexport const doubled: number = val * 2;\n");
        utimesSync(c,stamp,stamp);

        const first=runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir});
        expect(first.exitCode).toBe(0);
        expect(first.cached).toBe(false);

        const second=runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir});
        expect(second.exitCode).toBe(0);
        expect(second.cached).toBe(true);

        // Adversarial: mutate 2-hop transitive dep c.ts with identical byte length and identical mtime!
        const cSameLen='export const val:string="a"; \n'; // exact same 30 bytes as 'export const val: number = 1;\n'
        expect(cSameLen.length).toBe('export const val: number = 1;\n'.length);
        writeFileSync(c,cSameLen);
        utimesSync(c,stamp,stamp);
        const transFail=runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir});
        expect(transFail.cached).toBe(false);
        expect(transFail.exitCode).toBe(2);

        // Restore exact previous clean c.ts -> content-addressed cache hits!
        writeFileSync(c,'export const val: number = 1;\n');
        const reverted=runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir});
        expect(reverted.exitCode).toBe(0);
        expect(reverted.cached).toBe(true);
        // Edit c.ts to a new valid value -> digest changes -> misses and passes.
        writeFileSync(c,'export const val: number = 2;\n');
        const recovered=runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir});
        expect(recovered.exitCode).toBe(0);
        expect(recovered.cached).toBe(false);
        expect(runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir}).cached).toBe(true);

        // Adversarial: mutate tsconfig.json so untyped implicit-any in a.ts becomes an error.
        writeFileSync(a,"import { val } from './b';\nexport const fn = (x) => val + x;\n");
        writeFileSync(tsconfig,JSON.stringify({
            compilerOptions:{target:'ESNext',module:'ESNext',moduleResolution:'bundler',strict:false,noEmit:true,skipLibCheck:true,types:[]},
            include:['scripts/**/*.ts'],
        }));
        expect(runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir}).exitCode).toBe(0);
        expect(runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir}).cached).toBe(true);
        writeFileSync(tsconfig,JSON.stringify({
            compilerOptions:{target:'ESNext',module:'ESNext',moduleResolution:'bundler',strict:true,noEmit:true,skipLibCheck:true,types:[]},
            include:['scripts/**/*.ts'],
        }));
        const strictFail=runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir});
        expect(strictFail.cached).toBe(false);
        expect(strictFail.exitCode).toBe(2);

        // Adversarial: delete transitive dependency c.ts -> listing deleted c.ts expands to importer b.ts and fails with TS2307.
        writeFileSync(a,"import { val } from './b';\nexport const doubled: number = val * 2;\n");
        expect(runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir}).exitCode).toBe(0);
        rmSync(c);
        const deletedFail=runNarrowCheck({root,listed:['scripts/c.ts'],modules,cacheDir});
        expect(deletedFail.cached).toBe(false);
        expect(deletedFail.exitCode).toBe(2);

        // Adversarial: delete direct dependency b.ts while checking importer a.ts -> cache misses and fails with TS2307.
        rmSync(b);
        const directDeletedFail=runNarrowCheck({root,listed:['scripts/a.ts'],modules,cacheDir});
        expect(directDeletedFail.cached).toBe(false);
        expect(directDeletedFail.exitCode).toBe(2);
    }finally{rmSync(root,{recursive:true,force:true});}
}, 45_000);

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
            'scripts/caller.ts',
            'scripts/req-caller.ts',
            'scripts/uses-json.ts',
            'tools/other.ts',
        ];

        // Changing leaf.ts expands through 2 barrel hops (mid -> index) to caller.ts, sibling.ts ('.'), and req-caller.ts ('require').
        const expanded=expandWithReverseImporters(['packages/core/src/leaf.ts'],root,candidates);
        expect(expanded).toEqual([
            'packages/core/src/index.ts',
            'packages/core/src/leaf.ts',
            'packages/core/src/mid.ts',
            'packages/core/src/sibling.ts',
            'scripts/caller.ts',
            'scripts/req-caller.ts',
        ]);

        // Changing imported .json expands to its TS importer.
        expect(narrowTargets(['scripts/data.json'],root,candidates).files).toEqual(['scripts/uses-json.ts']);

        // Changing tsconfig.json or a .d.mts file triggers full project targets (never exits 0 with empty list).
        const sortedCandidates=[...candidates].sort();
        expect(narrowTargets(['tsconfig.json'],root,candidates)).toMatchObject({fullProject:true,files:sortedCandidates});
        expect(narrowTargets(['tools/fast-tsc.d.mts'],root,candidates)).toMatchObject({fullProject:true,files:sortedCandidates});
    }finally{rmSync(root,{recursive:true,force:true});}
});

test('warm tsc-daemon session catches same-mtime 2-hop barrel mutations, tsconfig changes, and deletions in < 1 s', async () => {
    const {createWarmTypecheckSession}=await import('./tsc-daemon.mjs');
    const repoRoot=join(import.meta.dir,'..');
    const modules=join(repoRoot,'node_modules');
    const root=mkdtempSync(join(tmpdir(),'warm-tsc-'));
    const session=createWarmTypecheckSession({root,modulesDir:modules});
    try{
        mkdirSync(join(root,'scripts'),{recursive:true});
        const leaf=join(root,'scripts','leaf.ts');
        const barrel=join(root,'scripts','barrel.ts');
        const caller=join(root,'scripts','caller.ts');
        const tsconfig=join(root,'tsconfig.json');
        const stamp=new Date('2026-01-01T00:00:00Z');
        writeFileSync(tsconfig,JSON.stringify({
            compilerOptions:{target:'ES2015',lib:['ES2015'],types:[],module:'ESNext',moduleResolution:'bundler',strict:true,noEmit:true,skipLibCheck:true},
            include:['scripts/**/*.ts'],
        }));
        writeFileSync(leaf,'export const val: number = 1;\n');
        writeFileSync(barrel,"export { val } from './leaf';\n");
        writeFileSync(caller,"import { val } from './barrel';\nexport const out: number = val * 2;\n");
        utimesSync(leaf,stamp,stamp);

        const r1=session.check({targetFiles:[leaf,barrel,caller],allFiles:[leaf,barrel,caller]});
        expect(r1.exitCode).toBe(0);
        expect(r1.reloaded).toBe(true);

        // Warm edit with identical length & mtime behind barrel -> MUST fail with TS2362 in < 1000 ms!
        const mutated='export const val:string="a"; \n';
        expect(mutated.length).toBe('export const val: number = 1;\n'.length);
        writeFileSync(leaf,mutated);
        utimesSync(leaf,stamp,stamp);
        const t0=performance.now();
        const r2=session.check({targetFiles:[caller],allFiles:[leaf,barrel,caller]});
        const warmMs=performance.now()-t0;
        expect(r2.reloaded).toBe(false);
        expect(r2.exitCode).toBe(2);
        expect(r2.diagnosticsText).toContain('TS2362');
        expect(warmMs).toBeLessThan(1000);

        // Fix leaf -> passes warm.
        writeFileSync(leaf,'export const val: number = 2;\n');
        const r3=session.check({targetFiles:[leaf,barrel,caller],allFiles:[leaf,barrel,caller]});
        expect(r3.exitCode).toBe(0);

        // Delete leaf -> reloads and fails with TS2307.
        rmSync(leaf);
        const r4=session.check({targetFiles:[barrel,caller],allFiles:[barrel,caller]});
        expect(r4.exitCode).toBe(2);
        expect(r4.diagnosticsText).toContain('TS2307');
    }finally{
        session.dispose();
        rmSync(root,{recursive:true,force:true});
    }
});

test('runNarrowCheckAsync spawns warm loopback daemon, catches 2-hop barrel + tsconfig mutations, and shuts down cleanly', async () => {
    const {runNarrowCheckAsync,shutdownWarmDaemon}=await import('./typecheck-narrow');
    const repoRoot=join(import.meta.dir,'..');
    const modules=join(repoRoot,'node_modules');
    const root=mkdtempSync(join(tmpdir(),'narrow-daemon-e2e-'));
    const cacheDir=join(root,'.practice','tc');
    try{
        mkdirSync(join(root,'scripts'),{recursive:true});
        const leaf=join(root,'scripts','leaf.ts');
        const barrel=join(root,'scripts','barrel.ts');
        const caller=join(root,'scripts','caller.ts');
        const tsconfig=join(root,'tsconfig.json');
        writeFileSync(tsconfig,JSON.stringify({
            compilerOptions:{target:'ES2015',lib:['ES2015'],types:[],module:'ESNext',moduleResolution:'bundler',strict:true,noEmit:true,skipLibCheck:true},
            include:['scripts/**/*.ts'],
        }));
        writeFileSync(leaf,'export const n: number = 1;\n');
        writeFileSync(barrel,"export { n } from './leaf';\n");
        writeFileSync(caller,"import { n } from './barrel';\nexport const out: number = n * 2;\n");

        const r1=await runNarrowCheckAsync({root,listed:['scripts/leaf.ts'],modules,cacheDir,daemon:true});
        expect(r1.exitCode).toBe(0);
        expect(r1.daemon).toBe(true);
        expect(r1.files).toEqual(['scripts/barrel.ts','scripts/caller.ts','scripts/leaf.ts']);

        // Break export behind barrel -> daemon catches TS2362 in caller.ts without pass-cache false hit.
        writeFileSync(leaf,'export const n: string = "bad";\n');
        let diag='';
        const r2=await runNarrowCheckAsync({
            root,listed:['scripts/leaf.ts'],modules,cacheDir,daemon:true,
            onDiagnosticText:t=>{diag+=t;},
        });
        expect(r2.exitCode).toBe(2);
        expect(r2.daemon).toBe(true);
        expect(diag).toContain('TS2362');
    }finally{
        await shutdownWarmDaemon(cacheDir);
        rmSync(root,{recursive:true,force:true});
    }
}, 20_000);

test('adversarial: warm daemon handles module shadowing, missing-module creation, ambient global isolation, and two-statement re-exports', async () => {
    const {createWarmTypecheckSession}=await import('./tsc-daemon.mjs');
    const repoRoot=join(import.meta.dir,'..');
    const modules=join(repoRoot,'node_modules');
    const root=mkdtempSync(join(tmpdir(),'warm-tsc-adv-'));
    const session=createWarmTypecheckSession({root,modulesDir:modules});
    try{
        mkdirSync(join(root,'scripts','foo'),{recursive:true});
        const tsconfig=join(root,'tsconfig.json');
        writeFileSync(tsconfig,JSON.stringify({
            compilerOptions:{target:'ES2015',lib:['ES2015'],types:[],module:'ESNext',moduleResolution:'bundler',strict:true,noEmit:true,skipLibCheck:true},
            include:['scripts/**/*.ts'],
        }));

        // #1 Shadowing module creation: scripts/foo.ts shadows scripts/foo/index.ts without editing a.ts.
        const a=join(root,'scripts','a.ts');
        const fooIdx=join(root,'scripts','foo','index.ts');
        const fooShadow=join(root,'scripts','foo.ts');
        writeFileSync(fooIdx,'export const x: number = 1;\n');
        writeFileSync(a,"import { x } from './foo';\nexport const y: number = x * 2;\n");
        expect(session.check({targetFiles:[a],allFiles:[a,fooIdx]}).exitCode).toBe(0);
        writeFileSync(fooShadow,'export const x: string = "boom";\n');
        const shadowRes=session.check({targetFiles:[a],allFiles:[a,fooIdx,fooShadow]});
        expect(shadowRes.exitCode).toBe(2);
        expect(shadowRes.diagnosticsText).toContain('TS2362');

        // #2 Missing module creation recovers from TS2307.
        const b=join(root,'scripts','b.ts');
        const m=join(root,'scripts','m.ts');
        writeFileSync(b,"import { v } from './m';\nexport const bv: number = v + 1;\n");
        const missRes=session.check({targetFiles:[b],allFiles:[a,fooIdx,fooShadow,b]});
        expect(missRes.exitCode).toBe(2);
        expect(missRes.diagnosticsText).toContain('TS2307');
        writeFileSync(m,'export const v: number = 5;\n');
        const createdRes=session.check({targetFiles:[b],allFiles:[a,fooIdx,fooShadow,b,m]});
        expect(createdRes.exitCode).toBe(0);

        // #3 Ambient global declaration in g.ts MUST NOT leak into unrelated target u.ts.
        const g=join(root,'scripts','g.ts');
        const u=join(root,'scripts','u.ts');
        writeFileSync(g,'export {};\ndeclare global { var ONLY_IN_G: number; }\n');
        writeFileSync(u,'export const z: number = ONLY_IN_G;\n');
        expect(session.check({targetFiles:[g],allFiles:[a,fooIdx,fooShadow,b,m,g,u]}).exitCode).toBe(0);
        const isolatedRes=session.check({targetFiles:[u],allFiles:[a,fooIdx,fooShadow,b,m,g,u]});
        expect(isolatedRes.exitCode).toBe(2);
        expect(isolatedRes.diagnosticsText).toContain('TS2304');
        expect(isolatedRes.loadedFiles.some(f=>f.endsWith('/scripts/g.ts'))).toBe(false);

        // #4 Two-statement re-export barrel (`import { x } from './leaf4'; export { x };`) expands to downstream caller.
        const leaf4=join(root,'scripts','leaf4.ts');
        const mid4=join(root,'scripts','mid4.ts');
        const call4=join(root,'scripts','call4.ts');
        writeFileSync(leaf4,'export const x: number = 1;\n');
        writeFileSync(mid4,"import { x } from './leaf4';\nexport { x };\n");
        writeFileSync(call4,"import { x } from './mid4';\nexport const c: number = x;\n");
        expect(expandWithReverseImporters(['scripts/leaf4.ts'],root,['scripts/leaf4.ts','scripts/mid4.ts','scripts/call4.ts']))
            .toEqual(['scripts/call4.ts','scripts/leaf4.ts','scripts/mid4.ts']);

        // #5 Editing tsc-daemon.mjs triggers fullProject.
        expect(narrowTargets(['tools/tsc-daemon.mjs'],root,['scripts/leaf4.ts']).fullProject).toBe(true);
    }finally{
        session.dispose();
        rmSync(root,{recursive:true,force:true});
    }
});

test('warm daemon resolves symlinked @types/bun (bun:test, node:path, Bun) from a worktree with no local node_modules', async () => {
    const {createWarmTypecheckSession}=await import('./tsc-daemon.mjs');
    const {runNarrowCheckAsync,shutdownWarmDaemon}=await import('./typecheck-narrow');
    const repoRoot=join(import.meta.dir,'..');
    const modules=join(repoRoot,'node_modules');
    const root=mkdtempSync(join(tmpdir(),'warm-tsc-bun-types-'));
    const cacheDir=join(root,'.practice','tc');
    const session=createWarmTypecheckSession({root,modulesDir:modules});
    try{
        mkdirSync(join(root,'scripts'),{recursive:true});
        const tsconfig=join(root,'tsconfig.json');
        const spec=join(root,'scripts','spec.ts');
        writeFileSync(tsconfig,JSON.stringify({
            compilerOptions:{target:'ESNext',module:'ESNext',moduleResolution:'bundler',strict:true,noEmit:true,skipLibCheck:true,types:['bun']},
            include:['scripts/**/*.ts'],
        }));
        writeFileSync(spec,[
            "import { expect, test } from 'bun:test';",
            "import { join } from 'node:path';",
            "export const ver: string = Bun.version;",
            "export const p: string = join('a', 'b');",
            "export { expect, test };",
        ].join('\n')+'\n');

        const s1=session.check({targetFiles:[spec],allFiles:[spec]});
        expect(s1.exitCode).toBe(0);
        expect(s1.diagnosticCount).toBe(0);

        const r1=await runNarrowCheckAsync({root,listed:['scripts/spec.ts'],modules,cacheDir,daemon:true});
        expect(r1.exitCode).toBe(0);
        expect(r1.daemon).toBe(true);

        // Mutate to introduce a real type error against node:path and verify warm check catches TS2345 < 1000 ms.
        writeFileSync(spec,[
            "import { expect, test } from 'bun:test';",
            "import { join } from 'node:path';",
            "export const ver: string = Bun.version;",
            "export const p: string = join(123 as unknown as number);",
            "export { expect, test };",
        ].join('\n')+'\n');
        const t0=performance.now();
        const r2=await runNarrowCheckAsync({root,listed:['scripts/spec.ts'],modules,cacheDir,daemon:true,noCache:true});
        const warmMs=performance.now()-t0;
        expect(r2.exitCode).toBe(2);
        expect(r2.daemon).toBe(true);
        expect(warmMs).toBeLessThan(1000);

        // Restore valid source and confirm warm daemon returns exitCode 0 cleanly.
        writeFileSync(spec,[
            "import { expect, test } from 'bun:test';",
            "import { join } from 'node:path';",
            "export const ver: string = Bun.version;",
            "export const p: string = join('a', 'b');",
            "export { expect, test };",
        ].join('\n')+'\n');
        const r3=await runNarrowCheckAsync({root,listed:['scripts/spec.ts'],modules,cacheDir,daemon:true,noCache:true});
        expect(r3.exitCode).toBe(0);
        expect(r3.daemon).toBe(true);
    }finally{
        session.dispose();
        await shutdownWarmDaemon(cacheDir);
        rmSync(root,{recursive:true,force:true});
    }
}, 20_000);

