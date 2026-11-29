// Builds bundled client assets (map-shell.js) from TypeScript sources using Bun.build.
// Usage: bun packages/dashboard/tools/build-client.ts
import { resolve } from 'node:path';

export async function buildClientBundle(dir = resolve(import.meta.dir, '..')) {
    const result = await Bun.build({
        entrypoints: [resolve(dir, 'map-shell.entry.ts')],
        outdir: dir,
        naming: 'map-shell.js',
        format: 'iife',
        target: 'browser',
        minify: false,
    });
    if (!result.success) {
        throw new Error(result.logs.map(l => l.message).join('\n') || 'Bun.build failed for map-shell.entry.ts');
    }
    return result.outputs.map(o => o.path);
}

if (import.meta.main) {
    const out = await buildClientBundle();
    console.log(JSON.stringify({ built: out }));
}
