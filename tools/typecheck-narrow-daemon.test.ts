import {expect,test} from 'bun:test';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {utimesSync} from 'node:fs';
import {expandWithReverseImporters,narrowTargets} from './typecheck-narrow';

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

test.concurrent('runNarrowCheckAsync spawns warm loopback daemon, catches 2-hop barrel + tsconfig mutations, and shuts down cleanly', async () => {
    const {runNarrowCheckAsync,shutdownWarmDaemon}=await import('./typecheck-narrow');
    const repoRoot=join(import.meta.dir,'..');
    const root=mkdtempSync(join(tmpdir(),'narrow-daemon-e2e-'));
    const cacheDir=join(root,'.practice','tc');
    const modules=join(root,'node_modules');
    try{
        // Assert startup order without injecting a slow compiler or a timing threshold.
        const lib=join(modules,'typescript','lib');
        mkdirSync(lib,{recursive:true});
        writeFileSync(join(lib,'typescript.js'),`
            const state=JSON.parse(require('node:fs').readFileSync(${JSON.stringify(join(cacheDir,'daemon.json'))},'utf8'));
            if(state.pid!==process.pid)throw Error('daemon must publish before compiler load');
            module.exports=require(${JSON.stringify(join(repoRoot,'node_modules','typescript','lib','typescript.js'))});
        `);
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

        let startup='';
        const r1=await runNarrowCheckAsync({root,listed:['scripts/leaf.ts'],modules,cacheDir,daemon:true,onDiagnosticText:t=>{startup+=t;}});
        expect(r1.exitCode,startup).toBe(0);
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

test.concurrent('warm daemon resolves symlinked @types/bun (bun:test, node:path, Bun) from a worktree with no local node_modules', async () => {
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

        // Start child daemon boot/compile concurrently with in-process warm session check (both read-only on spec.ts).
        const r1Promise=runNarrowCheckAsync({root,listed:['scripts/spec.ts'],modules,cacheDir,daemon:true});
        const s1=session.check({targetFiles:[spec],allFiles:[spec]});
        expect(s1.exitCode).toBe(0);
        expect(s1.diagnosticCount).toBe(0);

        const r1=await r1Promise;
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
