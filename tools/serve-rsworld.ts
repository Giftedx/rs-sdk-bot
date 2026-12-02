// Serves the production build of the rs-world viewer (vendor/rs-world/build) on http://127.0.0.1:3000.
// Replaces `yarn start`: the dev server covered the page with TypeScript type-check errors from a newer TypeScript
// than the viewer was written for; the code runs fine. Build once with:
//   cd vendor/rs-world && TSC_COMPILE_ON_ERROR=true DISABLE_ESLINT_PLUGIN=true npx yarn@1.22.22 build
// The viewer shares buffers with its workers (SharedArrayBuffer), so every response carries the cross-origin
// isolation headers from build/_headers, plus CORP so the dashboard can embed it.
// Usage: bun tools/serve-rsworld.ts   (env: RSW_HOST=127.0.0.1, RSW_PORT=3000)
import { existsSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..', 'vendor', 'rs-world');
const build = join(root, 'build');
const HOST = process.env.RSW_HOST ?? '127.0.0.1';
const PORT = Number(process.env.RSW_PORT ?? 3000);
const headers = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'cross-origin',
};

export type AssetLookup = { ok: true; path: string | null } | { ok: false; status: 400 };

export function lookupAsset(pathname: string, rootDir = root, buildDir = build): AssetLookup {
    let decoded: string;
    try {
        decoded = decodeURIComponent(pathname);
    } catch (err) {
        if (err instanceof URIError) return { ok: false, status: 400 };
        throw err;
    }
    const rel = normalize(decoded).replace(/^([\\/])+/, '');
    if (rel.includes('..')) return { ok: true, path: null };
    // The map cache sits next to the build (yarn sync-cache writes vendor/rs-world/caches).
    const base = rel.startsWith('caches') ? rootDir : buildDir;
    const p = join(base, rel);
    return { ok: true, path: existsSync(p) && statSync(p).isFile() ? p : null };
}

export function handleRsWorldRequest(req: Request, rootDir = root, buildDir = build): Response {
    const url = new URL(req.url);
    const hit = lookupAsset(url.pathname === '/' ? '/index.html' : url.pathname, rootDir, buildDir);
    if (!hit.ok) return new Response('Bad Request', { status: hit.status, headers });
    const p = hit.path ?? join(buildDir, 'index.html');
    return new Response(Bun.file(p), { headers });
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/serve-rsworld.ts   (env: RSW_HOST=127.0.0.1, RSW_PORT=3000)');
        process.exit(0);
    }
    Bun.serve({
        hostname: HOST,
        port: PORT,
        fetch: (req) => handleRsWorldRequest(req),
    });
    console.log(`rs-world: http://${HOST}:${PORT}`);
}
