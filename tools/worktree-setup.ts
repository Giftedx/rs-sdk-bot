// Makes a new git worktree of this repository ready for tests, the type check and the local gate, as the CI setup
// steps do (.github/workflows/ci.yml): the SDK submodule at its pinned commit and the installs. It also carries the
// owner's hook switch (disableAllHooks) of the main checkout's local settings into the worktree.
// Usage: bun tools/worktree-setup.ts [--bench] [--reset-vendor] [--check]
//   --bench         also install the engine packages, which a practice bench needs, and copy the route caches of the
//                   main checkout that this worktree does not hold
//   --reset-vendor  discard the edits of the files in vendor/rs-sdk. Without the flag an edit that the pinned commit
//                   does not hold stops the script, which names the file and changes nothing there.
//   --check         print what each step would do and change nothing
// Each step is skipped when its result is there already, so the script is safe to run again. After a merge that moves
// the pin it moves vendor/rs-sdk to the new commit.
import {resolve} from 'node:path';
import {runWorktreeSetup} from '../packages/core/src/worktree-setup';

export * from '../packages/core/src/worktree-setup';

if(import.meta.main){
    if(process.argv.slice(2).some(a=>a==='--help'||a==='-h')){console.log('Usage: bun tools/worktree-setup.ts [--bench] [--reset-vendor] [--check]');process.exit(0);}
    process.exit(await runWorktreeSetup(process.argv.slice(2),resolve(import.meta.dir,'..')));
}
